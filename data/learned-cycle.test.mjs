// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The load → refuse → tour → save cycle, once, for every driver.
 *
 * It used to live twice — compute/driver/ax-surface.mjs and imgui-surface.mjs held
 * byte-identical copies apart from one parameter name — and the browser path,
 * which is most of the product, had no copy at all. So every web tour started
 * blind and forgot everything.
 *
 *   node --test data/learned-cycle.test.mjs
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { recall, remember, forget, lessonsInto, rotsFrom } from './learned-cycle.mjs';
import { recordsFrom } from './knowledge/records.mjs';
import { index } from './knowledge/retrieve.mjs';
import { flowRankBoost } from './knowledge/flows.mjs';

let dir;
before(() => { dir = mkdtempSync(join(tmpdir(), 'cofisample-cycle-')); });
after(() => rmSync(dir, { recursive: true, force: true }));

const lines = () => { const out = []; return { out, log: (m) => out.push(m) }; };

/* ── recall ─────────────────────────────────────────────────────────────── */

test('an app never toured recalls nothing and refuses nothing', () => {
  const r = recall('brand-new', { dir });
  assert.deepEqual(r.refuse, []);
  assert.deepEqual(r.store.controls, {});
});

test('a control that trapped twice comes back as a refusal', () => {
  writeFileSync(join(dir, 'trapped.json'), JSON.stringify({
    app: 'trapped',
    controls: { Debug: { attempts: 2, streak: { outcome: 'unrecoverable', count: 2 } } },
  }));
  const { log, out } = lines();
  const r = recall('trapped', { dir }, log);
  assert.deepEqual(r.refuse, ['Debug']);
  // Never a surprise: the run that acts on a lesson says which lesson it is.
  assert.match(out.join('\n'), /Debug/);
});

test('a control that trapped once is not yet refused', () => {
  writeFileSync(join(dir, 'once.json'), JSON.stringify({
    app: 'once',
    controls: { Flaky: { attempts: 1, streak: { outcome: 'blocked', count: 1 } } },
  }));
  assert.deepEqual(recall('once', { dir }).refuse, []);
});

/* ── remember ───────────────────────────────────────────────────────────── */

test('a walk that learned nothing writes nothing', () => {
  const r = recall('quiet', { dir });
  remember(r.store, { opts: { dir } });
  assert.throws(() => readFileSync(join(dir, 'quiet.json')));
});

test('two consecutive traps are saved and announced as a new refusal', () => {
  const { log, out } = lines();
  let r = recall('learner', { dir });
  remember(r.store, {
    lessons: [{ label: 'Wipe', selector: 'ax:Wipe', outcome: 'unrecoverable' }],
    opts: { dir }, log, at: '2026-08-13',
  });
  r = recall('learner', { dir });
  assert.deepEqual(r.refuse, [], 'one observation is not enough');

  remember(r.store, {
    lessons: [{ label: 'Wipe', selector: 'ax:Wipe', outcome: 'unrecoverable' }],
    opts: { dir }, log, at: '2026-08-13',
  });
  assert.deepEqual(recall('learner', { dir }).refuse, ['Wipe']);
  assert.match(out.join('\n'), /learned.*Wipe/s);
});

test('a refusal already known is not announced again', () => {
  const { log, out } = lines();
  const r = recall('trapped', { dir }, () => {});
  remember(r.store, {
    lessons: [{ label: 'Debug', selector: 'x', outcome: 'unrecoverable' }],
    alreadyKnown: r.refuse, opts: { dir }, log,
  });
  assert.ok(!out.some((l) => /learned:/.test(l)), out.join('\n'));
});

