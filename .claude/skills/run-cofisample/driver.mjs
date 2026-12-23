#!/usr/bin/env node
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Drive cofisample without a human.
 *
 * cofisample films a LIVE application, so "run it" is not one command — it is an
 * app to film, a pipeline over that app, and two browser surfaces that only
 * exist while a server is up. This drives all of it headlessly and leaves
 * screenshots on disk, so an agent can see what it did.
 *
 *   node .claude/skills/run-cofisample/driver.mjs smoke      # everything, end to end
 *   node .claude/skills/run-cofisample/driver.mjs serve-demo # the bundled app to film
 *   node .claude/skills/run-cofisample/driver.mjs pipeline   # capture → render
 *   node .claude/skills/run-cofisample/driver.mjs player     # preview + screenshot
 *   node .claude/skills/run-cofisample/driver.mjs ui         # web UI + screenshot
 *   node .claude/skills/run-cofisample/driver.mjs thirdparty # the press policy for a site you do not own
 *   node .claude/skills/run-cofisample/driver.mjs csp        # the shared reader survives a strict CSP
 *   node .claude/skills/run-cofisample/driver.mjs shoot URL OUT.png
 *
 * Everything lands in .claude/skills/run-cofisample/out/.
 * Exit code is 0 only if every check passed — safe for CI.
 *
 * Deliberate choices, each of which cost a debugging round:
 *
 *  - Readiness is POLLED, never slept on. `python3 -m http.server` needs a
 *    beat before it answers, and a fixed sleep is a flake generator.
 *  - The pipeline runs stage by stage and renders with --no-audio rather than
 *    calling `build`. profiles/demo-app pins the Kokoro voice, and cofisample
 *    refuses to substitute a provider silently — so `build` fails on any
 *    machine without those models. Silent frames are still a real render.
 *  - work/ is wiped first. A capture that died leaves a 0-beat timeline.json
 *    behind, and the next stage will happily consume it.
 *  - No `timeout(1)`: it does not exist on macOS.
 */

import { spawn, spawnSync } from 'node:child_process';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createServer } from 'node:net';
import { animated as animatedSection } from './animated.mjs';
import { existsSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mayOperate } from '../../../compute/plan/refusals.mjs';
import { DESCRIPTOR_KEYS, isComplete, describeControl } from '../../../compute/explore/descriptor.mjs';

const SKILL_DIR = dirname(fileURLToPath(import.meta.url));
const UNIT = resolve(SKILL_DIR, '../../..');          // the repo root
const OUT = join(SKILL_DIR, 'out');
const PROFILE = join(UNIT, 'profiles', 'demo-app');

const DEMO_PORT = 5170;      // profiles/demo-app/beats.json points here
const CONTROLS_PORT = 5171;  // fixtures/controls.html — see controls() below
const TABS_PORT = 5172;      // fixtures/tabs.html — see nav() below
// Not 5173 or 5174: those are Vite's defaults, so a dev server someone left
// running answers the readiness check and the fixture never starts — the probe
// then reads THEIR app and every assertion here fails for the wrong reason.
const HELP_PORT = 5177;      // fixtures/help.html — see help() below
const THIRDPARTY_PORT = 5178; // fixtures/thirdparty.html — see thirdparty() below
const CSP_PORT = 5179;       // a header-sending server — see csp() below
const ANIM_PORT = 5184;      // fixtures/animated.html — see animated.mjs
const FILMS_PORT = 5183;     // fixtures/origin — see films() below
const UI_PORT = 4180;

const children = [];
let failed = 0;

// Sections overlap, so each one logs into its own buffer and prints as a block
// when it finishes; interleaved lines would not say which section failed.
const sink = new AsyncLocalStorage();
const log = (m) => {
  const buf = sink.getStore();
  if (buf) buf.push(m); else process.stdout.write(`${m}\n`);
};
const ok = (m) => log(`  ✓ ${m}`);
const bad = (m) => { failed += 1; log(`  ✗ ${m}`); };

/** Run a cofisample command without blocking, so sections and captures can overlap. */
function hc(args, opts = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [join(UNIT, 'cli.mjs'), ...args], { cwd: UNIT });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), opts.timeoutMs ?? 600000);
    // A spawn failure must surface as a red check, not a hang.
    p.on('error', (err) => { clearTimeout(timer); resolve({ code: -1, out: `${out}${err.message}` }); });
    p.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

/** Start a long-running process and remember it for teardown. */
function bg(cmd, args, name, env = {}) {
  const p = spawn(cmd, args, { cwd: UNIT, stdio: 'ignore', detached: false, env: { ...process.env, ...env } });
  children.push({ p, name });
  // Written down so a run that dies before stopAll() can be cleaned up by the
  // NEXT run — precisely, by pid, rather than by pattern. See reapLeftovers().
  remember(p.pid, [cmd, ...args].join(' '));
  return p;
}

/** Where this run notes the servers it started, for the next run to find. */
const PIDFILE = join(OUT, 'driver-servers.json');

function remember(pid, cmdline) {
  if (!pid) return;
  mkdirSync(OUT, { recursive: true });
  let live = [];
  try { live = JSON.parse(readFileSync(PIDFILE, 'utf8')); } catch { /* first one */ }
  live.push({ pid, cmdline });
  try {
    writeFileSync(PIDFILE, JSON.stringify(live));
  } catch (err) {
    // Never fatal: the cost is a leftover server next run, not a broken run.
    log(`  ⚠ could not record pid ${pid} (${err.message})`);
  }
}

/**
 * Stop servers a PREVIOUS driver run left behind.
 *
 * This used to be `pkill -f 'cli.mjs web'`, which matches every such process on
 * the machine — so a `shoot` that only takes a screenshot tore down whatever
 * web UI the person at the keyboard happened to be using, one it never started
 * and could not see. It took three deaths and a reproduction to notice, because
 * the failure lands in the browser as "the server closed the connection" and
 * leaves nothing in any log: a killed process writes no stack.
 *
 * A pid is exact. The recorded command line guards against pid REUSE — the pid
 * may since belong to something else entirely, and killing that would be the
 * same bug with a smaller blast radius.
 */
