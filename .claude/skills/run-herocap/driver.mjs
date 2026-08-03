#!/usr/bin/env node
/**
 * Drive herocap without a human.
 *
 * herocap films a LIVE application, so "run it" is not one command — it is an
 * app to film, a pipeline over that app, and two browser surfaces that only
 * exist while a server is up. This drives all of it headlessly and leaves
 * screenshots on disk, so an agent can see what it did.
 *
 *   node .claude/skills/run-herocap/driver.mjs smoke      # everything, end to end
 *   node .claude/skills/run-herocap/driver.mjs serve-demo # the bundled app to film
 *   node .claude/skills/run-herocap/driver.mjs pipeline   # capture → render
 *   node .claude/skills/run-herocap/driver.mjs player     # preview + screenshot
 *   node .claude/skills/run-herocap/driver.mjs ui         # web UI + screenshot
 *   node .claude/skills/run-herocap/driver.mjs shoot URL OUT.png
 *
 * Everything lands in .claude/skills/run-herocap/out/.
 * Exit code is 0 only if every check passed — safe for CI.
 *
 * Deliberate choices, each of which cost a debugging round:
 *
 *  - Readiness is POLLED, never slept on. `python3 -m http.server` needs a
 *    beat before it answers, and a fixed sleep is a flake generator.
 *  - The pipeline runs stage by stage and renders with --no-audio rather than
 *    calling `build`. profiles/demo-app pins the Kokoro voice, and herocap
 *    refuses to substitute a provider silently — so `build` fails on any
 *    machine without those models. Silent frames are still a real render.
 *  - work/ is wiped first. A capture that died leaves a 0-beat timeline.json
 *    behind, and the next stage will happily consume it.
 *  - No `timeout(1)`: it does not exist on macOS.
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILL_DIR = dirname(fileURLToPath(import.meta.url));
const UNIT = resolve(SKILL_DIR, '../../..');          // the repo root
const OUT = join(SKILL_DIR, 'out');
const PROFILE = join(UNIT, 'profiles', 'demo-app');

const DEMO_PORT = 5170;      // profiles/demo-app/beats.json points here
const PLAYER_PORT = 4173;
const UI_PORT = 4180;

const children = [];
let failed = 0;

const log = (m) => process.stdout.write(`${m}\n`);
const ok = (m) => log(`  ✓ ${m}`);
const bad = (m) => { failed += 1; log(`  ✗ ${m}`); };

/** Run a herocap command, streaming nothing; return { code, out }. */
function hc(args, opts = {}) {
  const r = spawnSync(process.execPath, [join(UNIT, 'cli.mjs'), ...args], {
    cwd: UNIT, encoding: 'utf8', timeout: opts.timeoutMs ?? 600000,
  });
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
}

/** Start a long-running process and remember it for teardown. */
function bg(cmd, args, name) {
  const p = spawn(cmd, args, { cwd: UNIT, stdio: 'ignore', detached: false });
  children.push({ p, name });
  return p;
}

/**
 * Wait for a URL to answer. Polled, not slept on — see the header.
 * @returns true if it came up within the budget
 */
async function waitFor(url, seconds = 25) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return true;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

/** A browser, using the repo's own resolver so it finds the same Chromium. */
async function browser() {
  const { chromium } = await import('playwright-core');
  const { resolveExecutable } = await import(join(UNIT, 'core', 'browser.mjs'));
  return chromium.launch({ executablePath: resolveExecutable().path, headless: true });
}

/** Screenshot a URL. Returns { path, errors } — page errors are the point. */
async function shoot(url, outFile, { width = 1440, height = 900, wait = 1500 } = {}) {
  mkdirSync(OUT, { recursive: true });
  const b = await browser();
  const errors = [];
  try {
    const page = await (await b.newContext({ viewport: { width, height } })).newPage();
    // A page exception is a real defect. A missing favicon is not — every page
    // without one probes /favicon.ico and gets a 404, and failing a screenshot
    // over that makes `shoot` useless for looking at ordinary pages.
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      const t = m.text();
      if (/favicon|404 \(File not found\)/i.test(t)) return;
      errors.push(`console: ${t.slice(0, 120)}`);
    });
    await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForTimeout(wait);
    const path = join(OUT, outFile);
    await page.screenshot({ path });
    return { path, errors, page: null };
  } finally {
    await b.close();
  }
}

function stopAll() {
  for (const { p } of children) { try { p.kill('SIGTERM'); } catch { /* gone */ } }
  // The preview and web servers are herocap's own; stop any that outlived us.
  spawnSync('pkill', ['-f', 'player/serve.mjs'], { stdio: 'ignore' });
  spawnSync('pkill', ['-f', 'cli.mjs web'], { stdio: 'ignore' });
}

// ── steps ────────────────────────────────────────────────────────────────────

/** The bundled app to film. Nothing of the user's needs to be running. */
async function serveDemo() {
  if (await waitFor(`http://localhost:${DEMO_PORT}/`, 1)) {
    ok(`demo app already serving on :${DEMO_PORT}`);
    return true;
  }
  bg('python3', ['-m', 'http.server', String(DEMO_PORT),
    '--directory', join(UNIT, 'examples', 'demo-app')], 'demo-app');
  if (await waitFor(`http://localhost:${DEMO_PORT}/`)) {
    ok(`demo app serving on :${DEMO_PORT}`);
    return true;
  }
  bad(`demo app never answered on :${DEMO_PORT}`);
  return false;
}