test('screens are recorded alongside the controls, in one save', () => {
  const r = recall('withscreens', { dir });
  remember(r.store, {
    lessons: [{ label: 'Go', selector: '#go', outcome: 'ok' }],
    screens: [
      { name: 'Home', probe: {}, digest: { headings: ['Welcome'] }, kind: 'tab', selector: '#t', text: 'Home' },
    ],
    opts: { dir }, at: '2026-08-13',
  });
  const back = recall('withscreens', { dir }).store;
  assert.equal(back.controls.Go.attempts, 1);
  assert.equal(back.screens.Home.seen, 1);
  assert.deepEqual(back.screens.Home.headings, ['Welcome']);
  assert.equal(back.screens.Home.via.text, 'Home');
});

test('screens alone are worth saving, with no lessons at all', () => {
  // The browser path can reach five screens and press nothing the walk could
  // judge. Those screen names are still the only record of what this app has.
  const r = recall('screensonly', { dir });
  remember(r.store, { screens: [{ name: 'Reports', digest: {} }], opts: { dir } });
  assert.equal(recall('screensonly', { dir }).store.screens.Reports.seen, 1);
});

test('a multi-screen walk records its sequence as a flow', () => {
  const r = recall('flowy', { dir });
  remember(r.store, {
    screens: [
      { name: 'Home', digest: {} },
      { name: 'Agents', digest: {} },
      { name: 'Deploy', digest: {} },
    ],
    opts: { dir }, at: '2026-08-13',
  });
  const back = recall('flowy', { dir }).store;
  const key = 'Home→Agents→Deploy';
  assert.equal(back.flows[key].seen, 1);
  assert.deepEqual(back.flows[key].screens, ['Home', 'Agents', 'Deploy']);
});

test('a one-screen walk records no flow', () => {
  const r = recall('solo', { dir });
  remember(r.store, { screens: [{ name: 'Home', digest: {} }], opts: { dir } });
  assert.deepEqual(recall('solo', { dir }).store.flows, {});
});

test('a --path route is kept as its own flow, marked declared', () => {
  const r = recall('routed', { dir });
  remember(r.store, {
    screens: [
      { name: 'Home', digest: {} },
      { name: 'Orchestrator', kind: 'route', digest: {} },
      { name: 'Launch', kind: 'route', digest: {} },
      // Found by discovery AFTER the route ran, so it is not part of what the
      // operator named and must not be folded into the declared sequence.
      { name: 'Billing', kind: 'goto', digest: {} },
    ],
    opts: { dir }, at: '2026-08-14',
  });
  const flows = recall('routed', { dir }).store.flows;

  assert.equal(flows['Home→Orchestrator→Launch'].declared, true);
  assert.deepEqual(flows['Home→Orchestrator→Launch'].screens, ['Home', 'Orchestrator', 'Launch']);
  assert.equal(flows['Home→Orchestrator→Launch→Billing'].declared, false,
    'the whole walk is still recorded, but nobody declared it');
});

test('a --path-only walk counts once, not twice', () => {
  // The route and the whole tour are the same sequence here, so folding both
  // would record one walk as two and inflate the ranking off a single run.
  const r = recall('only', { dir });
  remember(r.store, {
    screens: [
      { name: 'Home', digest: {} },
      { name: 'Launch', kind: 'route', digest: {} },
    ],
    opts: { dir }, at: '2026-08-14',
  });
  const flows = recall('only', { dir }).store.flows;
  assert.equal(Object.keys(flows).length, 1);
  assert.equal(flows['Home→Launch'].seen, 1);
  assert.equal(flows['Home→Launch'].declared, true);
});

test('a walk with no route declares nothing', () => {
  const r = recall('undeclared', { dir });
  remember(r.store, {
    screens: [{ name: 'Home', digest: {} }, { name: 'Agents', digest: {} }],
    opts: { dir }, at: '2026-08-14',
  });
  assert.equal(recall('undeclared', { dir }).store.flows['Home→Agents'].declared, false);
});

