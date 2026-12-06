// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The autonomous loop: does lap N+1 really start from what lap N learned, and
 * does it stop when it has stopped learning?
 *
 * The tour is injected, so none of this needs a browser, an app or ffmpeg — the
 * fake tour writes to a real store in a temp directory the same way `walkApp`
 * does, because "lap 2 saw lap 1's screens" is a fact about the store and would
 * mean nothing asserted against a stub that never wrote one.
 *
 *   node --test ui/cli/agent-command.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  agentCommand, lapEvidence, lapsFrom, stateOf, MAX_LAPS, MAX_DEFERRALS, DEFAULT_LAPS,
} from './agent-command.mjs';
import { recall, remember } from '../../data/learned-cycle.mjs';
import { POINTS } from '../../compute/agent/agent-score.mjs';

const tempDir = () => mkdtempSync(join(tmpdir(), 'cofisample-agent-'));

/** A screen as both explorers report one — the shape planTour reads. */
const screen = (name, probe = {}) => ({
  name, signature: `sig-${name}`, digest: { title: name, headings: [name] }, probe,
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
    const screens = step.screens.map((n) => screen(n, step.probe || {}));
    remember(known.store, {
      screens,
      lessons: step.lessons || [],
      opts: learnedOpts,
    });
    return {
      name: flags.name,
      title: flags.name,
      screens,
      beats: step.beats || [{ id: '01-open' }],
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

// ── changing its own approach ───────────────────────────────────────────────

/** A tour that records the flags each lap was actually given. */
function flagWatchingTour(plan) {
  const { tour, seen } = fakeTour(plan);
  const flags = [];
  return {
    seen,
    flags,
    tour: async (args) => {
      flags.push({ ...args.flags });
      return tour(args);
    },
  };
}

test('a lap that learned nothing changes the approach for the next one', async () => {
  // The whole point: without this, lap 2 ran byte-identical flags to lap 1, so a
  // lap that found nothing new could only find nothing new again.
  const dir = tempDir();
  const w = flagWatchingTour([
    { screens: ['Home', 'Agents'] },
    { screens: ['Home', 'Agents'] },
    { screens: ['Home', 'Agents'] },
  ]);
  await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 3 },
    learnedOpts: { dir }, log: () => {}, tour: w.tour,
  });

  // Lap 1 found two screens and a flow, so it is working and is left alone.
  // Lap 2 re-walks the same ground and learns nothing — that is the lap that
  // earns a change, and lap 3 is the one that runs differently.
  assert.equal(w.flags[0].deep, undefined, 'lap 1 runs as asked');
  assert.equal(w.flags[1].deep, undefined, 'a lap that found screens is not second-guessed');
  assert.equal(w.flags[2].deep, true, 'after a lap learned nothing, follow the app forward');
});

test('a flag the operator typed survives every lap', async () => {
  // --no-press is an instruction about someone's live application. An agent that
  // "learned" its way past it would do the one thing the flag forbade.
  const dir = tempDir();
  const w = flagWatchingTour([
    { screens: ['Home', 'Agents'] },
    { screens: ['Home', 'Agents'] },
    { screens: ['Home', 'Agents'] },
  ]);
  await agentCommand({
    flags: {
      url: 'http://x', name: 'app', laps: 3, 'no-press': true, deep: false, 'max-screens': 4,
    },
    learnedOpts: { dir }, log: () => {}, tour: w.tour,
  });
  for (const f of w.flags) {
    assert.equal(f['no-press'], true);
    assert.equal(f.deep, false, 'a flag they set is theirs, even when it is off');
    assert.equal(f['max-screens'], 4);
  }
});

test('a different approach that also finds nothing stops the loop', async () => {
  // One second chance, not an open-ended search: a two-screen app would
  // otherwise spend every remaining lap re-walking itself under new flags, and
  // each lap is real traffic against someone's application.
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
  assert.ok(out.laps.length <= MAX_DEFERRALS + 3,
    `stopped after ${out.laps.length} laps rather than spending all ${MAX_LAPS}`);
});

test('a lap that is getting somewhere is left alone', async () => {
  const dir = tempDir();
  const w = flagWatchingTour([
    { screens: ['A', 'B'] },
    { screens: ['A', 'B', 'C', 'D'] },
    { screens: ['A', 'B', 'C', 'D', 'E'] },
  ]);
  await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 3 },
    learnedOpts: { dir }, log: () => {}, tour: w.tour,
  });
  for (const f of w.flags) assert.equal(f.deep, undefined);
});

