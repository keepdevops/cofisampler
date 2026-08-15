/**
 * The autonomous loop: does lap N+1 really start from what lap N learned, and
 * does it stop when it has stopped learning?
 *
 * The tour is injected, so none of this needs a browser, an app or ffmpeg — the
 * fake tour writes to a real store in a temp directory the same way `walkApp`
 * does, because "lap 2 saw lap 1's screens" is a fact about the store and would
 * mean nothing asserted against a stub that never wrote one.
 *
 *   node --test core/agent-command.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agentCommand, lapEvidence, lapsFrom, stateOf, MAX_LAPS, DEFAULT_LAPS } from './agent-command.mjs';
import { recall, remember } from './learned-cycle.mjs';
import { POINTS } from './agent-score.mjs';

const tempDir = () => mkdtempSync(join(tmpdir(), 'herocap-agent-'));

/** A screen as both explorers report one — the shape planTour reads. */
const screen = (name) => ({
  name, signature: `sig-${name}`, digest: { title: name, headings: [name] }, probe: {},
});

/**
 * A tour that finds `plan[lap]` screens and records `plan[lap].lessons`.
 *
 * It goes through `remember` rather than writing JSON by hand, so what the loop
 * reads back is what a real tour would have left behind.
 */
function fakeTour(plan, opts = {}) {
  const seen = [];
  let lap = 0;
  const tour = async ({ flags, learnedOpts }) => {
    const step = plan[Math.min(lap, plan.length - 1)];
    lap += 1;
    const known = recall(flags.name, learnedOpts, () => {});
    // What this lap was handed. The assertion the whole loop exists for.
    seen.push(stateOf(known.store));
    const screens = step.screens.map(screen);
    remember(known.store, {
      screens,
      lessons: step.lessons || [],
      opts: learnedOpts,
    });
    return {
      name: flags.name,
      title: flags.name,
      screens,
      beats: [{ id: '01-open' }],
      notes: [],
      dropped: step.dropped || 0,
      seconds: 60,
      ...opts,
    };
  };
  return { tour, seen };
}

// ── --laps ──────────────────────────────────────────────────────────────────

test('laps defaults rather than demanding a number for the common case', () => {
  assert.equal(lapsFrom(undefined), DEFAULT_LAPS);
  assert.equal(lapsFrom(''), DEFAULT_LAPS);
  assert.equal(lapsFrom(2), 2);
  assert.equal(lapsFrom('4'), 4);
});

test('a lap count out of range is refused, never clamped', () => {
  // Clamped, `--laps 40` would look honoured and then report a plateau nobody
  // asked to stop at. Each lap is a full walk of someone's live application.
  assert.throws(() => lapsFrom(40), new RegExp(`1–${MAX_LAPS}`));
  assert.throws(() => lapsFrom(0), /1–/);
  assert.throws(() => lapsFrom(2.5), /whole number/);
  assert.throws(() => lapsFrom('lots'), /lots/);
});

// ── the state one lap hands the next ────────────────────────────────────────

test('lap 2 starts from the screens and flows lap 1 wrote down', async () => {
  const dir = tempDir();
  const { tour, seen } = fakeTour([
    { screens: ['Home', 'Agents'] },
    { screens: ['Home', 'Agents', 'Runs'] },
  ]);
  await agentCommand({
    flags: { url: 'http://localhost:3000', name: 'app', laps: 2 },
    learnedOpts: { dir }, log: () => {}, tour,
  });

  assert.deepEqual(seen[0].screens, [], 'lap 1 should start blind');
  assert.deepEqual(seen[1].screens.sort(), ['Agents', 'Home'], 'lap 2 lost lap 1');
  // A two-screen walk is a flow, and the next lap is meant to be steered by it.
  assert.deepEqual(seen[1].flows, ['Home→Agents']);
});

