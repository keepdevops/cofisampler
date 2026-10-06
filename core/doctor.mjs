/**
 * `cofisample doctor` — validate a profile and the toolchain without recording.
 *
 * Exists so a typo costs a second instead of a whole take: an unknown action, a
 * missing tokens file, a missing ffmpeg or an absent login session all surface
 * here rather than 40s into a capture.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveActions } from '../actions/builtin.mjs';
import { resolveProvider, voicesFor } from './tts/index.mjs';
import { resolveProvider as resolveAsr } from './asr/index.mjs';
import { resolveCast, castSummary } from './cast.mjs';
import { driverNamed, kindFor, DRIVER_NAMES } from './driver/index.mjs';
import { validateBeats } from './beats-validate.mjs';
import { fetchRobots, robotsVerdict, beatPaths } from './access.mjs';
import { startApp } from './serve-app.mjs';
import { OVERRIDE_FILE, parseVoiceOverride, resolveVoice } from './voice.mjs';
import { resolveLLM } from './llm/index.mjs';
import { llmConfigFrom, llmEngineFrom } from './llm/config.mjs';

/**
 * Which voice `narrate` would actually use, or why it could not.
 *
 * Worth a line here specifically because a broken TTS setup otherwise surfaces
 * partway through `cofisample build` — after the capture has already run, which is
 * the expensive part. Reported rather than thrown: narration is optional, and a
 * profile that never enables it should still pass doctor.
 */
export function narrationCheck(profile) {
  const n = profile.narration || {};
  if (!n.enabled) return { line: 'off (set narration.enabled in profile.mjs)' };
  try {
    const provider = resolveProvider(n.provider ?? 'auto', n);
    const voice = n.voice || provider.DEFAULT_VOICE || 'default';
    const cast = resolveCast({ ...n, provider: provider.name, voice });
    const line = `${castSummary(cast)} at ${n.rate ?? 170} wpm`;
    if (cast.size === 0) return { line };
    // Every check below costs no browser and no recording, which is the whole
    // reason doctor runs first: a cast fault otherwise surfaces at narrate,
    // after the capture.
    const problem = castProblem(cast, profile.spec?.beats || [], n);
    return problem ? { line, problem } : { line };
  } catch (err) {
    // Strip the layers of "tts: provider X is not usable here —" so the fix
    // itself is the first thing read.
    const why = err.message
      .replace(/^tts: /, '')
      .replace(/^provider "[^"]*" is not usable here — /, '');
    return { line: `UNUSABLE — ${why}`, problem: `narration is enabled but ${why}` };
  }
}

/**
 * The first thing wrong with a cast, or null.
 *
 * Three faults, all of which fail at narrate today — after the capture, which
 * is the expensive part: an engine that is not installed here, a beat naming a
 * role that does not exist, and a voice id missing from a roster that can be
 * enumerated. A roster that comes back empty means the engine cannot list
 * itself (ElevenLabs ids), never "that voice is absent", so it is not checked.
 */
function castProblem(cast, beats, config) {
  for (const [role, speaker] of cast.roles) {
    let provider;
    try {
      provider = resolveProvider(speaker.provider ?? 'auto', config);
    } catch (err) {
      return `narration.cast.${role} wants ${speaker.provider}, but ${err.message
        .replace(/^tts: /, '')}`;
    }
    if (!speaker.voice) continue;
    const roster = voicesFor(provider, config);
    if (roster.length === 0) continue;
    if (!roster.some((v) => v.id === speaker.voice)) {
      return `narration.cast.${role} names the voice "${speaker.voice}", which `
        + `${provider.name} does not have installed here. `
        + `It would fail at narrate, after the capture.`;
    }
  }
  const known = new Set(cast.roles.keys());
  for (const b of beats) {
    if (b.voice && !known.has(b.voice)) {
      return `beat "${b.id}" asks for the voice "${b.voice}", which narration.cast does not `
        + `define. Roles it defines: ${[...known].join(', ')}.`;
    }
  }
  return null;
}

/**
 * Whether `script`/`tour`/`init` would actually be able to reach a model —
 * checked only when asked (--llm / --llm-url / --llm-model). Most profiles
 * never touch an LLM at all, so doctor must not invent an opinion about the
 * ones that don't by checking this unconditionally.
 */
