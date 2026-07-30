#!/usr/bin/env node
/**
 * herocap — record a real application UI and composite it into a captioned
 * hero video.
 *
 *   herocap <command> [--profile <dir-or-file>] [options]
 *
 * Commands:
 *   capture   record the app, writing work/base.webm + work/timeline.json
 *   degap     cut recorded dead air and re-time every beat onto the shorter cut
 *   overlay   render caption/ring layers + the ffmpeg filter script
 *   render    composite and encode to dist/hero.mp4 + hero.webm + poster.jpg
 *   build     capture → degap → overlay → render
 *   serve     preview server that honours HTTP Range (needed for seeking)
 *   doctor    validate the profile and the toolchain without recording
 *
 * Options:
 *   --profile P   profile directory or .mjs file (default: cwd)
 *   --url U       override the profile's video.url
 *   --work D      override the work directory
 *   --dist D      override the dist directory
 *   --only a,b    capture: run just these beat ids
 *   --keep-open   capture: leave the browser open when done
 *   --dry-run     degap: print the cut without writing
 *   --offset N    render: shift every caption by N seconds
 *   --loop        render: trim the outro for a seamless loop
 *   --settle N    probe/init: seconds to let the app render before looking
 *
 * Everything app-specific lives in the profile — see README.md.
 */

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProfile } from './core/profile.mjs';
import { runCapture } from './core/capture.mjs';
import { runDegap } from './core/degap.mjs';
import { runOverlay } from './core/overlay.mjs';
import { probeUrl } from './core/probe.mjs';
import { scaffoldProfile } from './core/scaffold.mjs';
import { listApps, addApp, removeApp, pruneApps } from './core/registry.mjs';
import { startServer } from './core/server.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const log = (m) => process.stdout.write(`${m}\n`);

const COMMANDS = [
  'capture', 'degap', 'overlay', 'render', 'build', 'serve', 'doctor',
  // Connecting a new application
  'init', 'probe', 'apps',
  // The browser UI
  'web',
];

function parseArgs(argv) {
  const out = { flags: {} };
  const rest = argv.slice(2);
  out.command = rest.find((a) => !a.startsWith('-'));
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith('--')) continue;
    const [k, inline] = a.includes('=') ? a.split('=') : [a, null];
    const name = k.slice(2);
    // Flags taking no value. Omitting one here makes it swallow the next
    // argument, or become undefined at the end of the line — which is how
    // --force silently did nothing.
    const boolean = [
      'keep-open', 'dry-run', 'loop', 'help', 'force', 'json', 'prune', 'web',
    ].includes(name);
    out.flags[name] = boolean ? true : (inline ?? rest[i + 1]);
  }
  return out;
}

function usage() {
  log('herocap <command> [options]');
  log('');
  log('  Pipeline (need a profile):');
  log('    doctor | capture | degap | overlay | render | build | serve');
  log('');
  log('  Connect an application (need a --url):');
  log('    init   --url URL [--name N] [--dir D]   probe it and scaffold a profile');
  log('    probe  --url URL                        report the handles it finds');
  log('           --settle N   seconds to let the app render first (default 1.5)');
  log('    apps   [--add DIR|--rm NAME|--prune]    list registered applications');
  log('');
  log('  Interactive:');
  log('    ./scripts/herocap ui          terminal wizard');
  log('    ./scripts/herocap web         browser UI on :4180');
  log('  See herocap/README.md for the profile contract.');
}

/**
 * --settle is given in SECONDS because that is how a person thinks about "wait
 * a bit longer for the app to render". Invalid input is rejected rather than
 * silently becoming NaN, which would make waitForTimeout hang.
 */
function settleMs(flags) {
  if (flags.settle == null) return undefined;
  const secs = Number(flags.settle);
  if (!Number.isFinite(secs) || secs < 0) {
    throw new Error(`--settle must be a number of seconds (got "${flags.settle}")`);
  }
  return Math.round(secs * 1000);
}

/** Encode + composite. Kept in bash because it is one long ffmpeg invocation. */
function render(profile, flags) {
  const script = join(HERE, 'core', 'render.sh');
  const argv = ['--work', flags.work || profile.work, '--dist', flags.dist || profile.dist];
  if (flags.offset) argv.push('--offset', String(flags.offset));
  if (flags.loop) argv.push('--loop');
  const r = spawnSync('bash', [script, ...argv], { stdio: 'inherit' });
  if (r.error) throw new Error(`render: could not run ${script} — ${r.error.message}`);
  if (r.status !== 0) throw new Error(`render: exited ${r.status}`);
}

