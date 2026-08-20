#!/usr/bin/env node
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
import { existsSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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
const PLAYER_PORT = 4173;
const UI_PORT = 4180;

const children = [];
let failed = 0;

const log = (m) => process.stdout.write(`${m}\n`);
const ok = (m) => log(`  ✓ ${m}`);
const bad = (m) => { failed += 1; log(`  ✗ ${m}`); };

/** Run a cofisample command, streaming nothing; return { code, out }. */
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
  // The preview and web servers are cofisample's own; stop any that outlived us.
  spawnSync('pkill', ['-f', 'player/serve.mjs'], { stdio: 'ignore' });
  spawnSync('pkill', ['-f', 'cli.mjs web'], { stdio: 'ignore' });
  // `tour` registers what it scaffolds, so the controls run would otherwise
  // leave a fixture profile in the user's app picker after every smoke.
  for (const name of ['hc-controls', 'hc-tabs']) {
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

/**
 * The controls a walkthrough drives that are not buttons.
 *
 * profiles/demo-app is buttons and text, so `smoke` never executes the control
 * probe, the control planner, or check/choose/selectOption/connect — the entire
 * path from probe-controls.mjs through actions/interact.mjs. Two collapse bugs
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

  const probed = hc(['probe', '--url', url]);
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
  const toured = hc(['tour', '--url', url, '--dir', dir,
    '--name', 'hc-controls', '--target', '40', '--writer', 'heuristic']);
  if (toured.code !== 0) { bad(`tour: ${toured.out.trim().split('\n').pop()}`); return false; }

  const beats = JSON.parse(readFileSync(join(dir, 'beats.json'), 'utf8'));
  const list = Array.isArray(beats) ? beats : beats.beats;
  const planned = new Set(list.map((b) => b.action));
  for (const action of ['check', 'choose', 'selectOption', 'connect']) {
    if (planned.has(action)) ok(`tour planned a ${action} beat`);
    else bad(`tour planned no ${action} beat — the probe gave the planner nothing to anchor it to`);
  }

  const cap = hc(['capture', '--profile', dir]);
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
 * both invisible to `npm test`: one lives in `page.evaluate` (core/probe.mjs's
 * in-page `sel()`), the other only shows up across two probes of a live app
 * (core/explore.mjs `signature()`).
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

  const probed = hc(['probe', '--url', url]);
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
  // core/probe-controls.mjs already guards against.
  const selectors = tabs.map((t) => t.selector);
  const dupes = selectors.filter((s, i) => selectors.indexOf(s) !== i);
  dupes.length === 0
    ? ok('probe: every tab selector is unique')
    : bad(`probe: ${new Set(dupes).size} selector(s) shared by more than one tab `
        + `(${JSON.stringify(dupes[0])}) — .first() will win and the rest are unreachable`);

  const dir = join(OUT, 'tabs-profile');
  rmSync(dir, { recursive: true, force: true });
  const toured = hc(['tour', '--url', url, '--dir', dir,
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

  const probed = hc(['probe', '--url', url]);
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

  const sections = found.copy?.sections || [];
  const schedules = sections.find((s) => s.heading === 'Schedules');
  schedules && /^Cron, or an event/.test(schedules.text)
    ? ok('help: a heading takes the paragraph under it')
    : bad(`help: Schedules should carry its blurb, got ${JSON.stringify(schedules)}`);

  // A heading followed by another heading has no blurb, and must not borrow the
  // next section's — that reads as fluent, plausible and about the wrong thing.
  sections.some((s) => s.heading === 'Bare')
    ? bad('help: "Bare" has no paragraph and was given one anyway')
    : ok('help: a heading with no paragraph borrows nobody else\'s');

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
      log('cofisample smoke');
      if (await serveDemo()) { pipeline(); await player(); await ui(); }
      await controls();
      await nav();
      await help();
      break;
    case 'controls': await controls(); break;
    case 'nav': await nav(); break;
    case 'help': await help(); break;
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
      log(`unknown: ${cmd}\n  one of: smoke, serve-demo, pipeline, player, ui, controls, nav, shoot`);
      process.exit(2);
  }
} finally {
  if (cmd !== 'serve-demo') stopAll();
}

log(failed === 0 ? '\nOK' : `\n${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