test('a route stays declared once discovery walks it again', () => {
  // Corroboration is not grounds to forget that a person named this route.
  const r = recall('sticky', { dir });
  const after = remember(r.store, {
    screens: [{ name: 'Home', digest: {} }, { name: 'Launch', kind: 'route', digest: {} }],
    opts: { dir }, at: '2026-08-14',
  });
  remember(after, {
    screens: [{ name: 'Home', digest: {} }, { name: 'Launch', digest: {} }],
    opts: { dir }, at: '2026-08-15',
  });
  const flow = recall('sticky', { dir }).store.flows['Home→Launch'];
  assert.equal(flow.declared, true);
  assert.equal(flow.seen, 2);
});

// The whole point of Phase 2.3, end to end: one tour is told the route, and the
// NEXT tour prefers it without being told again. Every seam between the two is
// somewhere `declared` could be silently dropped — the fold, the projection to
// records, the index — so this walks all of them rather than trusting each.
test('a route named once steers the tour that follows it', () => {
  const r = recall('replay', { dir });
  remember(r.store, {
    screens: [
      { name: 'Home', digest: {} },
      { name: 'Orchestrator', kind: 'route', digest: {} },
      { name: 'Launch', kind: 'route', digest: {} },
    ],
    opts: { dir }, at: '2026-08-14',
  });

  // A fresh recall, as the next run does it — nothing carried over in memory.
  const knowledge = index(recordsFrom(recall('replay', { dir }).store));
  assert.ok(flowRankBoost(knowledge, ['Home'], 'Orchestrator') > 0,
    'the next tour is pulled toward the route it was taught');
  assert.ok(flowRankBoost(knowledge, ['Home', 'Orchestrator'], 'Launch') > 0,
    'and onward through the rest of it');
  assert.equal(flowRankBoost(knowledge, ['Home'], 'Launch'), 0,
    'but only in the order the operator gave, not as a bag of labels');
});

test('a store that cannot be written warns and does not throw', () => {
  // A tour that produced a video must not fail because a cache could not be
  // written — but silence is how cofisample would appear to stop learning with
  // nobody able to say when it started.
  const { log, out } = lines();
  const r = recall('unwritable', { dir });
  remember(r.store, {
    lessons: [{ label: 'A', selector: 'a', outcome: 'ok' }],
    // A root-level nonexistent path, not /proc: macOS has no /proc at all, but
    // on Linux it is a live kernel filesystem — mkdirSync(recursive) against a
    // fabricated path under it hangs the process rather than failing fast.
    // compute/present/present-report.test.mjs's identical "unwritable" test uses the same
    // /nope/... shape for the same reason.
    opts: { dir: '/nope/nowhere/nonexistent' }, log,
  });
  assert.match(out.join('\n'), /⚠.*could not write/);
});

/* ── lessonsInto ────────────────────────────────────────────────────────── */

test('the last word about a control wins', () => {
  // aigui's Debug both revealed a screen and then could not be recovered from.
  // A control that cost the walk its place is a trap whatever it showed on the
  // way in — same rule as learn() in compute/driver/native-explore.mjs.
  const lessons = [];
  lessonsInto(lessons, { label: 'Debug', selector: '#d', outcome: 'ok' });
  lessonsInto(lessons, { label: 'Debug', selector: '#d', outcome: 'unrecoverable' });
  assert.equal(lessons.length, 1);
  assert.equal(lessons[0].outcome, 'unrecoverable');
});

test('two controls are kept apart by selector, not by label', () => {
  const lessons = [];
  lessonsInto(lessons, { label: 'Run', selector: '#a', outcome: 'ok' });
  lessonsInto(lessons, { label: 'Run', selector: '#b', outcome: 'inert' });
  assert.equal(lessons.length, 2);
});

test('a control with no label is not recorded — it cannot be refused', () => {
  const lessons = [];
  lessonsInto(lessons, { selector: '#a', outcome: 'inert' });
  assert.deepEqual(lessons, []);
});

/* ── anchors and rot ────────────────────────────────────────────────────── */