test('a control lap 1 proved unusable is refused by the time lap 2 starts', async () => {
  const dir = tempDir();
  // Two consecutive unrecoverable observations is what REFUSE_AFTER asks for,
  // so this is the store's own rule deciding, not the agent's.
  const trap = { label: 'Debug', selector: '#dbg', outcome: 'unrecoverable' };
  const { tour, seen } = fakeTour([
    { screens: ['Home', 'Agents'], lessons: [trap] },
    { screens: ['Home', 'Agents'], lessons: [trap] },
    { screens: ['Home', 'Agents'] },
  ]);
  await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 3 },
    learnedOpts: { dir }, log: () => {}, tour,
  });
  assert.deepEqual(seen[0].refusals, []);
  assert.deepEqual(seen[2].refusals, ['Debug']);
});

test('what changed per lap is reported, not left for the operator to diff', async () => {
  const dir = tempDir();
  const { tour } = fakeTour([
    { screens: ['Home', 'Agents'] },
    { screens: ['Home', 'Agents', 'Runs', 'Launch'] },
  ]);
  const out = await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 2 },
    learnedOpts: { dir }, log: () => {}, tour,
  });
  assert.deepEqual(out.laps[0].changed.screens.sort(), ['Agents', 'Home']);
  assert.deepEqual(out.laps[1].changed.screens.sort(), ['Launch', 'Runs']);
  assert.ok(out.laps[1].score > 0);
});

// ── stopping ────────────────────────────────────────────────────────────────

test('the loop stops early once two laps in a row find nothing new', async () => {
  const dir = tempDir();
  const { tour } = fakeTour([
    { screens: ['Home', 'Agents'] },
    { screens: ['Home', 'Agents'] },
  ]);
  const out = await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: MAX_LAPS },
    learnedOpts: { dir }, log: () => {}, tour,
  });
  assert.equal(out.stopped, 'plateau');
  assert.equal(out.laps.length, 3, 'should not have spent all five walks');
});

test('a loop that keeps finding screens runs every lap it was given', async () => {
  const dir = tempDir();
  const { tour } = fakeTour([
    { screens: ['A', 'B'] },
    { screens: ['A', 'B', 'C', 'D'] },
    { screens: ['A', 'B', 'C', 'D', 'E', 'F'] },
  ]);
  const out = await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 3 },
    learnedOpts: { dir }, log: () => {}, tour,
  });
  assert.equal(out.stopped, 'laps');
  assert.equal(out.laps.length, 3);
});

// ── scaffolding and building ────────────────────────────────────────────────

test('the loop is useful with no scaffold and no build at all', async () => {
  // capture wants a browser and render wants ffmpeg; the screens, flows and
  // lessons are written by the walk, so a machine with neither still learns.
  const dir = tempDir();
  const { tour } = fakeTour([{ screens: ['Home', 'Agents'] }]);
  const out = await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 1 },
    learnedOpts: { dir }, log: () => {}, tour,
  });
  assert.equal(out.dir, null);
  assert.equal(out.laps.length, 1);
  assert.deepEqual(recall('app', { dir }).store.screens.Home.seen, 1);
});

test('a scaffold that refuses does not end the run — the lessons are already kept', async () => {
  const dir = tempDir();
  const { tour } = fakeTour([
    { screens: ['Home', 'Agents'] },
    { screens: ['Home', 'Agents', 'Runs'] },
  ]);
  const said = [];
  const out = await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 2 },
    learnedOpts: { dir },
    log: (m) => said.push(m),
    tour,
    scaffold: () => { throw new Error('already exists — pass --force'); },
  });
  assert.equal(out.laps.length, 2);
  assert.equal(out.dir, null);
  assert.match(said.join('\n'), /already exists/);
});

test('nothing is built when nothing was written — a stale cut is not this lap', async () => {
  const dir = tempDir();
  const { tour } = fakeTour([{ screens: ['Home', 'Agents'] }]);
  let built = 0;
  await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 1 },
    learnedOpts: { dir },
    log: () => {},
    tour,
    scaffold: () => { throw new Error('nope'); },
    build: () => { built += 1; return { ok: true, failures: [] }; },
  });
  assert.equal(built, 0);
});