/** Validate the profile and the toolchain without touching a browser. */
function doctor(profile, flags) {
  log(`profile      ${profile.name}  (${profile.dir})`);
  log(`beats        ${profile.beatsPath} — ${profile.spec.beats.length} beats`);
  log(`url          ${flags.url || profile.spec.video.url}`);
  log(`work / dist  ${profile.work}  ${profile.dist}`);
  log(`theme        ${profile.themeTokens || '(built-in fallback palette)'}`);
  log(`hooks        ready=${profile.ready ? 'yes' : 'no'} ` +
      `assertSelectors=${profile.assertSelectors ? 'yes' : 'no'} ` +
      `preflight=${profile.preflight ? 'yes' : 'no'}`);
  log(`actions      ${Object.keys(profile.actions).length} custom`);

  const problems = [];
  if (profile.themeTokens && !existsSync(profile.themeTokens)) {
    problems.push(`themeTokens does not exist: ${profile.themeTokens}`);
  }
  for (const tool of ['ffmpeg', 'ffprobe']) {
    const r = spawnSync(tool, ['-version'], { encoding: 'utf8' });
    if (r.status !== 0) problems.push(`${tool} not found (brew install ffmpeg)`);
  }
  // Actions are resolved inside runCapture, but an unknown one should surface
  // here too — doctor exists so a typo costs a second, not a whole recording.
  const known = new Set([
    'hold', 'goto', 'click', 'hover', 'type', 'waitFor', 'scroll', 'tabTo',
    ...Object.keys(profile.actions),
  ]);
  const unknown = [...new Set(profile.spec.beats.map((b) => b.action))]
    .filter((a) => !known.has(a));
  if (unknown.length > 0) problems.push(`unknown action(s): ${unknown.join(', ')}`);

  if (problems.length === 0) {
    log('\n✓ profile looks runnable');
    return;
  }
  log('');
  for (const p of problems) log(`✗ ${p}`);
  throw new Error(`${problems.length} problem(s) found`);
}

async function main() {
  const { command, flags } = parseArgs(process.argv);
  if (!command || flags.help) {
    usage();
    return;
  }
  if (!COMMANDS.includes(command)) {
    throw new Error(`unknown command "${command}". One of: ${COMMANDS.join(', ')}`);
  }

  // ── Connecting an application ──────────────────────────────────────────────
  // These take a --url, not a --profile: they exist to CREATE one.
  if (command === 'probe') {
    if (!flags.url) throw new Error('probe needs --url http://localhost:3000');
    const found = await probeUrl(flags.url, { log, settleMs: settleMs(flags) });
    log(JSON.stringify(found, null, 2));
    return;
  }

  if (command === 'init') {
    if (!flags.url) throw new Error('init needs --url http://localhost:3000');
    const name = flags.name || new URL(flags.url).hostname.replace(/[^a-z0-9]+/gi, '-');
    const dir = resolve(flags.dir || join(HERE, 'profiles', name));
    log(`\u25b8 connecting "${name}" at ${flags.url}`);
    const found = await probeUrl(flags.url, { log, settleMs: settleMs(flags) });
    const out = scaffoldProfile({
      dir, name, probe: found, themeTokens: flags['theme-tokens'] || null,
      force: !!flags.force, log,
    });
    const entry = addApp(out.dir, name);
    log(`\u2713 registered "${entry.name}" \u2014 ${entry.dir}`);
    log('');
    log('  next:');
    log(`    herocap doctor --profile ${out.dir}`);
    log(`    herocap build  --profile ${out.dir}`);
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
    const apps = listApps();
    if (apps.length === 0) {
      log('no applications registered yet.');
      log('  connect one:  herocap init --url http://localhost:3000');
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
      log('\n! = profile directory is missing — herocap apps --prune to drop them');
    }
    return;
  }

  if (command === 'web') {
    startServer({ port: Number(flags.port) || 4180, log });
    return;   // the server keeps the process alive
  }

  if (command === 'serve') {
    const r = spawnSync(process.execPath, [join(HERE, 'player', 'serve.mjs')],
      { stdio: 'inherit', env: { ...process.env, HEROCAP_DIST: flags.dist || '' } });
    process.exitCode = r.status ?? 0;
    return;
  }

  const profile = await loadProfile(resolve(flags.profile || process.cwd()));
  const work = flags.work ? resolve(flags.work) : profile.work;

  if (command === 'doctor') {
    doctor(profile, flags);
    return;
  }

  if (command === 'capture' || command === 'build') {
    const timeline = await runCapture(profile, {
      url: flags.url,
      out: work,
      only: flags.only ? String(flags.only).split(',') : null,
      keepOpen: !!flags['keep-open'],
      log,
    });
    // Fail the pipeline rather than publish a video with missing scenes.
    if (timeline.failures.length > 0) process.exitCode = 1;
    if (command === 'capture') return;
  }

  if (command === 'degap' || command === 'build') {
    runDegap({ work, dryRun: !!flags['dry-run'], log });
    if (command === 'degap') return;
  }

  if (command === 'overlay' || command === 'build') {
    await runOverlay({ work, themeTokens: profile.themeTokens, log });
    if (command === 'overlay') return;
  }

  if (command === 'render' || command === 'build') {
    render(profile, { ...flags, work });
  }
}

main().catch((err) => {
  console.error(`\nherocap: ${err.message}`);
  process.exit(2);
});
