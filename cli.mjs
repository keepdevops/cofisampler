#!/usr/bin/env node
/**
 * cofisample — record a real application UI and composite it into a captioned
 * hero video.
 *
 *   cofisample <command> [--profile <dir-or-file>] [options]
 *
 * Commands:
 *   capture   record the app, writing work/base.webm + work/timeline.json
 *   script    re-read the app and rewrite each beat's caption and narration
 *   degap     cut recorded dead air and re-time every beat onto the shorter cut
 *   overlay   render caption/ring layers + the ffmpeg filter script
 *   narrate   speak the captions + emit hero.srt/hero.vtt (opt-in per profile)
 *   render    composite and encode to dist/hero.* + poster.jpg + manifest.json
 *   build     capture → degap → overlay → narrate → render
 *   serve     preview server that honours HTTP Range (needed for seeking)
 *   doctor    validate the profile and the toolchain without recording
 *
 * Flags are declared in core/flags.mjs and printed by `cofisample <command>
 * --help`; they are deliberately NOT listed again here, because a second copy
 * is a copy that goes stale.
 *
 * Everything app-specific lives in the profile — see README.md.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { OVERRIDE_FILE, parseVoiceOverride, resolveVoice, voiceToSave } from './core/voice.mjs';
import { fileURLToPath } from 'node:url';
import { loadProfile } from './core/profile.mjs';
import { setNarrationVoice } from './core/profile-edit.mjs';
import { lookupTopic, formatTopic, topicsUsage } from './core/help.mjs';
import { resolveDriver } from './core/driver/index.mjs';
import { repairCommand } from './core/repair-command.mjs';
import { runDegap } from './core/degap.mjs';
import { runOverlay } from './core/overlay.mjs';
import { runNarrate, hasCut } from './core/narrate.mjs';
import { presentCommand } from './core/present-command.mjs';
import { writeManifest } from './core/manifest.mjs';
import { stampRun } from './core/stamp.mjs';
import { reportUncleanBuild } from './core/capture.mjs';
import { probeUrl } from './core/probe.mjs';
import { scaffoldProfile, proposeBeats } from './core/scaffold.mjs';
import { composeScript, scriptCommand } from './core/script-command.mjs';
import { voiceoverCommand } from './core/voiceover-command.mjs';
import { rememberDialogue } from './core/dialogue-memory.mjs';
import { llmConfigFrom, llmEngineFrom } from './core/llm/config.mjs';
import { tourCommand, fitCommand, walkFlagsFromProfile, walkTour, cutTour } from './core/tour-command.mjs';
import { agentCommand } from './core/agent-command.mjs';
import { forget } from './core/learned-cycle.mjs';
import { shedCut } from './core/shed.mjs';
import { statusFor } from './core/server-status.mjs';
import { recordFromEvidence, rememberFromWork, rememberScore } from './core/score-record.mjs';
import { listApps, addApp, removeApp, pruneApps } from './core/registry.mjs';
import { startServer } from './core/server.mjs';
import { captureLogin } from './core/login.mjs';
import { doctor } from './core/doctor.mjs';
import { parseArgs } from './core/args.mjs';
import { saveGenerated, markAllGenerated, loadGenerated, recordGenerated, keepHandEdits } from './core/script/generated.mjs';
import { filmsCommand, deeperFlags } from './core/films-command.mjs';
import { COMMAND_NAMES, RENDER_FORWARD, usage, commandHelp } from './core/flags.mjs';
import { filmsAgent, walkFromMap } from './core/films-agent.mjs';
import { writePass } from './core/team-pass.mjs';
import { parseTeam, teamFromServers, makeCap } from './core/writing-team.mjs';
import { renderScripts } from './core/scripts-report.mjs';
import { filmFlags } from './core/films.mjs';
import { saveWalk, loadWalk } from './core/walk-file.mjs';
import { discoverLlms } from './core/llm/discover.mjs';
import { budgets } from './core/word-budget.mjs';
import { styleFor } from './core/script/tones.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const log = (m) => process.stdout.write(`${m}\n`);

/**
 * --settle is given in SECONDS because that is how a person thinks about "wait
 * a bit longer for the app to render". The parser has already rejected
 * non-numbers; a negative would still make waitForTimeout misbehave.
 */
function settleMs(flags) {
  if (flags.settle == null) return undefined;
  const secs = Number(flags.settle);
  if (secs < 0) throw new Error(`--settle cannot be negative (got "${flags.settle}")`);
  return Math.round(secs * 1000);
}

/**
 * The presenter block the overlay stage should use: the profile's, with flags on
 * top.
 *
 * --presenter both points at a clip AND enables the layer, so a webcam take can
 * be tried against a profile that has not opted in yet without editing it first.
 * --no-presenter wins over both, which is what makes it a usable escape hatch
 * when the clip is missing or wrong.
 */
function presenterConfig(profile, flags) {
  if (flags['no-presenter']) return { ...profile.presenter, enabled: false };
  const source = flags.presenter ? resolve(flags.presenter) : profile.presenter.source;
  return {
    ...profile.presenter,
    source,
    corner: flags['presenter-corner'] ?? profile.presenter.corner,
    enabled: flags.presenter ? true : profile.presenter.enabled,
  };
}