const screenWithProbe = {
  name: 'Home',
  digest: {},
  probe: {
    buttons: [
      { text: 'Run', selector: '[data-testid=run]', selectorHow: 'testid' },
      { text: 'Unnamed', selector: null },
      { text: '   ', selector: '#blank' },
    ],
  },
};

test('a screen records what each control was anchored to, and how', () => {
  const r = recall('anchored', { dir });
  remember(r.store, { screens: [screenWithProbe], opts: { dir }, at: '2026-08-13' });
  const back = recall('anchored', { dir }).store;
  assert.deepEqual(back.anchors.Run.chose, { selector: '[data-testid=run]', strategy: 'testid' });
  // An element nothing could name, and one with no label, are both unusable as
  // anchors — refusalsFrom and mayOperate both key on the label.
  assert.deepEqual(Object.keys(back.anchors), ['Run']);
});

test('what an editor held is remembered so the next tour can type it', () => {
  const r = recall('coded', { dir });
  remember(r.store, {
    screens: [{
      name: 'Home',
      digest: {},
      probe: {
        inputs: [{ selector: 'div.cm-content', text: 'def main():\n    pass\n' }],
      },
    }],
    opts: { dir },
  });
  const rec = recall('coded', { dir }).store.samples['type:div.cm-content'];
  assert.match(rec.text, /def main/);
});

test('a failure on the recorded selector is rot against its strategy', () => {
  const store = { anchors: { Run: { chose: { selector: '#run', strategy: 'id' } } } };
  const beats = [{ id: 'b1', label: 'Run', selector: '#run' }];
  assert.deepEqual(rotsFrom(store, beats, [{ id: 'b1' }]),
    [{ label: 'Run', selector: '#run', strategy: 'id' }]);
});

test('a failure on some OTHER selector is not blamed on the anchor', () => {
  // The beat was re-anchored by hand, or by an earlier repair. Whatever broke,
  // it is not the strategy the store recorded.
  const store = { anchors: { Run: { chose: { selector: '#run', strategy: 'id' } } } };
  assert.deepEqual(rotsFrom(store, [{ id: 'b1', label: 'Run', selector: '#other' }], [{ id: 'b1' }]), []);
});

test('a failure cofisample has no anchor for teaches nothing', () => {
  assert.deepEqual(rotsFrom({}, [{ id: 'b1', label: 'Run', selector: '#run' }], [{ id: 'b1' }]), []);
});

test('a failure naming no beat is ignored', () => {
  const store = { anchors: { Run: { chose: { selector: '#run', strategy: 'id' } } } };
  assert.deepEqual(rotsFrom(store, [], [{ id: 'gone' }]), []);
});

/* ── forget ─────────────────────────────────────────────────────────────── */

test('forgetting wipes the store so the next recall starts empty', () => {
  let r = recall('amnesia', { dir });
  remember(r.store, {
    lessons: [{ label: 'Debug', selector: 'x', outcome: 'unrecoverable' }],
    screens: [{ name: 'Home', digest: {} }],
    opts: { dir },
  });
  r = recall('amnesia', { dir });
  remember(r.store, {
    lessons: [{ label: 'Debug', selector: 'x', outcome: 'unrecoverable' }],
    opts: { dir },
  });
  assert.deepEqual(recall('amnesia', { dir }).refuse, ['Debug']);

  const { log, out } = lines();
  const result = forget('amnesia', { dir }, log);
  assert.equal(result.wiped, true);
  assert.match(out.join('\n'), /forgot.*amnesia/i);
  assert.deepEqual(recall('amnesia', { dir }).refuse, []);
  assert.deepEqual(recall('amnesia', { dir }).store.screens, {});
});

test('forgetting an app never toured says so rather than pretending to wipe', () => {
  const { log, out } = lines();
  const result = forget('ghost', { dir }, log);
  assert.equal(result.wiped, false);
  assert.match(out.join('\n'), /nothing learned/i);
});