/**
 * capture → degap → overlay → render, silent.
 *
 * Not `build`: see the header for why narrate is skipped.
 */
function pipeline() {
  rmSync(join(PROFILE, 'work'), { recursive: true, force: true });
  rmSync(join(PROFILE, 'dist'), { recursive: true, force: true });

  const doc = hc(['doctor', '--profile', PROFILE]);
  if (doc.code !== 0) { bad(`doctor: ${doc.out.trim().split('\n').pop()}`); return false; }
  ok('doctor');

  for (const stage of ['capture', 'degap', 'overlay']) {
    const r = hc([stage, '--profile', PROFILE]);
    if (r.code !== 0) { bad(`${stage}: ${r.out.trim().split('\n').slice(-3).join(' ')}`); return false; }
    ok(stage);
  }
  const r = hc(['render', '--profile', PROFILE, '--no-audio']);
  if (r.code !== 0) { bad(`render: ${r.out.trim().split('\n').slice(-3).join(' ')}`); return false; }
  ok('render');

  // Verify the artefacts rather than trusting the exit code: a stage can print
  // a failure per beat and still exit 0 overall.
  const tl = JSON.parse(readFileSync(join(PROFILE, 'work', 'timeline.json'), 'utf8'));
  if (tl.failures.length > 0) bad(`${tl.failures.length} beat(s) failed: ${tl.failures.join(', ')}`);
  else ok(`${tl.beats.length} beats captured, none failed`);

  for (const f of ['hero.mp4', 'poster.jpg', 'manifest.json']) {
    existsSync(join(PROFILE, 'dist', f)) ? ok(`dist/${f}`) : bad(`dist/${f} missing`);
  }
  return failed === 0;
}

/** The preview player, and proof it actually plays. */
async function player() {
  bg(process.execPath, [join(UNIT, 'cli.mjs'), 'serve', '--dist', join(PROFILE, 'dist')], 'player');
  const url = `http://localhost:${PLAYER_PORT}/player/index.html`;
  if (!await waitFor(url)) { bad('preview player never came up'); return false; }

  const b = await browser();
  try {
    const page = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);

    const v = await page.evaluate(() => {
      const el = document.querySelector('video');
      return el ? { src: (el.currentSrc || '').split('/').pop(), duration: el.duration, ready: el.readyState } : null;
    });
    if (!v) { bad('no <video> on the player page'); return false; }
    if (!(v.duration > 0)) { bad(`video has no duration (readyState ${v.ready})`); return false; }
    ok(`player: ${v.src}, ${v.duration.toFixed(1)}s`);

    // Prove it PLAYS, not merely that it loaded.
    await page.evaluate(() => document.querySelector('video').play());
    await page.waitForTimeout(2000);
    const t = await page.evaluate(() => document.querySelector('video').currentTime);
    t > 0.5 ? ok(`played to ${t.toFixed(1)}s`) : bad(`did not advance (currentTime ${t})`);

    mkdirSync(OUT, { recursive: true });
    await page.screenshot({ path: join(OUT, 'player.png') });
    ok('out/player.png');
    if (errors.length) bad(`player console: ${errors[0]}`);
    return true;
  } finally { await b.close(); }
}

/** The web UI, and proof the app picker populated. */
async function ui() {
  bg(process.execPath, [join(UNIT, 'cli.mjs'), 'web', '--port', String(UI_PORT)], 'web');
  const url = `http://localhost:${UI_PORT}/`;
  if (!await waitFor(url)) { bad('web UI never came up'); return false; }

  const b = await browser();
  try {
    const page = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);

    const apps = await page.$$eval('#apps option', (o) => o.map((x) => x.textContent.trim()));
    apps.length ? ok(`picker: ${apps.join(' | ')}`) : bad('app picker is empty');

    mkdirSync(OUT, { recursive: true });
    await page.screenshot({ path: join(OUT, 'web-ui.png') });
    ok('out/web-ui.png');
    if (errors.length) bad(`ui console: ${errors[0]}`);
    return true;
  } finally { await b.close(); }
}

// ── main ─────────────────────────────────────────────────────────────────────

const [cmd = 'smoke', ...rest] = process.argv.slice(2);

try {
  switch (cmd) {
    case 'smoke':
      log('herocap smoke');
      if (await serveDemo()) { pipeline(); await player(); await ui(); }
      break;
    case 'serve-demo':
      await serveDemo();
      log('  (leave this running; ctrl-c to stop)');
      await new Promise(() => {});
      break;
    case 'pipeline':
      if (await serveDemo()) pipeline();
      break;
    case 'player': if (await serveDemo()) await player(); break;
    case 'ui': await ui(); break;
    case 'shoot': {
      const [url, out = 'shot.png'] = rest;
      if (!url) { log('usage: driver.mjs shoot <url> [out.png]'); process.exit(2); }
      const r = await shoot(url, out);
      ok(r.path);
      // Reported, not fatal: `shoot` is a look-at-this utility. The checks that
      // gate a smoke run are in `ui` and `player`.
      for (const e of r.errors) log(`  · ${e}`);
      break;
    }
    default:
      log(`unknown: ${cmd}\n  one of: smoke, serve-demo, pipeline, player, ui, shoot`);
      process.exit(2);
  }
} finally {
  if (cmd !== 'serve-demo') stopAll();
}

log(failed === 0 ? '\nOK' : `\n${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