export function llmCheck(flags) {
  const config = llmConfigFrom(flags);
  const requested = flags.llm || llmEngineFrom(flags) || 'auto';
  try {
    const engine = resolveLLM(requested, config);
    const model = config.model || process.env.COFISAMPLE_LLM_MODEL || engine.DEFAULT_MODEL || 'default';
    return { line: `${engine.name}/${model}` };
  } catch (err) {
    const why = err.message.replace(/^llm: /, '');
    return { line: `UNUSABLE — ${why}`, problem: `--llm was checked but ${why}` };
  }
}

/**
 * The presenter clip, and — when it is also the voice — the transcriber.
 *
 * A missing clip would otherwise surface in `overlay`, and a missing whisper
 * model in `narrate`: both AFTER the capture, which is the take you cannot cheaply
 * repeat. Reported rather than thrown, on the same reasoning as narration above.
 */
function presenter(profile) {
  const p = profile.presenter || {};
  if (!p.enabled) return { line: 'off (set presenter.enabled in profile.mjs)' };

  const lines = [];
  const problems = [];
  if (!existsSync(p.source)) {
    lines.push(`MISSING — no clip at ${p.source}`);
    problems.push(`presenter is enabled but its clip does not exist: ${p.source}`);
  } else {
    lines.push(`${p.source} → ${p.corner}, ${Math.round(p.size * 100)}% wide, ${p.shape}`);
  }

  if (p.audio === 'narration') {
    const cfg = profile.narration?.asr || {};
    try {
      const asr = resolveAsr(cfg.provider ?? 'auto', cfg);
      lines.push(asr
        ? `             voice: the presenter's own, captions via ${asr.name} (${asr.describe(cfg)})`
        : "             voice: the presenter's own, captions FALL BACK to the beat text " +
          '(no transcriber)');
    } catch (err) {
      const why = err.message.replace(/^asr: /, '');
      lines.push(`             captions UNUSABLE — ${why}`);
      problems.push(`the presenter is the narration but ${why}`);
    }
  }
  return { line: lines.join('\n'), problem: problems[0] };
}

/** Validate the profile and the toolchain without touching a browser. */
/** The wizard's pick, if there is a readable one. doctor never throws. */
function voiceOverride(profile) {
  try {
    const path = join(profile.dir, OVERRIDE_FILE);
    return existsSync(path) ? parseVoiceOverride(readFileSync(path, 'utf8')) : null;
  } catch {
    // Reported by the narrate path, which is where it costs something. doctor
    // simply reports the profile's own answer rather than failing a check on a
    // file that is not part of the profile.
    return null;
  }
}