test('a lap that could not write is not handed an earlier lap\'s profile to build', async () => {
  // The stale-cut mismatch the pipeline guards against everywhere else: it would
  // ship the previous lap's video reported as this one's.
  const dir = tempDir();
  const { tour } = fakeTour([
    { screens: ['Home', 'Agents'] },
    { screens: ['Home', 'Agents', 'Runs'] },
  ]);
  let lap = 0;
  const builtFor = [];
  await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 2 },
    learnedOpts: { dir },
    log: () => {},
    tour,
    scaffold: () => {
      lap += 1;
      if (lap === 2) throw new Error('read-only filesystem');
      return '/tmp/lap-one';
    },
    build: (d) => { builtFor.push(d); return { ok: true, failures: [] }; },
  });
  assert.deepEqual(builtFor, ['/tmp/lap-one'], 'lap 2 built something it did not write');
});

test('beats that failed on camera count against the lap that filmed them', async () => {
  const dir = tempDir();
  const plan = [{ screens: ['Home', 'Agents'] }];
  const clean = await agentCommand({
    flags: { url: 'http://x', name: 'a', laps: 1 },
    learnedOpts: { dir: tempDir() }, log: () => {}, tour: fakeTour(plan).tour,
    scaffold: () => '/tmp/p', build: () => ({ ok: true, failures: [] }),
  });
  const broken = await agentCommand({
    flags: { url: 'http://x', name: 'a', laps: 1 },
    learnedOpts: { dir }, log: () => {}, tour: fakeTour(plan).tour,
    scaffold: () => '/tmp/p', build: () => ({ ok: false, failures: ['30-do', '31-result'] }),
  });
  assert.equal(broken.laps[0].score, clean.laps[0].score + 2 * POINTS.captureFailure);
  assert.deepEqual(broken.laps[0].failures, ['30-do', '31-result']);
});

// ── the evidence, on its own ────────────────────────────────────────────────

test('evidence counts what is new, not what is present', () => {
  const before = stateOf({ screens: { Home: {} }, flows: {}, controls: {} });
  const after = stateOf({
    screens: { Home: {}, Agents: {} },
    flows: { 'Home→Agents': {} },
    controls: {},
  });
  const { evidence, changed } = lapEvidence(before, after, { screens: 2 });
  assert.equal(evidence.screens, 2);
  assert.equal(evidence.newScreens, 1);
  assert.equal(evidence.flows, 1);
  assert.deepEqual(changed.screens, ['Agents']);
});

test('the flow tail is scored as a payoff and not also as an ordinary press', () => {
  const before = stateOf({ controls: {} });
  const after = stateOf({
    controls: {
      'Launch Agent Swarm': { streak: { outcome: 'ok', count: 1 } },
      Save: { streak: { outcome: 'ok', count: 1 } },
      'Theme ▾': { streak: { outcome: 'inert', count: 1 } },
    },
  });
  const { evidence, changed } = lapEvidence(before, after, {});
  assert.deepEqual(changed.payoffs, ['Launch Agent Swarm']);
  assert.equal(evidence.payoffs, 1);
  assert.equal(evidence.presses, 1, 'the payoff must not be counted twice');
  assert.equal(evidence.inert, 1);
});

test('a control the store now refuses is a cost, however useful the knowledge', () => {
  const before = stateOf({ controls: {} });
  const after = stateOf({
    controls: { Debug: { streak: { outcome: 'unrecoverable', count: 2 } } },
  });
  const { evidence } = lapEvidence(before, after, {});
  assert.equal(evidence.refused, 1);
});

test('stateOf reads a store written by an earlier version without a section', () => {
  // The store follows the user, not the checkout, so every upgrade meets files
  // written before it.
  assert.deepEqual(stateOf({}), {
    screens: [], flows: [], refusals: [], working: [], inert: [],
  });
  assert.deepEqual(stateOf(undefined).screens, []);
});