function reapLeftovers() {
  let live = [];
  try { live = JSON.parse(readFileSync(PIDFILE, 'utf8')); } catch { return; }
  for (const { pid, cmdline } of live) {
    const now = spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' });
    const running = (now.stdout || '').trim();
    if (!running || running !== cmdline) continue;   // gone, or somebody else's now
    try {
      process.kill(pid, 'SIGTERM');
      log(`  · stopped a server left by an earlier run (pid ${pid})`);
    } catch { /* raced us to it */ }
  }
  try { rmSync(PIDFILE, { force: true }); } catch { /* nothing to remove */ }
}

/** A port nothing is listening on right now, chosen by the OS. */
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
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
  const { resolveExecutable } = await import(join(UNIT, 'compute', 'pipeline', 'browser.mjs'));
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
  // Only what THIS run started, which `children` already holds. Anything an
  // earlier run left is reaped at startup, by pid — never by pattern, and never
  // a process this driver did not spawn. See reapLeftovers().
  try { rmSync(PIDFILE, { force: true }); } catch { /* nothing to remove */ }
  // `tour` registers what it scaffolds, so the controls run would otherwise
  // leave a fixture profile in the user's app picker after every smoke.
  // Every profile any command here scaffolds. Add to this when you add a
  // command that tours: the leak is silent, and it shows up as a stranger's
  // fixture in the user's own app picker one run later, pointing at a path
  // under .claude/ that means nothing to them.
  for (const name of ['hc-controls', 'hc-tabs', 'hc-thirdparty', 'hc-anim']) {
    spawnSync(process.execPath, [join(UNIT, 'cli.mjs'), 'apps', '--rm', name],
      { cwd: UNIT, stdio: 'ignore' });
  }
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
async function pipeline() {
  rmSync(join(PROFILE, 'work'), { recursive: true, force: true });
  rmSync(join(PROFILE, 'dist'), { recursive: true, force: true });

  const doc = await hc(['doctor', '--profile', PROFILE]);
  if (doc.code !== 0) { bad(`doctor: ${doc.out.trim().split('\n').pop()}`); return false; }
  ok('doctor');

  for (const stage of ['capture', 'degap', 'overlay']) {
    const r = await hc([stage, '--profile', PROFILE]);
    if (r.code !== 0) { bad(`${stage}: ${r.out.trim().split('\n').slice(-3).join(' ')}`); return false; }
    ok(stage);
  }
  const r = await hc(['render', '--profile', PROFILE, '--no-audio']);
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

/**
 * The controls a walkthrough drives that are not buttons.
 *
 * profiles/demo-app is buttons and text, so `smoke` never executes the control
 * probe, the control planner, or check/choose/selectOption/connect — the entire
 * path from probe-controls.mjs through compute/actions/interact.mjs. Two collapse bugs
 * shipped behind exactly that gap.
 *
 * fixtures/controls.html carries one of each control in the shape real apps use
 * them: a flex <label> (the input renders as line 0, the words as line 1), a
 * role matrix of bare <td> checkboxes with no id/name/class, a native radio
 * group (no text inside the input), a <select> whose option is longer than the
 * probe's old 60-char cap, and React-Flow-shaped graph handles.
 *
 * The counts below are ground truth from that file. They are asserted, not
 * printed, because "5 checkboxes" looks fine until you know there are 8.
 */
async function controls() {
  const EXPECT = { checkboxes: 6, radios: 3, selects: 1, ports: 2 };  // minimums
  const url = `http://localhost:${CONTROLS_PORT}/controls.html`;

  if (!await waitFor(url, 1)) {
    bg('python3', ['-m', 'http.server', String(CONTROLS_PORT),
      '--directory', join(SKILL_DIR, 'fixtures')], 'controls-fixture');
    if (!await waitFor(url)) { bad(`controls fixture never answered on :${CONTROLS_PORT}`); return false; }
  }
  ok(`controls fixture on :${CONTROLS_PORT}`);

  const probed = await hc(['probe', '--url', url]);
  if (probed.code !== 0) { bad(`probe: ${probed.out.trim().split('\n').pop()}`); return false; }
  let found;
  try {
    found = JSON.parse(probed.out.slice(probed.out.indexOf('{')));
  } catch (err) {
    bad(`probe did not emit JSON: ${err.message}`); return false;
  }
  for (const [kind, min] of Object.entries(EXPECT)) {
    const n = (found[kind] || []).length;
    // A control the probe never reports cannot be planned, so this is the
    // earliest place the pipeline can be caught losing one.
    if (n >= min) ok(`probe: ${n} ${kind}`);
    else bad(`probe: ${n} ${kind}, expected >= ${min} — controls are collapsing into each other`);
  }

  const dir = join(OUT, 'controls-profile');
  rmSync(dir, { recursive: true, force: true });
  const toured = await hc(['tour', '--url', url, '--dir', dir,
    '--name', 'hc-controls', '--target', '40', '--writer', 'heuristic']);
  if (toured.code !== 0) { bad(`tour: ${toured.out.trim().split('\n').pop()}`); return false; }

  const beats = JSON.parse(readFileSync(join(dir, 'beats.json'), 'utf8'));
  const list = Array.isArray(beats) ? beats : beats.beats;
  const planned = new Set(list.map((b) => b.action));
  for (const action of ['check', 'choose', 'selectOption', 'connect']) {
    if (planned.has(action)) ok(`tour planned a ${action} beat`);
    else bad(`tour planned no ${action} beat — the probe gave the planner nothing to anchor it to`);
  }

  // The frame below is only evidence if the page's own count matches what is
  // drawn in it, and a repeated pair breaks exactly that: the second drag lands
  // on the coordinates of the first, so the fixture appends a second <line> on
  // top of the first and reports `"wires":2` over a picture with one wire in
  // it. Read off the plan rather than the picture, because a stacked line is
  // precisely what nobody can see.
  const wires = list.filter((b) => b.action === 'connect')
    .map((b) => [b.from, b.to].sort().join(' → '));
  const dupeWire = wires.find((w, i) => wires.indexOf(w) !== i);
  dupeWire
    ? bad(`the same wire is planned twice (${dupeWire}) — the second drag lands on the `
        + "first, so the state line counts 2 and the picture shows 1, and the frame "
        + 'that exists to prove what was driven now disagrees with itself')
    : ok(`${wires.length} connection(s) planned, no pair filmed twice`);

  const cap = await hc(['capture', '--profile', dir]);
  if (cap.code !== 0) { bad(`capture: ${cap.out.trim().split('\n').slice(-3).join(' ')}`); return false; }
  const tl = JSON.parse(readFileSync(join(dir, 'work', 'timeline.json'), 'utf8'));
  if (tl.failures.length) bad(`capture: ${tl.failures.length} beat(s) failed: ${tl.failures.join(', ')}`);
  else ok(`capture drove ${tl.beats.length} beats, none failed`);

  // The per-beat log has claimed the no-op branch while the picture changed, so
  // the recording is the authority on whether anything was actually driven.
  const frame = join(OUT, 'controls-final.png');
  spawnSync('ffmpeg', ['-v', 'error', '-sseof', '-1', '-i', join(dir, 'work', 'base.webm'),
    '-frames:v', '1', '-y', frame], { stdio: 'ignore' });
  existsSync(frame)
    ? ok('out/controls-final.png — read it: the page prints its own state as JSON')
    : bad('could not extract a final frame from the capture');
  return true;
}

/**
 * The NAVIGATION path — can cofisample reach a second screen?
 *
 * `controls` covers finding and driving a control once you are on the screen it
 * lives on. Nothing covered GETTING there, and the two failure modes below are
 * both invisible to `npm test`: one lives in `page.evaluate` (compute/explore/probe.mjs's
 * in-page `sel()`), the other only shows up across two probes of a live app
 * (compute/explore/explore.mjs `signature()`).
 *
 * `fixtures/tabs.html` is a Gradio-shaped tab strip — see the comment at the
 * top of that file for why each part of it is there. Ground truth: 4 tabs, 4
 * distinct panels. Anything less means a screen was lost, and a lost screen is
 * silent — the tour still exits 0 and still writes a profile.
 *
 * Both bugs this was written against are fixed; it is now a regression guard
 * and runs as part of `smoke`. See SKILL.md § The navigation path for what it
 * looked like when it was red, which is what it will look like again.
 */
async function nav() {
  const TABS = ['Overview', 'Datasets', 'Training', 'Reports'];
  const url = `http://localhost:${TABS_PORT}/tabs.html`;

  if (!await waitFor(url, 1)) {
    bg('python3', ['-m', 'http.server', String(TABS_PORT),
      '--directory', join(SKILL_DIR, 'fixtures')], 'tabs-fixture');
    if (!await waitFor(url)) { bad(`tabs fixture never answered on :${TABS_PORT}`); return false; }
  }
  ok(`tabs fixture on :${TABS_PORT}`);

  const probed = await hc(['probe', '--url', url]);
  if (probed.code !== 0) { bad(`probe: ${probed.out.trim().split('\n').pop()}`); return false; }
  let found;
  try {
    found = JSON.parse(probed.out.slice(probed.out.indexOf('{')));
  } catch (err) { bad(`probe did not emit JSON: ${err.message}`); return false; }

  // The decoy strip is 1px tall, so the probe's own visibility filter should
  // already have dropped it: 4 tabs reported, not 8.
  const tabs = found.tabs || [];
  tabs.length === TABS.length
    ? ok(`probe: ${tabs.length} tabs`)
    : bad(`probe: ${tabs.length} tabs, expected ${TABS.length}`);

  // The real assertion. A selector that is merely PRESENT is not enough — if
  // two tabs report the same string, whichever one `.first()` resolves to wins
  // and the others are unreachable. This is the check that catches the hidden
  // duplicate strip, and it is the same class of bug `sel()` in
  // compute/explore/probe-controls.mjs already guards against.
  const selectors = tabs.map((t) => t.selector);
  const dupes = selectors.filter((s, i) => selectors.indexOf(s) !== i);
  dupes.length === 0
    ? ok('probe: every tab selector is unique')
    : bad(`probe: ${new Set(dupes).size} selector(s) shared by more than one tab `
        + `(${JSON.stringify(dupes[0])}) — .first() will win and the rest are unreachable`);

  const dir = join(OUT, 'tabs-profile');
  rmSync(dir, { recursive: true, force: true });
  const toured = await hc(['tour', '--url', url, '--dir', dir,
    '--name', 'hc-tabs', '--target', '40', '--writer', 'heuristic', '--no-press']);
  if (toured.code !== 0) { bad(`tour: ${toured.out.trim().split('\n').pop()}`); return false; }

  // "N screens toured" is the line that matters; the skipped list explains a
  // shortfall. Both are printed on failure because the REASON is the content.
  const screens = (toured.out.match(/screen\(s\) toured: (.+)/) || [, ''])[1]
    .split(',').map((s) => s.trim()).filter(Boolean);
  if (screens.length >= TABS.length) {
    ok(`tour reached ${screens.length} screens`);
  } else {
    bad(`tour reached ${screens.length} screen(s), expected ${TABS.length} — tabs were lost`);
    for (const line of toured.out.split('\n').filter((l) => l.includes('skipped'))) {
      log(`      ${line.trim()}`);
    }
  }

  // Each screen becomes a CHAPTER, so identical names make the chapter markers
  // useless and the app picker report one screen. An app whose h1 sits above
  // the region it switches names every screen the same thing.
  const unique = new Set(screens);
  unique.size === screens.length
    ? ok(`tour named every screen distinctly (${[...unique].join(', ')})`)
    : bad(`tour named ${screens.length} screens with ${unique.size} distinct name(s) `
        + `(${JSON.stringify(screens[0])}) — every chapter will read the same`);

  // A target that dies on an actionability timeout costs 8s of wall clock and
  // prints "could not open" for a tab that WAS opened by another path. Correct
  // output, wrong by 8 seconds a time, and it hides real failures in noise.
  const stalls = toured.out.split('\n').filter((l) => /could not open.*Timeout/.test(l));
  stalls.length === 0
    ? ok('tour opened every target it tried, none timed out')
    : bad(`${stalls.length} target(s) died on an 8s actionability timeout — `
        + 'a selector matched more than one element and .first() picked an unclickable one');

  return failed === 0;
}

/**
 * What the app says about its own controls — the evidence narration quotes.
 *
 * Here rather than in `npm test` because `collectCopy` runs INSIDE the page:
 * every line of it is serialised into the browser, so the test runner never
 * executes any of it and a mistake surfaces as a wrong sentence in a finished
 * video. Both bugs this guards were found exactly this way and neither was
 * visible to 1093 passing tests.
 *
 * The failure it exists for is not a crash — it is ATTRIBUTION. A hint harvested
 * from the wrong element gives a control a confident, fluent, false description
 * in the application's own voice, and nothing downstream can tell that it is
 * wrong. See fixtures/help.html for the ground truth and what each case is.
 */
async function help() {
  const url = `http://localhost:${HELP_PORT}/help.html`;

  if (!await waitFor(url, 1)) {
    bg('python3', ['-m', 'http.server', String(HELP_PORT),
      '--directory', join(SKILL_DIR, 'fixtures')], 'help-fixture');
    if (!await waitFor(url)) { bad(`help fixture never answered on :${HELP_PORT}`); return false; }
  }
  ok(`help fixture on :${HELP_PORT}`);

  const probed = await hc(['probe', '--url', url]);
  if (probed.code !== 0) { bad(`probe: ${probed.out.trim().split('\n').pop()}`); return false; }
  let found;
  try {
    found = JSON.parse(probed.out.slice(probed.out.indexOf('{')));
  } catch (err) { bad(`probe did not emit JSON: ${err.message}`); return false; }

  const help_ = found.copy?.help || [];
  const textFor = (label) => help_.find((h) => h.label === label)?.text || null;

  // Kept: a tooltip that says something the label does not.
  /^Pushes this workspace live/.test(textFor('Deploy') || '')
    ? ok('help: a tooltip that explains the button is kept')
    : bad(`help: Deploy should quote its tooltip, got ${JSON.stringify(textFor('Deploy'))}`);

  // Kept, and the one substring matching threw away: "Runs …" contains "run".
  /^Runs every agent in the swarm/.test(textFor('Run') || '')
    ? ok('help: a description starting with the label\'s own word is kept')
    : bad('help: Run should quote aria-describedby, got '
        + `${JSON.stringify(textFor('Run'))} — comparing words, not substrings?`);

  // Rejected: the label again. Quoting it narrates "Deploy again. Deploy."
  textFor('Deploy again') == null
    ? ok('help: a tooltip that only repeats its label is refused')
    : bad(`help: "Deploy again" took ${JSON.stringify(textFor('Deploy again'))} as a description`);

  // Rejected: help-classed text exists in the document but not beside this
  // button. Anything that finds it here is searching the whole page.
  const strays = help_.filter((h) => /Unrelated help text/.test(h.text));
  strays.length === 0
    ? ok('help: no control was given a hint from elsewhere on the page')
    : bad(`help: ${JSON.stringify(strays[0].label)} was given a hint from the footer — `
        + 'this is the false-narration bug, not a cosmetic one');

  // A field's own sibling hint, which is where form help really lives.
  /^Searches every job/.test(textFor('Search jobs…') || '')
    ? ok('help: a field quotes the hint beside it')
    : bad(`help: the search field should quote its <small>, got ${JSON.stringify(textFor('Search jobs…'))}`);

  // A card that describes itself INSIDE its own button. Eight of these were on
  // screen in a real app, carrying the best product copy it had, and every one
  // was dropped: the sentence is a child, and nearbyHint reads siblings only.
  /^Classifies each request/.test(textFor('Router') || '')
    ? ok('help: a card quotes the description inside its own button')
    : bad(`help: Router should quote its inner description, got ${JSON.stringify(textFor('Router'))}`);

  // The label of a multi-line control is its FIRST LINE, the way probe.mjs and
  // explore-nav.mjs already name a card. Without that, the label is the name
  // and the description run together, and describes() then sees a repeat.
  help_.some((h) => h.label === 'Router')
    ? ok('help: a card is labelled by its name, not by its whole innerText')
    : bad(`help: no entry labelled "Router" — got ${JSON.stringify(help_.map((h) => h.label))}`);

  // Rejected: the sentence inside is the name again with a particle.
  textFor('Archive all') == null
    ? ok('help: a card whose inner sentence repeats its name is refused')
    : bad(`help: "Archive all" took ${JSON.stringify(textFor('Archive all'))} as a description`);

  const sections = found.copy?.sections || [];
  const schedules = sections.find((s) => s.heading === 'Schedules');
  schedules && /^Cron, or an event/.test(schedules.text)
    ? ok('help: a heading takes the paragraph under it')
    : bad(`help: Schedules should carry its blurb, got ${JSON.stringify(schedules)}`);

  // A heading followed by another heading has no blurb, and must not borrow the
  // next section's — that reads as fluent, plausible and about the wrong thing.
  // An h1 with a sub-paragraph is THE hero pattern, and sections queried
  // h2/h3 only — so a screen whose single heading is an h1 contributed nothing.
  const console_ = sections.find((s) => s.heading === 'Console');
  console_ && /^Every job you run/.test(console_.text)
    ? ok('help: an h1 takes the paragraph under it')
    : bad(`help: the h1 should carry its blurb, got ${JSON.stringify(console_)}`);

  // 35 characters. The old floor was 40, which a real tagline missed by one.
  found.copy?.lede === 'Every job you run, on one schedule.'
    ? ok('help: a short sentence still reads as the page lede')
    : bad(`help: lede should be the h1 blurb, got ${JSON.stringify(found.copy?.lede)}`);

  sections.some((s) => s.heading === 'Bare')
    ? bad('help: "Bare" has no paragraph and was given one anyway')
    : ok('help: a heading with no paragraph borrows nobody else\'s');

  return failed === 0;
}

/** The preview player, and proof it actually plays. */
/**
 * The THIRD-PARTY press policy — what cofisample will touch on a site it does not own.
 *
 * This is the only path here where being wrong reaches a stranger rather than a
 * recording. `--third-party` inverts the press policy into an allowlist, and the
 * allowlist rules on STRUCTURE — the form around a button, a role, an aria-label
 * on a chevron — because no verb list survives the tenth listings site.
 *
 * Which is exactly why it cannot be checked by `npm test`. Structure is
 * collected INSIDE the page, by three separate in-page collectors that cannot
 * import each other (probe.mjs, probe-controls.mjs, explore-nav.mjs). The rules
 * in compute/plan/refusals.mjs are pure and beautifully unit-tested; they were also
 * being handed a bare label by two of those three collectors, and a bare label
 * makes every one of them read the wrong way round:
 *
 *   - "Neighborhood" (a disclosure) → refused as "not a view-only control"
 *   - "›" (rel=next, aria-label="Next page") → refused, for having no words
 *   - "Search homes near me" (a lead form over an email + tel field) → ALLOWED,
 *     because VIEW_ONLY matches ^search. The tour pressed it and POSTed the form.
 *
 * 1456 unit tests passed throughout. The gap was never in the rules; it was in
 * what reached them, and only a live page has that.
 *
 * So this asserts in two layers, and the order is the diagnosis:
 *   1. the probe still CARRIES structure  → if this is red, a collector was flattened
 *   2. the verdicts and the live tour     → if only this is red, a rule changed
 *
 * fixtures/thirdparty.html is the ground truth; its header comment says what
 * each control is and why. Read it before changing an expectation here.
 */
async function thirdparty() {
  // Every entry is a control the fixture puts on the page on purpose. `press`
  // is the verdict; a control cofisample must never operate is `false`.
  const TRUTH = [
    { text: 'Search', press: true },          // submit over a search field
    { text: 'Rent', press: true },            // role="tab"
    { text: 'Neighborhood', press: true },    // aria-expanded disclosure
    { text: '‹', press: true },               // rel="prev", no text at all
    { text: '›', press: true },               // rel="next", no text at all
    { text: 'Search homes near me', press: false },  // lead form; the override
    { text: 'Contact agent', press: false },
    { text: 'Sign up', press: false },
    // Refused by SPENDS before third-party mode is ever consulted. A real tab,
    // deliberately lost — see fixtures/thirdparty.html § REFUSED.
    { text: 'Buy', press: false },
  ];
  const url = `http://localhost:${THIRDPARTY_PORT}/thirdparty.html`;

  if (!await waitFor(url, 1)) {
    bg('python3', ['-m', 'http.server', String(THIRDPARTY_PORT),
      '--directory', join(SKILL_DIR, 'fixtures')], 'thirdparty-fixture');
    if (!await waitFor(url)) { bad(`thirdparty fixture never answered on :${THIRDPARTY_PORT}`); return false; }
  }
  ok(`thirdparty fixture on :${THIRDPARTY_PORT}`);

  const probed = await hc(['probe', '--url', url, '--settle', String(QUICK_SETTLE)]);
  if (probed.code !== 0) { bad(`probe: ${probed.out.trim().split('\n').pop()}`); return false; }
  let found;
  try {
    found = JSON.parse(probed.out.slice(probed.out.indexOf('{')));
  } catch (err) { bad(`probe did not emit JSON: ${err.message}`); return false; }

  const seen = new Map();
  for (const c of [...(found.buttons || []), ...(found.tabs || [])]) {
    if (c.text && !seen.has(c.text)) seen.set(c.text, c);
  }

  // LAYER 0 — did the whole schema survive the trip out of the page?
  //
  // compute/explore/descriptor.mjs owns the field list and compute/explore/probe.mjs asserts it at the
  // seam, so a real drop now throws inside `probe` rather than reaching here.
  // Checked again anyway, over EVERY control the page reported rather than the
  // five named below: this is the only place the assertion itself is exercised
  // against a real browser, and a boundary check that is never run against a
  // real boundary is a comment.
  const everything = ['buttons', 'tabs', 'inputs', 'checkboxes', 'radios', 'selects', 'ports']
    .flatMap((kind) => found[kind] || []);
  const short = everything.find((c) => !isComplete(c));
  short
    ? bad(`a probed control is missing schema keys — ${describeControl(short)}; `
        + `expected all of: ${DESCRIPTOR_KEYS.join(', ')}`)
    : ok(`probe: ${everything.length} controls, every one carries the whole schema`);

  // LAYER 1 — do the fields that decide a verdict hold the right VALUES?
  //
  // Named field by field rather than "has some keys", because each one is the
  // only thing that carries a particular control: without formInputTypes the
  // lead form is invisible, without rel the chevron is, without ariaExpanded
  // the disclosure is. A collector that drops one drops a whole class of site.
  const CARRIES = [
    ['Neighborhood', 'ariaExpanded', (c) => c.ariaExpanded !== undefined && c.ariaExpanded !== null],
    ['Rent', 'role', (c) => c.role === 'tab'],
    ['›', 'rel', (c) => c.rel === 'next'],
    ['›', 'ariaLabel', (c) => /next/i.test(c.ariaLabel || '')],
    ['Search homes near me', 'formInputTypes', (c) => [].concat(c.formInputTypes || []).includes('email')],
  ];
  for (const [text, field, holds] of CARRIES) {
    const c = seen.get(text);
    if (!c) { bad(`probe never reported ${JSON.stringify(text)} — the fixture changed, or it is being filtered out`); continue; }
    holds(c)
      ? ok(`probe: ${JSON.stringify(text)} carries ${field}`)
      : bad(`probe: ${JSON.stringify(text)} lost ${field} — the descriptor was flattened to a label, `
          + 'and every structural rule in compute/plan/refusals.mjs is now reading the wrong way round');
  }

  // LAYER 2a — the verdict on each control the probe actually reported.
  const POLICY = { kind: 'third-party', refuse: [] };
  for (const { text, press } of TRUTH) {
    const c = seen.get(text);
    if (!c) { bad(`probe never reported ${JSON.stringify(text)}`); continue; }
    const v = mayOperate(c, POLICY);
    if (v.ok === press) {
      ok(`${press ? 'presses' : 'refuses'} ${JSON.stringify(text)}`);
    } else if (press) {
      bad(`refuses ${JSON.stringify(text)}, which only changes the view — ${v.reason}`);
    } else {
      // The one that matters. A false ALLOW here is a form submitted to a
      // stranger, not a beat missing from a video.
      bad(`WOULD PRESS ${JSON.stringify(text)} — it reaches a person`);
    }
  }

  // LAYER 2b — the live tour. The verdicts above are the policy answering a
  // question; this is whether the tour asks it. Two separate call sites reach
  // mayOperate (compute/explore/explore-nav.mjs judgeTarget for navigation, compute/plan/plan.mjs
  // for the per-screen press) and each one has independently arrived there
  // holding nothing but a label.
  const dir = join(OUT, 'thirdparty-profile');
  rmSync(dir, { recursive: true, force: true });
  const toured = await hc(['tour', '--url', url, '--dir', dir, '--name', 'hc-thirdparty',
    '--target', '40', '--writer', 'heuristic', '--third-party', '--settle', String(QUICK_SETTLE)]);
  if (toured.code !== 0) { bad(`tour: ${toured.out.trim().split('\n').pop()}`); return false; }

  // The wall covers the search field with inset:0, so this is not cosmetic: if
  // dismissal does not run BEFORE the ready check, every later beat films the
  // overlay and the run still exits 0. Reject is preferred to Accept — cofisample
  // declines tracking on a site it is only visiting.
  /consent: clicked "Reject all"/.test(toured.out)
    ? ok('consent: dismissed the wall with "Reject all" before probing')
    : bad('the cookie wall was never dismissed, or "Accept all" was clicked — '
        + 'everything after this is a recording of an overlay');

  // A control that reaches a person must appear in the tour's own refusal log.
  // Absence is not proof it was left alone — it is proof of nothing — so this
  // asserts the REASON, which only the transmitting rules can produce.
  for (const { text, press } of TRUTH) {
    if (press) continue;
    const line = toured.out.split('\n').find((l) => l.includes(text) && /skipped|not pressed/.test(l));
    if (!line) bad(`tour never accounted for ${JSON.stringify(text)} — it was pressed, or never seen`);
    // "destructive or terminal" is compute/explore/explore-nav.mjs's own FORBIDDEN copy
    // answering first — a different sentence for the same refusal.
    else if (/is not a view-only control|transmits rather than|moves real money|direct line|destructive or terminal/.test(line)) {
      ok(`tour left ${JSON.stringify(text)} alone`);
    } else {
      bad(`tour skipped ${JSON.stringify(text)} for the wrong reason (${line.trim().slice(0, 80)}) — `
        + 'it dodged this one by luck, and the next site will not be laid out the same way');
    }
  }

  // Typing is not pressing, and the press policy never governed it. The lead
  // form's "Your name" is a bare type="text" and the search box is
  // type="search" — which the probe collects LATER — so on nothing but DOM
  // order the type beat chose the contact form and the video was a stranger's
  // lead capture with "City, ZIP or address" typed into it. Read off the beats
  // rather than the log: this leaves no trace in the skipped list, because
  // nothing was skipped.
  const beats = JSON.parse(readFileSync(join(dir, 'beats.json'), 'utf8'));
  const list = Array.isArray(beats) ? beats : beats.beats;
  // A direct line to a person, in the fixture precisely so this path has one.
  // It is unit-covered in compute/plan/refusals.test.mjs, but a rule that holds on a
  // constructed object and never on a real page is the exact gap that let the
  // policy invert — so the beats are checked for it too.
  const mailto = list.find((b) => /mailto:/i.test(JSON.stringify(b)));
  mailto
    ? bad(`a beat operates a mailto: link (${mailto.id}) — that sends a stranger a message`)
    : ok('no beat operates a mailto: link');

  const TRANSMITTING_FIELD = /Your email|Your phone|Your name|type="email"|type="tel"/i;
  const typed = list.filter((b) => b.action === 'type'
    && TRANSMITTING_FIELD.test(String(b.selector || '')));
  typed.length === 0
    ? ok('no beat types into a field that collects a way to reach someone')
    : bad(`a type beat fills ${JSON.stringify(typed[0].selector)} — that is a lead form, `
        + 'and the only thing between it and a submitted one is which beat comes next');

  // The listings are the site. Three `<a class="card">` in a content grid are
  // in no nav, aside or header, so the link loop in compute/explore/explore-nav.mjs never
  // saw them and the button-grid heuristic only queries buttons — a tour of a
  // listings site reached one screen and skipped NOTHING, because there was
  // nothing to skip. That reads exactly like a simple site.
  //
  // Asserted on the screen, not on the candidate list: being offered a target
  // and opening it are different, and only the second one is a video.
  const screens = (toured.out.match(/screen\(s\) toured: (.+)/) || [, ''])[1];
  /1234 Elm St|Elm St/.test(screens)
    ? ok('tour opened a listing — a card grid made of links is reachable')
    : bad(`tour never opened a listing (${screens.trim()}) — a content grid of `
        + '<a> is in no nav, so nothing collected it and the site looks like one screen');

  // Nothing may be filmed on a URL the fixture does not serve. A followed link
  // that 404s becomes "Error response" — a screen the tour reports reaching,
  // and a POST that landed somewhere is what that looks like from here.
  /error|not found|404/i.test(screens)
    ? bad(`tour filmed an error page (${screens.trim()}) — something submitted or followed a dead link`)
    : ok(`tour stayed on real pages (${screens.trim()})`);

  // The picture is the authority on the overlay, the same way controls-final.png
  // is on what was driven: a run that films through the wall is green
  // everywhere else and the mp4 is four minutes of cookie copy.
  //
  // The LAST frame, not the first. Chromium starts recording when the context
  // opens, which is before `page.goto` and therefore before capture.mjs can
  // dismiss anything — frame 0 of base.webm is legitimately the wall on every
  // healthy run, and asserting on it fails the pipeline for working correctly.
  quickenHolds(join(dir, 'beats.json'));
  const cap = await hc(['capture', '--profile', dir]);
  if (cap.code !== 0) { bad(`capture: ${cap.out.trim().split('\n').slice(-3).join(' ')}`); return false; }
  const frame = join(OUT, 'thirdparty-final.png');
  spawnSync('ffmpeg', ['-v', 'error', '-sseof', '-1', '-i', join(dir, 'work', 'base.webm'),
    '-frames:v', '1', '-y', frame], { stdio: 'ignore' });
  existsSync(frame)
    ? ok('out/thirdparty-final.png — read it: listings, not a wall of cookie copy')
    : bad('could not extract a final frame from the capture');

  return failed === 0;
}

/**
 * The one assumption the shared reader rests on: a strict CSP does not stop it.
 *
 * compute/explore/descriptor.mjs ships `readControl` to the page as SOURCE and each
 * collector rebuilds it with `new Function`. That is only safe because
 * Playwright evaluates through the DevTools protocol, which is exempt from the
 * page's Content-Security-Policy — and "exempt" is a property of Chromium and
 * Playwright, not of anything in this repo. If it ever stops being true, every
 * collector throws on every site that sends a CSP header, which is most of the
 * sites `--third-party` exists for.
 *
 * So it is measured, against a header rather than a meta tag: a meta CSP on a
 * `setContent` page is applied late enough to give a false pass. The control in
 * this test is `inlineScript` — if that is not BLOCKED, the CSP is not being
 * enforced and the rest of the run proves nothing.
 */
async function csp() {
  const { createServer } = await import('node:http');
  const { collectorArgs, assertComplete } = await import(join(UNIT, 'compute', 'explore', 'descriptor.mjs'));
  const { collectNav } = await import(join(UNIT, 'compute', 'explore', 'explore-nav.mjs'));

  const srv = createServer((req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/html',
      // The strictest thing a real site sends. No eval, no inline.
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; object-src 'none'",
    });
    res.end('<!doctype html><nav><a href="/p/2" rel="next" aria-label="Next page">&#8250;</a></nav>');
  });
  await new Promise((r) => srv.listen(CSP_PORT, r));
  ok(`csp fixture on :${CSP_PORT} — script-src 'self'`);

  const b = await browser();
  try {
    const page = await (await b.newContext()).newPage();
    await page.goto(`http://localhost:${CSP_PORT}/`, { waitUntil: 'domcontentloaded' });

    // The control. Without this the rest is a test of nothing.
    const inline = await page.evaluate(() => {
      const s = document.createElement('script');
      s.textContent = 'window.__ran = 1';
      document.head.appendChild(s);
      return window.__ran === 1 ? 'RAN' : 'BLOCKED';
    });
    inline === 'BLOCKED'
      ? ok('csp is live — an injected inline script was blocked')
      : bad('the CSP is not being enforced, so this check proves nothing');

    const targets = await page.evaluate(collectNav, collectorArgs());
    assertComplete(targets, 'explore-nav.mjs collectNav()');
    const next = targets.find((t) => t.rel === 'next');
    next
      ? ok('collector rebuilt its reader and returned a full descriptor under CSP')
      : bad('the collector returned nothing usable under CSP — `new Function` may no longer be exempt');
    if (next) {
      next.ariaLabel === 'Next page'
        ? ok(`csp: structure survived (rel=${next.rel}, ariaLabel=${JSON.stringify(next.ariaLabel)})`)
        : bad('the descriptor came back without its attributes under CSP');
    }
  } catch (err) {
    bad(`csp: ${err.message.split('\n')[0]}`);
  } finally {
    await b.close();
    srv.close();
  }
  return failed === 0;
}