/** Encode + composite. Kept in bash because it is one long ffmpeg invocation. */
function render(profile, flags) {
  const script = join(HERE, 'core', 'render.sh');
  const argv = ['--work', flags.work || profile.work, '--dist', flags.dist || profile.dist];
  for (const { name, boolean } of RENDER_FORWARD) {
    if (!flags[name]) continue;
    argv.push(`--${name}`, ...(boolean ? [] : [String(flags[name])]));
  }
  const r = spawnSync('bash', [script, ...argv], { stdio: 'inherit' });
  if (r.error) throw new Error(`render: could not run ${script} — ${r.error.message}`);
  if (r.status !== 0) throw new Error(`render: exited ${r.status}`);
}

/**
 * The binary a native app is running right now, for the startup hint.
 *
 * Best-effort by design: it is a nicety in a generated comment, and failing to
 * find it must never stop a profile being scaffolded.
 */
/**
 * The `driver` block a scaffolded profile carries, so `capture` later picks the
 * SAME driver that was used to look at the app.
 *
 * Without this a native profile is written with no driver at all, `capture`
 * falls back to the browser, and every beat anchored to an ax:/imgui: selector
 * fails separately with nothing saying why. `tour` was doing exactly that: it
 * wrote a Calculator profile whose startup line read "wait for null to answer".
 *
 * Only what was actually given is recorded. A key present but undefined would
 * be written into the generated file as `undefined` and read back as a
 * configured-but-empty target.
 */
function driverSpec(driver, flags, config = {}, command = null) {
  return {
    name: driver.name,
    ...(config.port || flags['bridge-port'] ? { port: Number(config.port || flags['bridge-port']) } : {}),
    ...(flags['bundle-id'] ? { bundleId: flags['bundle-id'] } : {}),
    ...(flags.pid ? { pid: Number(flags.pid) } : {}),
    ...(command ? { command } : {}),
  };
}

async function nativeCommand(driver, config) {
  if (driver.kind !== 'native') return null;
  try {
    const { executableOf } = await import('./core/driver/native-preflight.mjs');
    const { findPid } = await import('./core/driver/imgui-preflight.mjs');
    const pid = findPid(config.port || process.env.COFISAMPLE_BRIDGE_PORT);
    return pid ? executableOf(pid) : null;
  } catch {
    return null;
  }
}

/**
 * One agent lap's optional build, as a child process.
 *
 * Spawned rather than called: `build` is five stages handing off through work/,
 * and a stage that throws half way through must not take the whole loop with it
 * — the next lap still has everything the walk learned. What failed is read back
 * from the timeline the capture wrote, through the same reader the status panel
 * uses, so "failed on camera" means the same thing in both places.
 *
 * A build that could not run at all (no Chromium, no ffmpeg) reports one failure
 * rather than none: a zero here would score as a clean lap.
 */
function effectsFromTake(dir) {
  const p = join(dir, 'work', 'effects.json');
  if (!existsSync(p)) return [];
  try {
    const fx = JSON.parse(readFileSync(p, 'utf8'));
    if (Array.isArray(fx)) return fx;
    if (fx?.beats && typeof fx.beats === 'object') return Object.values(fx.beats);
  } catch {
    // A half-written take is no effects, not a failed lap — captureFailures
    // already names what went wrong on camera.
  }
  return [];
}

function buildForAgent(dir) {
  const r = spawnSync(process.execPath, [join(HERE, 'cli.mjs'), 'build', '--profile', dir],
    { stdio: 'inherit' });
  const failures = statusFor(dir).timeline?.failures || [];
  const ok = !r.error && r.status === 0;
  return {
    ok,
    failures: failures.length > 0 ? failures : (ok ? [] : ['build']),
    effects: effectsFromTake(dir),
  };
}

/**
 * The wizard's per-machine voice pick, or null.
 *
 * Reported when it is ignored rather than silently dropped: a file that holds
 * nothing usable and a file that was never written must not look the same, or
 * the answer to "why is this the wrong voice" is invisible.
 */
function voiceOverrideFor(profile, log = () => {}) {
  const path = join(profile.dir, OVERRIDE_FILE);
  if (!existsSync(path)) return null;
  let parsed = null;
  try {
    parsed = parseVoiceOverride(readFileSync(path, 'utf8'));
  } catch (err) {
    log(`  ⚠ could not read ${path}: ${err.message}`);
    return null;
  }
  if (!parsed) {
    log(`  ⚠ ignoring ${path} — it holds nothing usable (delete it to stop this)`);
    return null;
  }
  return parsed;
}