// ── reinforcing the route that paid off ─────────────────────────────────────

test('a lap that reached the payoff marks the route as worth walking', async () => {
  // Without this every route the agent tries looks equally good in the store, so
  // a lap that wandered through Settings and filmed nothing reinforces its own
  // order exactly as much as the lap that reached "Launch".
  const dir = tempDir();
  const { tour } = fakeTour([
    { screens: ['Home', 'Deploy'], lessons: [{ label: 'Launch', outcome: 'ok' }] },
  ]);
  await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 1 },
    learnedOpts: { dir }, log: () => {}, tour,
  });
  const flow = recall('app', { dir }).store.flows['Home→Deploy'];
  assert.equal(flow.payoffs, 1);
  assert.equal(flow.seen, 1, 'and the walk is still counted once, not twice');
});

test('a lap that filmed no payoff reinforces nothing', async () => {
  const dir = tempDir();
  const { tour } = fakeTour([
    { screens: ['Home', 'Settings'], lessons: [{ label: 'Preferences', outcome: 'ok' }] },
  ]);
  await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 1 },
    learnedOpts: { dir }, log: () => {}, tour,
  });
  const flow = recall('app', { dir }).store.flows['Home→Settings'];
  assert.ok(!flow.payoffs, 'pressing something that merely worked is not a payoff');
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

test("a take's effects count toward path evidence", async () => {
  const dir = tempDir();
  const out = await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 1, build: true },
    learnedOpts: { dir },
    log: () => {},
    tour: fakeTour([{ screens: ['Home'] }]).tour,
    scaffold: () => '/tmp/p',
    build: () => ({ ok: true, failures: [], effects: [{ kind: 'wired' }, null, { kind: 'x' }] }),
  });
  assert.equal(out.laps[0].evidence.effects, 2);
  const rec = Object.values(recall('app', { dir }).store.attempts)
    .find((r) => r.seen > 0);
  assert.equal(rec.path.effects, 2);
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

test('a run where no lap could write says so once, at the end', async () => {
  // The per-lap warning is easy to lose in a hundred lines of walk output, and
  // everything after it reads like success. A `build` that follows would film the
  // old beats.json and report it as this run's video.
  const dir = tempDir();
  const { tour } = fakeTour([
    { screens: ['A', 'B'] },
    { screens: ['A', 'B', 'C'] },
  ]);
  const lines = [];
  const out = await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 2 },
    learnedOpts: { dir },
    log: (m) => lines.push(m),
    scaffold: () => { throw new Error('already exist(s). Pass --force to overwrite'); },
    tour,
  });
  const said = lines.filter((l) => /nothing was written/.test(l));
  assert.equal(said.length, 1, `said ${said.length} times, wanted exactly one`);
  assert.match(lines.join('\n'), /--force/);
  assert.match(lines.join('\n'), /--dir/);
  // The scores still print: the lessons landed in the store either way.
  assert.equal(out.laps.length, 2);
});

test('a run that wrote something does not warn about writing', async () => {
  const dir = tempDir();
  const { tour } = fakeTour([{ screens: ['A', 'B'] }]);
  const lines = [];
  await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 1 },
    learnedOpts: { dir },
    log: (m) => lines.push(m),
    scaffold: () => '/tmp/wrote',
    tour,
  });
  assert.equal(/nothing was written/.test(lines.join('\n')), false);
});

test('a run with no scaffold at all is not warned about a profile', async () => {
  // --build absent and nothing to write is a normal, useful run: the walk still
  // filled the store. A warning here would fire on every scaffold-less lap.
  const dir = tempDir();
  const { tour } = fakeTour([{ screens: ['A', 'B'] }]);
  const lines = [];
  await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 1 },
    learnedOpts: { dir },
    log: (m) => lines.push(m),
    tour,
  });
  assert.equal(/nothing was written/.test(lines.join('\n')), false);
});

const GRAPH_PORTS = {
  ports: [
    { selector: '#o1', side: 'source', node: 'Loader', disabled: false },
    { selector: '#i1', side: 'target', node: 'Transform', disabled: false },
    { selector: '#o2', side: 'source', node: 'Coder', disabled: false },
    { selector: '#i2', side: 'target', node: 'Reviewer', disabled: false },
  ],
};