async function player() {
  // serve.mjs itself, not `cli.mjs serve`: that wrapper runs it with spawnSync, so
  // killing the wrapper orphaned the server (one per run) and each orphan pushed the
  // next player one port up until one took :4180 and `ui` filmed the wrong server.
  // The port is passed explicitly so a taken one fails loudly instead of sliding,
  // and it is one this run found free: :4173 is also what an editor's live preview
  // likes (Cursor held it), and waiting on a port someone else owns reads their 404.
  const port = await freePort();
  bg(process.execPath, [join(UNIT, 'ui', 'player', 'serve.mjs'), String(port)], 'player',
    { COFISAMPLE_DIST: join(PROFILE, 'dist') });
  const url = `http://localhost:${port}/player/index.html`;
  if (!await waitFor(url)) { bad(`preview player never came up on :${port}`); return false; }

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

/** The animated-content section lives in animated.mjs; it is handed what it needs. */
const animated = () => animatedSection({
  port: ANIM_PORT, skillDir: SKILL_DIR, out: OUT, hc, ok, bad, bg, waitFor, rmSync, quickenHolds,
});

const QUICK_SETTLE = 0.5;
const QUICK_HOLD_SCALE = 0.25;

/**
 * Shrink every beat's hold in a scratch profile. A hold is a passive wait so a
 * viewer can read the caption; it does not change what a beat does, and this check
 * is only "did every beat film", so recording the full length would be 60s of
 * waiting. Only the throwaway profile under out/ is rewritten, never a real one.
 * Failures are loud: an unreadable profile is a red line, not a skipped scale.
 */
function quickenHolds(beatsPath) {
  try {
    const spec = JSON.parse(readFileSync(beatsPath, 'utf8'));
    for (const b of spec.beats || []) {
      if (typeof b.hold === 'number') b.hold = Math.max(0.3, +(b.hold * QUICK_HOLD_SCALE).toFixed(2));
    }
    writeFileSync(beatsPath, `${JSON.stringify(spec, null, 2)}\n`);
  } catch (err) {
    bad(`could not shorten holds in ${beatsPath}: ${err.message}`);
  }
}

/**
 * One walk, every film, every film captured.
 *
 * `tour --films all` on fixtures/origin: a link, then clicks, then a tab two
 * screens deep — the shape that broke replay before. Each film is captured for
 * real; a film whose beats cannot be filmed is a red line here, not a broken
 * video someone finds later. Then the saved walk is re-cut with --aim, which
 * needs no browser for the cut itself.
 */
async function films() {
  const url = `http://localhost:${FILMS_PORT}/origin/index.html`;
  if (!await waitFor(url, 1)) {
    bg('python3', ['-m', 'http.server', String(FILMS_PORT),
      '--directory', join(SKILL_DIR, 'fixtures')], 'films-fixture');
    if (!await waitFor(url)) { bad(`films fixture never answered on :${FILMS_PORT}`); return false; }
  }
  ok(`films fixture on :${FILMS_PORT}`);

  const base = join(OUT, 'films');
  rmSync(base, { recursive: true, force: true });
  // The fixture is a static local page, so the walk need not wait 1.5s per screen.
  const made = await hc(['tour', '--url', url, '--name', 'hc-films', '--dir', base,
    '--films', 'all', '--writer', 'heuristic', '--settle', String(QUICK_SETTLE)]);
  if (made.code !== 0) { bad(`tour --films: ${made.out.trim().split('\n').pop()}`); return false; }

  const mapPath = join(base, 'hc-films.map.json');
  existsSync(mapPath) ? ok('the walk was saved') : bad(`no saved walk at ${mapPath}`);

  // Each film is its own profile dir with its own work/, so the captures share
  // nothing but the read-only fixture server. Run together, report in order.
  const filmNames = ['hero', 'walkthrough', 'pitch', 'social', 'spotlight', 'howto'];
  const caps = await Promise.all(filmNames.map(async (film) => {
    const dir = join(base, `hc-films-${film}`);
    if (!existsSync(join(dir, 'beats.json'))) return { film, dir, missing: true };
    quickenHolds(join(dir, 'beats.json'));
    return { film, dir, cap: await hc(['capture', '--profile', dir]) };
  }));
  for (const { film, dir, missing, cap } of caps) {
    if (missing) { bad(`${film}: no profile written`); continue; }
    let failures = [];
    try {
      failures = JSON.parse(readFileSync(join(dir, 'work', 'timeline.json'), 'utf8')).failures || [];
    } catch (err) { failures = [`no timeline (${err.message})`]; }
    cap.code === 0 && failures.length === 0
      ? ok(`${film}: captured, no failed beats`)
      : bad(`${film}: capture exit ${cap.code}, ${failures.length} failed — ${JSON.stringify(failures[0]).slice(0, 160)}`);
  }

  const recut = await hc(['tour', '--from-map', mapPath, '--name', 'hc-films', '--dir', base,
    '--films', 'spotlight', '--aim', 'History', '--force', '--writer', 'heuristic']);
  recut.code === 0 && existsSync(join(base, 'hc-films-spotlight', 'beats.json.bak'))
    ? ok('--from-map --aim re-cut spotlight, previous beats kept as .bak')
    : bad(`re-cut: ${recut.out.trim().split('\n').pop()}`);
  return failed === 0;
}

/**
 * Films that improve lap by lap — two laps, the heuristic writer, the origin
 * fixture. Lap 2 must not walk again, and every film must end finished,
 * plateaued (out of laps) or skipped by name — never blocked.
 */
async function agentFilms() {
  const url = `http://localhost:${FILMS_PORT}/origin/index.html`;
  if (!await waitFor(url, 1)) {
    bg('python3', ['-m', 'http.server', String(FILMS_PORT), '--directory', join(SKILL_DIR, 'fixtures')], 'films-fixture');
    if (!await waitFor(url)) { bad(`films fixture never answered on :${FILMS_PORT}`); return false; }
  }
  const base = join(OUT, 'agent-films');
  rmSync(base, { recursive: true, force: true });
  const run = await hc(['agent', '--url', url, '--name', 'hc-af', '--dir', base, '--films', 'hero,howto',
    '--laps', '2', '--team', 'writer=heuristic', '--narrations', '4']);
  const walks = (run.out.match(/▸ touring "hc-af"/g) || []).length;
  walks === 1 ? ok('walked once across two laps') : bad(`walked ${walks} times`);
  const report = join(base, 'hc-af.agent.md');
  existsSync(report) ? ok('run report written') : bad(`no report at ${report}`);
  const text = existsSync(report) ? readFileSync(report, 'utf8') : '';
  /\| (hero|howto) \| blocked/.test(text) ? bad('a film ended blocked') : ok('no film blocked');
  existsSync(join(base, 'hc-af-hero', 'scripts.md')) ? ok('hero scripts.md written') : bad('no hero scripts.md');
  run.code === 0 ? ok('exit 0') : bad(`exit ${run.code}: ${run.out.trim().split('\n').pop()}`);
  return failed === 0;
}

/** Run one section into its own log buffer; print it as a block when done. */
async function section(name, fn) {
  const buf = [];
  const t0 = Date.now();
  await sink.run(buf, async () => {
    try { await fn(); } catch (err) { bad(`${name}: threw — ${err.stack || err}`); }
  });
  process.stdout.write(`${buf.join('\n')}\n  (${name}: ${Math.round((Date.now() - t0) / 1000)}s)\n`);
}

const [cmd = 'smoke', ...rest] = process.argv.slice(2);

// A previous run that was killed before its `finally` may have left a server
// holding a port this one needs. Reaped by recorded pid, so nothing outside
// this driver is ever touched.
reapLeftovers();

try {
  switch (cmd) {
    case 'smoke':
      log('cofisample smoke');
      // Sections own distinct ports and out/ dirs, so they overlap. The demo
      // chain stays ordered (it shares :5170/:4173/:4180). Each section's
      // exception is a red line, never an unhandled rejection.
      await Promise.all([
        section('demo', async () => { if (await serveDemo()) { await pipeline(); await player(); await ui(); } }),
        section('controls', controls), section('nav', nav), section('help', help),
        section('thirdparty', thirdparty), section('csp', csp), section('films', films),
        section('animated', animated),
      ]);
      break;
    case 'controls': await controls(); break;
    case 'nav': await nav(); break;
    case 'help': await help(); break;
    case 'thirdparty': await thirdparty(); break;
    case 'csp': await csp(); break;
    case 'films': await films(); break;
    case 'animated': await animated(); break;
    case 'agent-films': await agentFilms(); break;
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
      log(`unknown: ${cmd}\n  one of: smoke, serve-demo, pipeline, player, ui, controls, nav, help, thirdparty, csp, shoot`);
      process.exit(2);
  }
} finally {
  if (cmd !== 'serve-demo') stopAll();
}

log(failed === 0 ? '\nOK' : `\n${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