// The profile one tour or one film is written to. Shared so a film is
// exactly the profile a plain tour would write — driver block, generated
// dialogue hashes, analysis.md, registration — plus, when re-cutting over
// an existing film, the person's dialogue edits kept and beats.json.bak.
// `kind` and `driverName` default to this run's flags; a film re-cut from a
// saved walk passes the WALK's, so its profile is what was actually walked.
function scaffoldTour(flags, log, out, dir, profileName, {
  keepEdits = false,
  kind = flags['third-party'] ? 'third-party' : 'own-app',
  driverName = flags.driver,
} = {}) {
  let beats = out.beats;
  let generated = markAllGenerated(out.beats);
  const beatsPath = join(dir, 'beats.json');
  if (keepEdits && existsSync(beatsPath)) {
    const raw = readFileSync(beatsPath, 'utf8');
    writeFileSync(`${beatsPath}.bak`, raw);
    const parsed = JSON.parse(raw);
    const before = Array.isArray(parsed) ? parsed : (parsed.beats || []);
    const prev = loadGenerated(dir);
    const kept = keepHandEdits(before, out.beats, prev);
    beats = kept.beats;
    generated = recordGenerated(prev || {}, before, beats);
    for (const k of kept.kept) log(`  · kept your edit: ${k}`);
  }
  const scaffolded = scaffoldProfile({
    dir,
    name: profileName,
    title: out.title,
    probe: out.screens[0].probe,
    proposal: { beats, notes: out.notes },
    pacing: out.pacing,
    themeTokens: flags['theme-tokens'] || null,
    force: !!flags.force,
    log,
    kind,
    // The tour scaffolded nothing about its driver until 2026-08-11, so a
    // native profile came out with no driver block, `capture` fell back to the
    // browser, and every ax:/imgui: beat failed separately with nothing saying
    // why. resolveDriver is the one place that decides which driver a name
    // means, so it decides here too.
    driver: driverSpec(
      resolveDriver(driverName, { bundleId: flags['bundle-id'], pid: flags.pid, port: flags['bridge-port'] }),
      flags,
      { port: flags['bridge-port'] }),
  });
  // Every line of a fresh tour is a writer's. Recorded now so a later
  // `script --from-take` can tell them from the ones a person edits next.
  saveGenerated(scaffolded.dir, generated);

  if (out.dialogueLines?.length) {
    rememberDialogue(out.name, out.dialogueLines, { digest: out.dialogueDigest });
  }

  // The written read, beside the video it describes. Never fatal: the profile
  // and beats are the primary artifacts and a failed write of the secondary
  // one must not lose a completed walk — but loud, because a silent absence
  // reads as "this site had nothing to say".
  try {
    const analysisPath = join(scaffolded.dir, 'dist', 'analysis.md');
    mkdirSync(dirname(analysisPath), { recursive: true });
    writeFileSync(analysisPath, out.analysis);
    log(`\u2713 wrote ${analysisPath}`);
  } catch (err) {
    log(`  \u26a0 could not write the analysis: ${err.message}`);
  }
  const entry = addApp(scaffolded.dir, profileName);
  log(`✓ registered "${entry.name}" — ${entry.dir}`);
  return scaffolded.dir;
}