export async function doctor(profile, flags = {}, log = (m) => process.stdout.write(`${m}\n`)) {
  log(`profile      ${profile.name}  (${profile.dir})`);
  log(`beats        ${profile.beatsPath} — ${profile.spec.beats.length} beats`);
  log(`url          ${flags.url || profile.spec.video.url}`);
  log(`work / dist  ${profile.work}  ${profile.dist}`);
  log(`theme        ${profile.themeTokens || '(built-in fallback palette)'}`);
  log(`hooks        ready=${profile.ready ? 'yes' : 'no'} ` +
      `assertSelectors=${profile.assertSelectors ? 'yes' : 'no'} ` +
      `preflight=${profile.preflight ? 'yes' : 'no'}`);
  log(`actions      ${Object.keys(profile.actions).length} custom`);
  // Defaulted rather than trusted: doctor is also handed profile-shaped objects
  // that never went through loadProfile (the web UI, the tests), and printing
  // "kind undefined" reads like a broken profile when it is an ordinary one.
  const kind = profile.kind || 'own-app';
  log(`kind         ${kind}${kind === 'third-party'
    ? '  · a site we do not own — allowlist press policy' : ''}`);
  // Reported, never verified here: confirming it needs a rendered page, and
  // doctor is browser-free on purpose — that is why it costs a second. capture
  // does the comparing, before it films anything. Showing the expectation is
  // still worth a line: "which app is this profile even for" is the question
  // that cost seven minutes on 2026-08-10.
  const print = profile.fingerprint;
  log(`app          ${print?.title || '(no fingerprint — capture will not check the app)'}`
    + (print?.nav?.length ? `  · ${print.nav.length} screen(s) recorded` : ''));
  const voice = narrationCheck(profile);
  log(`narration    ${voice.line}`);
  // WHICH voice, and why that one. A profile can be overridden by the wizard's
  // .cofisample-voice and by a flag, and the answer used to differ by entry
  // point with nothing saying so — the shell was the only thing that knew the
  // override existed. Printed even when the profile wins, because "no override
  // in play" is the fact you want when the voice is wrong. See core/voice.mjs.
  const speaking = resolveVoice({
    narration: profile.narration,
    override: voiceOverride(profile),
    flags,
  });
  log(`voice        ${speaking.provider || '(provider default)'}`
    + `/${speaking.voice || '(engine default)'}  · from ${speaking.source}`);
  const pip = presenter(profile);
  log(`presenter    ${pip.line}`);
  let llm = null;
  if (flags.llm || flags['llm-url'] || flags['llm-model']) {
    llm = llmCheck(flags);
    log(`llm          ${llm.line}`);
  }
  if (profile.storageState) {
    const ok = existsSync(profile.storageState);
    log(`session      ${profile.storageState} ${ok ? '(present)' : '(MISSING — run: cofisample login)'}`);
  }
  // Nothing to boot on a site someone else runs, so the "bring this app up
  // first" block would be nonsense advice for a third-party profile.
  if (kind !== 'third-party' && profile.startup.length > 0) {
    log('');
    log('to bring this application up first:');
    for (const step of profile.startup) log(`  · ${step}`);
  }

  const problems = [];

  // `serve` is the executable half of `startup`, and checking it is what doctor
  // is for: a wrong port or a missing module should cost a second here, not
  // forty seconds of recording a connection-refused page. Nothing is spawned
  // when the app already answers, and whatever doctor starts, doctor stops.
  if (profile.serve && !flags['no-serve']) {
    const shown = profile.serve.argv.join(' ');
    const began = Date.now();
    try {
      const app = await startApp(profile.serve, { log: () => {} });
      const how = app.reused
        ? 'already answering'
        : `started in ${((Date.now() - began) / 1000).toFixed(1)}s`;
      log(`serve        ${shown} → ${profile.serve.url} (${how})`);
      await app.stop();
    } catch (err) {
      log(`serve        FAILED — ${shown}`);
      problems.push(err.message);
    }
  }

  // The native path needs more checking than the browser path, not less. Its
  // failures are SILENT: without the Accessibility grant every click is dropped
  // without error, so the capture runs its full length and films an app nobody
  // touched. That is precisely what doctor exists to catch in a second.
  const driverName = flags.driver || profile.spec.driver?.name;
  // 'auto' is not a driver name anywhere else in the codebase — resolveDriver
  // treats it as "pick by availability" and walkKindFor treats it as the
  // browser default — so looking it up here would report a real typo
  // ("unknown driver auto") on every ordinary run that passes the documented
  // default. Fully mirroring resolveDriver's availability check would mean
  // doctor picking a driver itself, and resolveDriver throws when nothing is
  // usable, which doctor must never do — it collects problems and keeps
  // going. So 'auto' is treated the same as an absent name: silent, and the
  // native checks below are skipped, matching the common case (cdp is
  // checked first and is usually available).
  const isAuto = driverName === 'auto';
  const chosen = driverNamed(driverName);
  if (driverName && !isAuto && !chosen) {
    // A typo here used to compare the raw string against the browser's name and
    // take the "native" branch for anything that didn't match — so it still ran
    // every native check. Looking the name up properly means an unregistered
    // name now resolves to nothing at all, which is worse, not better, unless
    // it is reported: the whole point of doctor is that a typo costs a second
    // here rather than a full recording.
    problems.push(
      `unknown driver "${driverName}". One of: ${DRIVER_NAMES.join(', ')}`);
  } else if (chosen?.kind === 'native') {
    // Asked of the DRIVER. This used to import the ImGui bridge's checks for any
    // native driver, so an ax profile — which has no bridge and no port — was
    // told to "start the app with COFISAMPLE_BRIDGE_PORT=undefined". Each driver
    // knows what its own layers are; doctor only prints them.
    const { screenSize, machineReport } = await import('./driver/native-preflight.mjs');
    const seen = await chosen.observe({
      ...(profile.spec.driver || {}),
      port: flags['bridge-port'] || profile.spec.driver?.port,
      name: profile.name,
    });
    // observe() that did not look at the machine (no port, nothing to film)
    // must not prompt osascript / Finder here — screenSize() used to have no
    // timeout and a stuck Finder froze doctor (and the web UI's Check setup).
    const native = chosen.checks(seen, {
      port: seen.port,
      screen: seen.probed === false ? null : screenSize(),
      machineReport,
    });
    log('');
    log(`driver       ${driverName}`);
    for (const line of native.lines) log(line);
    for (const w of native.warnings) log(`  ⚠ ${w}`);
    problems.push(...native.problems);
    if (seen.pidProblem) problems.push(seen.pidProblem);
  }
  // An enabled-but-unusable voice fails partway through `build`, after the
  // capture has already run — which is the whole thing doctor exists to prevent.
  if (voice.problem) problems.push(voice.problem);
  if (pip.problem) problems.push(pip.problem);
  if (llm?.problem) problems.push(llm.problem);
  if (profile.themeTokens && !existsSync(profile.themeTokens)) {
    problems.push(`themeTokens does not exist: ${profile.themeTokens}`);
  }
  for (const tool of ['ffmpeg', 'ffprobe']) {
    const r = spawnSync(tool, ['-version'], { encoding: 'utf8' });
    if (r.status !== 0) problems.push(`${tool} not found (brew install ffmpeg)`);
  }
  // What the site itself publishes about automated visitors. Third-party only:
  // fetching your own app's robots.txt would be a network round trip to learn
  // nothing, and doctor's whole promise is that it costs a second.
  //
  // One request, and never a browser — doctor is browser-free on purpose, so
  // this uses global fetch. An unreachable robots.txt reports nothing: it is not
  // a refusal, and inventing one would be worse than missing one.
  if (kind === 'third-party') {
    const url = flags.url || profile.spec.video?.url;
    try {
      const robots = await fetchRobots(new URL(url).origin, { log: (m) => log(m) });
      const { disallowed } = robotsVerdict(robots, beatPaths(profile.spec.beats, url));
      if (disallowed.length) {
        problems.push(
          `robots.txt disallows ${disallowed.join(', ')} — cofisample will not tour a path `
          + 'the site asks crawlers to stay out of. Remove those beats, or pick another route.');
      }
    } catch (err) {
      // Logged, never thrown and never a problem: doctor collects and keeps
      // going, and a bad url is already reported by the checks around this one.
      log(`  ⚠ could not check ${url || 'the site'}'s robots.txt — ${err.message}`);
    }
  }

  // Every beat, against core/beats-schema.mjs. This subsumes the unknown-action
  // check doctor used to do by hand, and for the same stated reason: it reads
  // the action set itself rather than a list written out again here. The
  // hand-written copy went stale the moment `check`/`choose`/`connect` were
  // added — capture ran them happily while doctor called them unknown.
  //
  // `actions` is the RESOLVED set, so a profile's own action is not "unknown";
  // `driver` is a kind and not a name, and stays null when nothing has been
  // chosen, so the driver-specific advice is skipped rather than guessed.
  const { problems: beatProblems, warnings: beatWarnings } = validateBeats(profile.spec, {
    actions: Object.keys(resolveActions(profile.actions)),
    // Not `chosen?.kind`: a browser profile names no driver at all, so that
    // would leave the driver check permanently off for the exact case it is
    // for — a native-only `verify` left on a browser profile.
    driver: driverName && !isAuto && !chosen ? null : kindFor(driverName),
  });
  problems.push(...beatProblems);
  // Warnings never refuse. Each one runs — it just quietly does nothing, which
  // is exactly the failure that reaches the finished video instead of the
  // terminal, so it is worth a line even on a profile that passes.
  if (beatWarnings.length > 0) {
    log('');
    for (const w of beatWarnings) log(`  ⚠ ${w}`);
  }

  if (problems.length === 0) {
    log('\n✓ profile looks runnable');
    return;
  }
  log('');
  for (const p of problems) log(`✗ ${p}`);
  throw new Error(`${problems.length} problem(s) found`);
}