test('a planned wire is not reported as covering old ground', async () => {
  const dir = tempDir();
  const lines = [];
  const wire = [{ action: 'connect', fromLabel: 'Loader', toLabel: 'Transform' }];
  await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 2 },
    learnedOpts: { dir },
    log: (m) => lines.push(m),
    tour: fakeTour([
      { screens: ['Home'], probe: GRAPH_PORTS, beats: wire },
      { screens: ['Home'], probe: GRAPH_PORTS, beats: wire },
    ]).tour,
  });
  const text = lines.join('\n');
  assert.match(text, /path Loader→Transform/);
  assert.equal(/nothing new/.test(text), false);
});

test('each lap films one graph; later laps pick an unseen candidate', async () => {
  const dir = tempDir();
  const w = flagWatchingTour([
    { screens: ['Home', 'Agents'], probe: GRAPH_PORTS },
    { screens: ['Home', 'Agents'], probe: GRAPH_PORTS },
    { screens: ['Home', 'Agents'], probe: GRAPH_PORTS },
  ]);
  const out = await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 3 },
    learnedOpts: { dir }, log: () => {}, tour: w.tour,
  });
  assert.equal(out.laps[0].graphKey, '∅');
  assert.ok(w.flags[1].graph.wires.length, 'lap 2 should film a named wire');
  assert.notEqual(
    JSON.stringify(w.flags[1].graph.wires),
    JSON.stringify(w.flags[2].graph.wires),
    'one candidate per lap',
  );
  const keys = Object.keys(recall('app', { dir }).store.attempts);
  assert.ok(keys.length >= 2, 'beam remembered');
});

test('--prefer-attempt with an unknown id is refused, listing none', async () => {
  const dir = tempDir();
  await assert.rejects(() => agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 1, 'prefer-attempt': 'nope' },
    learnedOpts: { dir }, log: () => {}, tour: fakeTour([{ screens: ['Home'] }]).tour,
  }), /prefer-attempt: nope.*\(none\)/);
});

test('--prefer locks this lap\'s attempt', async () => {
  const dir = tempDir();
  await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 1, prefer: true },
    learnedOpts: { dir }, log: () => {}, tour: fakeTour([{ screens: ['Home', 'Agents'] }]).tour,
  });
  const recs = Object.values(recall('app', { dir }).store.attempts);
  assert.equal(recs.filter((r) => r.locked).length, 1);
  assert.equal(recs[0].graphKey, '∅');
});

test('--prefer refuses if this lap failed on camera', async () => {
  const dir = tempDir();
  await assert.rejects(() => agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 1, prefer: true },
    learnedOpts: { dir }, log: () => {},
    tour: fakeTour([{ screens: ['Home'] }]).tour,
    scaffold: () => '/tmp/p',
    build: () => ({ ok: false, failures: ['30-do'] }),
  }), /prefer.*camera/);
});

test('agent without --llm-path never resolves an LLM', async () => {
  const dir = tempDir();
  let n = 0;
  const engines = [{
    name: 'spy',
    available: () => { n += 1; return true; },
    complete: async () => { n += 1; return { ranks: [] }; },
  }];
  await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 1 },
    learnedOpts: { dir }, log: () => {},
    tour: fakeTour([{ screens: ['Home', 'Agents'], probe: GRAPH_PORTS }]).tour,
    engines,
  });
  assert.equal(n, 0);
});

test('--llm-path remembers the model order after dropping invented keys', async () => {
  const dir = tempDir();
  const later = 'Loader→Reviewer';
  const engines = [{
    name: 'ranker',
    available: () => true,
    complete: async () => ({ ranks: ['ghost', later], why: 'film the review wire' }),
  }];
  await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 1, 'llm-path': true, llm: { name: 'ranker', complete: engines[0].complete } },
    learnedOpts: { dir }, log: () => {},
    tour: fakeTour([{ screens: ['Home', 'Agents'], probe: GRAPH_PORTS }]).tour,
    engines,
  });
  const keys = Object.keys(recall('app', { dir }).store.attempts);
  const live = keys.filter((k) => k !== '∅');
  assert.equal(live[0], later);
  assert.equal(live.includes('ghost'), false);
});

test('unseen graphs keep the loop walking past a discovery plateau', async () => {
  const dir = tempDir();
  const { tour } = fakeTour([
    { screens: ['Home', 'Agents'], probe: GRAPH_PORTS },
    { screens: ['Home', 'Agents'], probe: GRAPH_PORTS },
    { screens: ['Home', 'Agents'], probe: GRAPH_PORTS },
  ]);
  const out = await agentCommand({
    flags: { url: 'http://x', name: 'app', laps: 3 },
    learnedOpts: { dir }, log: () => {}, tour,
  });
  assert.equal(out.stopped, 'laps');
  assert.equal(out.laps.length, 3);
});