async function main() {
  const { command, flags } = parseArgs(process.argv);
  if (!command || command === 'help') {
    // `cofisample help path` — tokenize keeps only the first positional, so the
    // topic is read from argv rather than flags. Unknown names throw listing
    // the ones that exist, instead of printing the overview and looking like a success.
    const topic = process.argv.slice(3).find((a) => a && !a.startsWith('-'));
    if (topic) {
      log(formatTopic(lookupTopic(topic)));
      return;
    }
    usage(log);
    log('');
    topicsUsage(log);
    return;
  }
  if (!COMMAND_NAMES.includes(command)) {
    throw new Error(`unknown command "${command}". One of: ${COMMAND_NAMES.join(', ')}`);
  }
  // --help after a real command prints that command's flags, not the overview.
  if (flags.help) {
    commandHelp(command, log);
    return;
  }

  // ── Connecting an application ──────────────────────────────────────────────
  // These take a --url, not a --profile: they exist to CREATE one.
  if (command === 'probe') {
    // Through the seam, so `--driver imgui` or `--driver ax` looks at a native
    // window with the same command that looks at a web page.
    const config = { port: flags['bridge-port'], bundleId: flags['bundle-id'], pid: flags.pid };
    const driver = resolveDriver(flags.driver, config);
    if (driver.kind !== 'native' && !flags.url) {
      throw new Error('probe: --url is required for the browser driver');
    }
    const found = await driver.probe(flags.url, {
      log,
      settleMs: settleMs(flags),
      storageState: flags['storage-state'],
      config,
      // Governs one thing here: whether a consent wall is dismissed before the
      // probe reads the page. Without it, probing a site that puts up a cookie
      // dialog reports whatever is UNDER the overlay while `tour` — which does
      // dismiss it — sees something else entirely, so the command you reach for
      // to find out why a tour went wrong disagrees with the tour. It writes
      // nothing and presses nothing; the press policy is not consulted.
      kind: flags['third-party'] ? 'third-party' : 'own-app',
    });
    log(JSON.stringify(found, null, 2));
    return;
  }

  if (command === 'init') {
    const config = { port: flags['bridge-port'], bundleId: flags['bundle-id'], pid: flags.pid };
    const driver = resolveDriver(flags.driver, config);
    // A native app has no hostname to name itself after, so --name carries it.
    if (driver.kind === 'native' && !flags.name) {
      throw new Error(`init: --name is required for the ${driver.name} driver — it has no URL to take one from`);
    }
    // Otherwise `new URL(undefined)` below throws "Invalid URL", which names
    // neither the flag nor the command.
    if (driver.kind !== 'native' && !flags.url) {
      throw new Error('init: --url is required for the browser driver');
    }
    const name = flags.name || new URL(flags.url).hostname.replace(/[^a-z0-9]+/gi, '-');
    const dir = resolve(flags.dir || join(HERE, 'profiles', name));
    log(`\u25b8 connecting "${name}" at ${flags.url || config.bundleId || `bridge ${config.port || process.env.COFISAMPLE_BRIDGE_PORT}`}`);
    const found = await driver.probe(flags.url, {
      log, settleMs: settleMs(flags), storageState: flags['storage-state'], config,
    });
    // Beats first, dialogue second. The writer needs to know what each beat
    // DOES before it can say anything about it, and doing both from the one
    // probe means connecting an app costs a single visit to it.
    const proposal = proposeBeats(found, name);
    if (flags.writer) {
      const written = await composeScript({
        probe: found, beats: proposal.beats, name, writer: flags.writer, log,
        llm: llmConfigFrom(flags),
        engine: llmEngineFrom(flags),
        profileName: name,
      });
      proposal.beats = written.beats;
      proposal.notes.push(...written.notes);
      proposal.dialogueLines = written.dialogueLines;
      proposal.dialogueDigest = written.digest;
    }
    // Awaited BEFORE the object literal: `command: nativeCommand(...)` put a
    // Promise straight into the generated profile, which stringifies to
    // "[object Promise]" in the one instruction the file exists to give.
    const command = await nativeCommand(driver, config);
    const out = scaffoldProfile({
      dir, name, probe: found, proposal, themeTokens: flags['theme-tokens'] || null,
      force: !!flags.force, log,
      // Written into the profile so it sticks. --third-party governs one run;
      // the profile governs every later build, and a mode that had to be
      // remembered as a flag is a mode that gets forgotten.
      kind: flags['third-party'] ? 'third-party' : 'own-app',
      // So `capture` picks the same driver that was used to look at the app.
      // `command` makes the startup hint name something that can actually be run.
      driver: driverSpec(driver, flags,
        { port: config.port || process.env.COFISAMPLE_BRIDGE_PORT }, command),
    });
    if (proposal.dialogueLines?.length) {
      rememberDialogue(name, proposal.dialogueLines, { digest: proposal.dialogueDigest });
    }
    const entry = addApp(out.dir, name);
    log(`\u2713 registered "${entry.name}" \u2014 ${entry.dir}`);
    log('');
    log('  next:');
    log(`    cofisample doctor --profile ${out.dir}`);
    log(`    cofisample build  --profile ${out.dir}`);
    return;
  }

  if (command === 'tour') {

    // Several films from one walk — see core/films-command.mjs.
    if (flags.films) {
      const base = flags.dir ? resolve(flags.dir) : join(HERE, 'profiles');
      const res = await filmsCommand({
        flags, log,
        dirFor: (app, film) => join(base, `${app}-${film}`),
        mapPath: (app) => join(base, `${app}.map.json`),
        scaffold: (out, film, dir, meta) => scaffoldTour(flags, log, out, dir, `${out.name}-${film}`, {
          keepEdits: !!flags.force, kind: meta.kind, driverName: meta.driver ?? flags.driver,
        }),
      });
      log('');
      for (const r of res.results) {
        if ('dir' in r) log(`  ✓ ${r.film}: cofisample build --profile ${r.dir}`);
        else if ('failed' in r) log(`  ✗ ${r.film}: failed — ${r.failed}`);
        else log(`  · ${r.film}: skipped — ${r.skipped}`);
      }
      // A film that failed is a failed run, even when the others were written.
      if (res.results.some((r) => 'failed' in r)) process.exitCode = 1;
      return;
    }

    const out = await tourCommand({ flags, log });
    // The tour already probed every screen; scaffold writes the profile around
    // the beats it planned rather than proposing its own from one screen.
    const dir = resolve(flags.dir || join(HERE, 'profiles', out.name));
    const made = scaffoldTour(flags, log, out, dir, out.name);
    log('');
    log('  next:');
    log(`    cofisample doctor --profile ${made}`);
    log(`    cofisample build  --profile ${made}`);
    return;
  }

  if (command === 'agent') {
    // `agent --films`: films that improve lap by lap — see core/films-agent.mjs.
    if (flags.films) {

      const base = flags.dir ? resolve(flags.dir) : join(HERE, 'profiles');
      const team = flags.team ? parseTeam(flags.team) : teamFromServers((await discoverLlms()).servers);
      const cap = makeCap(flags.narrations ?? 24);
      const variants = flags.variants ?? team.writers.length;
      const who = (m) => m.model || m.engine;
      log(`▸ team: writers ${team.writers.map(who).join(', ')}`
        + (team.editor ? ` · editor ${who(team.editor)}` : '')
        + (team.checker ? ` · checker ${who(team.checker)}` : ''));
      const credit = {};
      const lapOf = {};
      // What the team wrote, per film, across laps. Written beside beats.json
      // AFTER each save: a re-scaffold sheds work/ and dist/ (the last cut does
      // not belong to the next), so anything kept there would be wiped.
      const pages = {};
      const drafts = {};
      let saved = null;

      const res = await filmsAgent({
        flags, log, cap,
        deps: {
          walk: async (f) => {
            if (f['from-map'] && !saved) {
              const doc = loadWalk(resolve(String(f['from-map'])), { driver: f.driver });
              saved = walkFromMap(doc, f);
              return saved;
            }
            const w = await walkTour({ flags: deeperFlags(f), log });
            saveWalk(join(base, `${w.name}.map.json`), w, {
              app: w.name, url: f.url ?? null, driver: f.driver && f.driver !== 'auto' ? String(f.driver) : 'cdp',
              kind: w.kind, exploredAt: new Date().toISOString(),
            });
            saved = w;
            return w;
          },
          // The team writes dialogue in `write`, so the cut itself writes none.
          cut: async (w, film, f) => cutTour(w, { flags: { ...filmFlags(film, f).flags, writer: undefined }, log }),
          write: async (out, film) => {
            lapOf[film] = (lapOf[film] || 0) + 1;
            // The film's tone reaches the team as a style brief — the cloud
            // writer writes in it, the heuristic one only says it cannot.
            const tone = filmFlags(film, flags, true).flags.tone;
            const pass = await writePass({
              beats: out.beats, team, variants, cap, credit, log,
              base: {
                probe: out.screens[0].probe, digest: out.screens[0].digest,
                digests: Object.fromEntries(out.screens.map((s) => [s.name, s.digest])),
                name: out.name, budgets: budgets(out.beats, out.pacing), profileName: out.name,
                style: styleFor({}, tone), llm: llmConfigFrom(flags),
              },
            });
            for (const [w, c] of Object.entries(pass.credit)) credit[w] = (credit[w] || 0) + c;
            pages[film] = `${renderScripts(film, lapOf[film], pass)}\n${pages[film] || ''}`;
            // Each writer's UNEDITED draft, so what the editor changed is visible.
            drafts[film] = pass.scripts.map((sc) => ({
              writer: sc.writer,
              draft: sc.draft.map((b) => ({ id: b.id, caption: b.caption, narration: b.narration })),
            }));
            return pass;
          },
          save: async (out, film) => {
            const dir = scaffoldTour({ ...flags, force: true }, log, out,
              join(base, `${out.name}-${film}`), `${out.name}-${film}`,
              // The WALK's driver: a map walked with ax re-cut without --driver
              // must still get an ax driver block, or every beat fails.
              { keepEdits: true, kind: saved?.kind, driverName: saved?.driver ?? flags.driver });
            if (pages[film]) writeFileSync(join(dir, 'scripts.md'), pages[film]);
            if (drafts[film]) writeFileSync(join(dir, 'variants.json'), `${JSON.stringify(drafts[film], null, 2)}\n`);
            return dir;
          },
          capture: async (dir) => {
            const r = spawnSync(process.execPath, [join(HERE, 'cli.mjs'), 'capture', '--profile', dir, '--repair'],
              { stdio: 'inherit' });
            const tl = join(dir, 'work', 'timeline.json');
            if (r.error || !existsSync(tl)) {
              return { ok: false, timeline: null, effects: [], why: r.error?.message || `capture exited ${r.status}` };
            }
            return { ok: true, timeline: JSON.parse(readFileSync(tl, 'utf8')), effects: effectsFromTake(dir) };
          },
          // beats.json and its generated-dialogue hashes AS CAPTURED, so the
          // best lap can be put back exactly — capture --repair rewrites both.
          snapshot: async (dir) => Object.fromEntries(['beats.json', 'dialogue.generated.json']
            .filter((f) => existsSync(join(dir, f))).map((f) => [f, readFileSync(join(dir, f), 'utf8')])),
          restore: async (dir, snap) => {
            for (const [f, text] of Object.entries(snap)) writeFileSync(join(dir, f), text);
          },
          writeFile: (p, t) => writeFileSync(p, t),
          mapPath: (app) => join(base, `${app}.map.json`),
        },
      });
      log('');
      log(`✓ ${res.stopped} — report: ${join(base, `${res.app}.agent.md`)}`);
      for (const f of res.films) log(`  ${f.name}: ${f.status}${f.why ? ` — ${f.why}` : ''}`);
      process.exitCode = res.exitCode;
      return;
    }

    // --profile names an app already connected: the loop then runs against the
    // URL that profile was toured from and writes back into its directory. That
    // is how the web UI reaches this command, since server-run.mjs always sends
    // --profile, and it is also the useful way to run a second session by hand.
    const agentFlags = { ...flags };
    let outDir = flags.dir ? resolve(flags.dir) : null;
    if (flags.profile) {
      const p = await loadProfile(resolve(flags.profile));
      Object.assign(agentFlags, walkFlagsFromProfile(agentFlags, p.spec));
      agentFlags.name = flags.name || p.name;
      outDir = outDir || p.dir;
    }
    if (!agentFlags.url) {
      throw new Error('agent: --url is required, or --profile of an app already connected');
    }
    // Whether THIS run wrote the profile that is now in the way. Lap 2 finds
    // lap 1's files and must be allowed past them: what it would overwrite is
    // the previous lap of the same loop, which is the whole point — later laps
    // know more. Without this the agent refused its own output and only the
    // first lap's cut ever reached disk.
    let mine = false;
    const out = await agentCommand({
      flags: agentFlags,
      log,
      // cli.mjs owns writing files and starting processes, exactly as it does
      // for `tour`; agent-command.mjs stays runnable with neither.
      scaffold: (toured) => {
        const written = scaffoldProfile({
          dir: outDir || resolve(join(HERE, 'profiles', toured.name)),
          name: toured.name,
          title: toured.title,
          probe: toured.screens[0].probe,
          proposal: { beats: toured.beats, notes: toured.notes },
          themeTokens: flags['theme-tokens'] || null,
          kind: flags['third-party'] ? 'third-party' : 'own-app',
          // Capture already reads spec.driver; a recut that omitted it left
          // the next capture on Chromium. Same driverSpec tour uses.
          driver: driverSpec(
            resolveDriver(agentFlags.driver, { port: agentFlags['bridge-port'] }),
            agentFlags,
            { port: agentFlags['bridge-port'] },
          ),
          // A profile someone ELSE wrote is left alone until --force is asked
          // for by name: a scaffold regenerates beats.json and discards every
          // hand-written caption and timing in it, and the loop learns just as
          // much without writing. scaffoldProfile refuses, and agentCommand
          // reports the refusal rather than ending the run.
          force: !!flags.force || mine,
          log,
        });
        mine = true;
        return written.dir;
      },
      build: flags.build ? buildForAgent : null,
    });
    if (out.dir && out.laps.length) {
      const last = out.laps[out.laps.length - 1];
      rememberScore(out.dir, recordFromEvidence(last.evidence, {
        kind: 'agent', failures: last.failures,
      }));
    }
    if (out.dir) {
      const entry = addApp(out.dir, out.name);
      log(`✓ registered "${entry.name}" — ${entry.dir}`);
      log('');
      log('  next:');
      log(`    cofisample doctor --profile ${entry.dir}`);
      log(`    cofisample build  --profile ${entry.dir}`);
    }
    return;
  }

  if (command === 'apps') {
    if (flags.add) {
      const e = addApp(resolve(flags.add), flags.name || null);
      log(`\u2713 registered "${e.name}" \u2014 ${e.dir}`);
      return;
    }
    if (flags.rm) {
      removeApp(flags.rm);
      log(`\u2713 removed "${flags.rm}"`);
      return;
    }
    if (flags.prune) {
      const gone = pruneApps();
      log(gone.length ? `\u2713 pruned: ${gone.join(', ')}` : 'nothing to prune');
      return;
    }
    const apps = listApps({ root: HERE });
    if (apps.length === 0) {
      log('no applications registered yet.');
      log('  connect one:  cofisample init --url http://localhost:3000');
      return;
    }
    if (flags.json) {
      log(JSON.stringify(apps, null, 2));
      return;
    }
    for (const a of apps) {
      const mark = a.exists ? ' ' : '!';
      log(`${mark} ${a.name.padEnd(18)} ${(a.url || '?').padEnd(34)} ${a.dir}`);
    }
    if (apps.some((a) => !a.exists)) {
      log('\n! = profile directory is missing — cofisample apps --prune to drop them');
    }
    return;
  }

  if (command === 'web') {
    const server = startServer({
      port: Number(flags.port) || 4180,
      // --port is a decision; the default is not. See core/listen.mjs.
      explicit: flags.port != null,
      log,
    });
    server.ready.catch((err) => {
      log(`cofisample: ${err.message}`);
      server.close();
      process.exit(2);
    });
    return;   // the server keeps the process alive
  }

  if (command === 'serve') {
    // serve.mjs takes its port as argv[2]. Forwarding it is the whole point of
    // accepting --port: a flag we swallowed here would be a silent no-op.
    const args = [join(HERE, 'player', 'serve.mjs')];
    if (flags.port) args.push(String(flags.port));
    const r = spawnSync(process.execPath, args,
      { stdio: 'inherit', env: { ...process.env, COFISAMPLE_DIST: flags.dist || '' } });
    process.exitCode = r.status ?? 0;
    return;
  }

  let profile = await loadProfile(resolve(flags.profile || process.cwd()));
  const work = flags.work ? resolve(flags.work) : profile.work;

  if (command === 'login') {
    const out = flags.out
      ? resolve(flags.out)
      : profile.storageState || join(profile.dir, 'auth.json');
    await captureLogin({
      url: flags.url || profile.spec.video.url,
      out,
      log,
    });
    if (!profile.storageState) {
      log('');
      log(`  ⚠ ${profile.name} does not declare storageState yet — add to profile.mjs:`);
      log(`      storageState: './${out.split('/').pop()}',`);
    }
    return;
  }

  if (command === 'startup') {
    for (const step of profile.startup) log(step);
    return;
  }

  if (command === 'doctor') {
    await doctor(profile, flags);
    return;
  }

  if (command === 'unlearn') {
    forget(profile.name, {}, log);
    // The last video was made from those lessons. Leaving it in dist/ is how
    // Forget looks like it did nothing — the preview is still the old cut.
    shedCut(profile.dir, log);
    return;
  }

  // Never part of `build`: it re-reads the live app and rewrites beats.json, and
  // a pipeline that quietly reworded someone's captions on the way to a render
  // would be a surprise of the worst kind.
  if (command === 'script') {
    await scriptCommand({ profile, flags, log });
    return;
  }

  if (command === 'voiceover') {
    await voiceoverCommand({ profile, flags, log });
    return;
  }

  // Also never part of `build`, and for the same reason: it rewrites beats.json.
  // Unlike `script` it needs nothing running, so a re-cut costs no app.
  if (command === 'fit') {
    await fitCommand({ profile, flags, log });
    return;
  }

  if ((command === 'capture' || command === 'build') && flags.repair) {
    const out = await repairCommand({ profile, flags, work, log });
    // The pipeline still fails on a beat that never worked. A repair that gave
    // up is a smaller video AND a non-zero exit — reaching "0 failed" by
    // dropping is reported, never rewarded.
    if (!out.converged) process.exitCode = 1;
    rememberFromWork(profile.dir);
    if (command === 'capture') return;
    // build carries on with the repaired cut, which is already on disk.
    profile = await loadProfile(profile.dir);
  } else if (command === 'capture' || command === 'build') {
    // Which kind of application this is, decided in one place. resolveDriver
    // throws naming the fix rather than falling back — a capture that quietly
    // used the browser because a native bridge was down would film the wrong
    // application, and there is no URL to eyeball afterwards.
    // The profile's own driver wins over `auto`: a profile whose beats are
    // anchored to imgui:NNN must never be captured with the browser, which would
    // film a blank page and fail every beat separately.
    const driver = resolveDriver(flags.driver || profile.spec.driver?.name, profile.spec.driver || {});
    const timeline = await driver.record(profile, {
      url: flags.url,
      out: work,
      only: flags.only ? String(flags.only).split(',') : null,
      keepOpen: !!flags['keep-open'],
      // --no-serve attaches to whatever is already running instead of starting
      // the app: the loop while writing beats is to leave the dev server up.
      serve: !flags['no-serve'],
      log,
    });
    // Fail the pipeline rather than publish a video with missing scenes.
    if (timeline.failures.length > 0) process.exitCode = 1;
    rememberFromWork(profile.dir);
    if (command === 'capture') return;
  }

  if (command === 'degap' || command === 'build') {
    runDegap({ work, dryRun: !!flags['dry-run'], log });
    if (command === 'degap') return;
  }

  // Never part of `build`: it needs a person, and a pipeline that silently waited
  // three seconds and then recorded whoever was at the desk would be a surprise.
  if (command === 'present') {
    await presentCommand({ profile, flags, work, log });
    return;
  }

  if (command === 'overlay' || command === 'build') {
    await runOverlay({
      work,
      themeTokens: profile.themeTokens,
      captionFade: profile.spec.pacing?.captionFade ?? profile.spec.video?.captionFade,
      // What the player calls this app. Optional in beats.json; the profile
      // name is a usable fallback because it is always present.
      title: profile.spec.video.title || profile.name,
      tagline: profile.spec.video.tagline || null,
      // Flags override the profile block. --presenter also ENABLES it, so a clip
      // can be tried against a profile that has not opted in yet.
      presenter: presenterConfig(profile, flags),
      log,
    });
    if (command === 'overlay') return;
  }

  // Narration is opt-in. Asking for it by name always runs it; `build` runs it
  // only when the profile enables it, so a profile written before narration
  // existed still produces exactly the silent cut it always did.
  //
  // A presenter who IS the voice counts as enabling it: having configured a
  // talking head as the narration, being handed a silent cut because a separate
  // `narration.enabled` was never set would be a puzzle, not a default.
  const speaks = profile.narration.enabled
    || (profile.presenter.enabled && profile.presenter.audio === 'narration');
  if (command === 'narrate' || (command === 'build' && speaks)) {
    const n = profile.narration;
    // One reader for all three places a voice can be chosen — the flag, the
    // wizard's .cofisample-voice, and the profile. The wizard used to honour
    // its override while this path ignored it, so the same profile spoke
    // differently depending on which door you came through. See core/voice.mjs.
    const chosen = resolveVoice({
      narration: n, override: voiceOverrideFor(profile, log), flags,
    });
    await runNarrate({
      work,
      dist: flags.dist ? resolve(flags.dist) : profile.dist,
      provider: chosen.provider,
      // Still only a voice CHOSEN for this run. The profile's own voice is
      // resolved inside narrate from `config`, where the provider is known —
      // a voice name means nothing outside the engine it belongs to.
      voice: chosen.voiceFromProfile ? undefined : chosen.voice,
      rate: chosen.rate,
      maxTempo: flags['max-tempo'] ?? n.maxTempo,
      // The whole block, because the local provider's command and model paths
      // live in it and there is no flag worth inventing for each one.
      config: n,
      // The presenter block reaches narrate too, because "the person in the
      // corner is the voice" is a fact about the narration, not about the
      // overlay — and only narrate can act on it. --asr-model rides in the same
      // way narration.command does: nested where the provider looks for it.
      presenter: {
        ...presenterConfig(profile, flags),
        asr: { ...(n.asr || {}), ...(flags['asr-model'] ? { model: flags['asr-model'] } : {}) },
      },
      asr: flags.asr,
      // --dry-run belongs to degap during a build; only the standalone command
      // may use it to mean "synthesise nothing".
      dryRun: command === 'narrate' && !!flags['dry-run'],
      log,
    });
    if (command === 'narrate') return;
  }

  if (command === 'revoice') {
    // Nothing to re-voice means this is a build, not a re-voice. Said before
    // anything runs, because half-running narrate against an empty work
    // directory produces a confusing failure two stages later.
    //
    // Asked through narrate.mjs, which owns which file IS the cut. This used to
    // require base.degapped.mp4 outright and degap writes one only when there
    // was dead air to remove — so a tight capture, which is the ordinary case,
    // could never be re-voiced, and the message below named a fix that cannot
    // produce the missing file. narrate falls back to base.webm and render
    // prefers rather than requires; one rule, one owner.
    if (!hasCut(work) || !existsSync(join(work, 'timeline.json'))) {
      throw new Error(
        `revoice: ${work} holds no cut to re-voice.\n`
        + `    Shoot one first:  cofisample build --profile ${flags.profile || '.'}`);
    }
    // A cast cannot be saved away by accident. `--save` writes ONE resolved
    // voice into the narration block; doing that after a collapse would
    // leave narration.cast in the file, outranked and unused, and the next
    // build would quietly be a monologue. Five seconds of hand-editing beats
    // a video that stopped holding a conversation without saying so. Checked
    // here, before render, for the same reason as the guard above: refusing
    // after a full render makes the user wait through one just to be told
    // the flag combination is unsupported.
    if (flags.save && profile.narration?.cast && Object.keys(profile.narration.cast).length > 0) {
      throw new Error(
        'revoice --save refuses to write over a cast: this profile defines '
        + `${Object.keys(profile.narration.cast).join(', ')} in narration.cast, and --save `
        + 'would leave them unused.\n'
        + '  Re-voice without --save to hear it, then edit narration.cast in profile.mjs.');
    }
    const n = profile.narration;
    const dist = flags.dist ? resolve(flags.dist) : profile.dist;
    // Same one reader as narrate — see the comment above resolveVoice there.
    // A second derivation would let the wizard's pick silently not apply here.
    const chosen = resolveVoice({
      narration: n, override: voiceOverrideFor(profile, log), flags,
    });
    await runNarrate({
      work,
      dist,
      // resolveVoice, never a second derivation — see core/voice.mjs.
      provider: chosen.provider,
      voice: chosen.voiceFromProfile ? undefined : chosen.voice,
      rate: chosen.rate,
      maxTempo: n.maxTempo,
      config: n,
      presenter: {
        ...presenterConfig(profile, flags),
        asr: { ...(n.asr || {}) },
      },
      log,
    });
    // The drift guard in render.sh is satisfied by construction here: the base
    // video was not touched, so the new narration is measured against the same
    // cut the old one was. No exemption is added for a stage that "knows" the
    // video did not change — that is how such guards stop working.
    render(profile, { ...flags, work, dist, 'mp4-only': !flags.all });
    writeManifest({ work, dist, log });

    // Only after the render succeeded. render() throws on a non-zero exit, so
    // reaching here means the video really has this voice — writing the profile
    // first would, on every failure, manufacture exactly the disagreement
    // between profile and artifact that --save exists to prevent.
    if (flags.save) {
      const path = join(profile.dir, 'profile.mjs');
      const src = readFileSync(path, 'utf8');
      // `chosen`, never the raw flags: `--save` with no --provider/--voice (a
      // sidecar-only run) has flags.provider/flags.voice both undefined, which
      // setNarrationVoice reads as "nothing to write" — the CLI would still
      // stamp .bak and log success, and the profile would revert to its old
      // voice on the next plain `build`. Saving the raw flags also let a bare
      // `--voice nova --save` write a voice name beside whatever provider the
      // profile already had, pairing it with the wrong engine. `chosen` is the
      // pair that was actually just rendered, which is the one thing --save
      // is supposed to make durable.
      const out = setNarrationVoice(src, voiceToSave(chosen));
      if (out.refuse) {
        log(`  ⚠ ${out.refuse}`);
      } else if (out.source === src) {
        // Nothing actually changed the text — either there was nothing to
        // write, or the profile already said exactly this. Either way a .bak
        // and a "✓ saved" would claim an edit that never happened.
        log('  saved: nothing changed — the profile already matches this voice');
      } else {
        writeFileSync(`${path}.bak`, src);
        writeFileSync(path, out.source);
        log(`✓ saved to ${path} (previous kept as profile.mjs.bak)`);
      }
    }
    return;
  }

  if (command === 'render' || command === 'build') {
    const dist = flags.dist ? resolve(flags.dist) : profile.dist;
    render(profile, { ...flags, work, dist });
    // render() throws on a non-zero exit, so reaching here means the encode
    // succeeded and dist holds real files to describe. The manifest is written
    // here rather than in render.sh because bash has no business emitting JSON.
    writeManifest({ work, dist, log });
    // Stamped after the manifest, because stamping rewrites it to name this
    // run's files. Re-rendering to fix one caption used to overwrite the video
    // that was already published, and nothing kept a copy.
    stampRun({ dist, log });
    // Capture already set exitCode 1 on a missed beat, then overlay/narrate/render
    // still ran. Name those beats here so the last line is not render.sh's
    // "preview: cofisample serve" followed by a bare "exited 1".
    if (process.exitCode) {
      let failures = [];
      try {
        failures = JSON.parse(readFileSync(join(work, 'timeline.json'), 'utf8')).failures || [];
      } catch { /* overlay already refused a missing timeline */ }
      reportUncleanBuild(log, failures);
    }
  }
}

main().catch((err) => {
  console.error(`\ncofisample: ${err.message}`);
  process.exit(2);
});
