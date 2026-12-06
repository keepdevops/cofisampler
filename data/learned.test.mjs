// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What cofisample keeps from touring an application.
 *
 * The rules here decide whether a control is refused on every future run, so
 * they are exactly the kind that must be provable without an app: a wrong one
 * removes a capability from the video silently and permanently, and the only
 * symptom is a tour that is quietly shorter than it should be.
 *
 * Pure over plain objects — no filesystem, no bridge, no browser. The disk half
 * lives in learned-store.mjs.
 *
 *   node --test data/learned.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  observe, refusalsFrom, rankOf, derivePatterns, shapeOf, distinctApps, REFUSE_AFTER,
} from './learned.mjs';

/** Fold a sequence of outcomes for one label into a store. */
const after = (...outcomes) => outcomes.reduce(
  (store, outcome) => observe(store, { label: 'Debug', selector: 'imgui:1', outcome }),
  { app: 'aigui', controls: {} },
);

/* ── What is NOT learned ──────────────────────────────────────────────────── */

test('one bad press is not enough to refuse a control for ever', () => {
  // The whole reason the rule is two. A control pressed while the app was still
  // loading fails once and works every time after; refusing on the first
  // failure would remove it from every future video, and the only symptom is a
  // tour that is quietly shorter than it should be.
  const store = after('unrecoverable');
  assert.deepEqual(refusalsFrom(store), []);
});

test('a success between two failures clears the streak', () => {
  // Two failures, but not CONSECUTIVE. This is the transient case the whole
  // guard exists for, and the reason a plain counter is not enough.
  const store = after('unrecoverable', 'ok', 'unrecoverable');
  assert.deepEqual(refusalsFrom(store), []);
});

test('an inert control is never refused, however often it does nothing', () => {
  // "Run" can start a background job and change nothing on screen for a
  // second — the beat a hero video most wants. expectsChange() already carries
  // this reasoning for `verify: false`; refusing here would delete the product
  // from the video of the product.
  const store = after('inert', 'inert', 'inert', 'inert');
  assert.deepEqual(refusalsFrom(store), []);
});

test('a control cofisample has never had trouble with is not refused', () => {
  const store = after('ok', 'ok');
  assert.deepEqual(refusalsFrom(store), []);
});

/* ── What IS learned ──────────────────────────────────────────────────────── */

test('two consecutive unrecoverable presses refuse the control', () => {
  // Measured: pressing aigui's ImGui Debug window leaves a state neither Escape
  // nor a re-press recovers, and the walk stops there. Without this the
  // operator retypes --refuse "Debug" for ever.
  const store = after('unrecoverable', 'unrecoverable');
  assert.deepEqual(refusalsFrom(store), ['Debug']);
});

test('two consecutive blocked presses refuse the control', () => {
  // The native-modal case: "Load Model..." calls tinyfd_openFileDialog, the app
  // blocks inside it, the bridge goes quiet and raise() times out. A capture
  // that presses it hangs on a modal nobody clears.
  const store = after('blocked', 'blocked');
  assert.deepEqual(refusalsFrom(store), ['Debug']);
});

test('two failures of DIFFERENT kinds do not refuse', () => {
  // A streak is of one outcome. Mixed failures are a flaky app, not a trap, and
  // the report should say so rather than the store silently deciding.
  const store = after('unrecoverable', 'blocked');
  assert.deepEqual(refusalsFrom(store), []);
});

test('the refusal threshold is two, and the code says so out loud', () => {
  // Pinned because it is the number the safety argument rests on. Changing it
  // should require changing this test deliberately.
  assert.equal(REFUSE_AFTER, 2);
});

/* ── Evidence, not verdicts ───────────────────────────────────────────────── */

test('the store records what was seen, so a wrong lesson can be read and deleted', () => {
  const store = after('unrecoverable', 'unrecoverable');
  const rec = store.controls.Debug;
  assert.equal(rec.attempts, 2);
  assert.equal(rec.outcomes.unrecoverable, 2);
  assert.equal(rec.streak.outcome, 'unrecoverable');
  assert.equal(rec.streak.count, 2);
  assert.equal(rec.selector, 'imgui:1', 'kept for the report, not for matching');
});

test('observing does not mutate the store it was given', () => {
  // The tour merges observations while walking. A mutating merge makes "what
  // did we know before this run" unanswerable, which is what the report needs.
  const before = { app: 'aigui', controls: {} };
  const after1 = observe(before, { label: 'Debug', outcome: 'blocked' });
  assert.deepEqual(before.controls, {}, 'the original is untouched');
  assert.ok(after1.controls.Debug);
});

/* ── Ranking ──────────────────────────────────────────────────────────────── */

test('an inert control is explored last rather than not at all', () => {
  const store = after('inert', 'inert');
  assert.ok(rankOf(store, 'Debug') > 0, 'pushed back');
  assert.equal(rankOf(store, 'Never Seen'), 0, 'an unknown control keeps its place');
});

/* ── Cross-app patterns ───────────────────────────────────────────────────── */

test('a pattern seen in four apps still refuses nothing in a fifth', () => {
  // The asymmetry the design rests on. A wrong per-app lesson costs one app and
  // is one line to delete; a wrong cross-app pattern degrades every future tour
  // in the direction this codebase already over-corrects toward — refusing too
  // much. Patterns rank; only an app's OWN evidence refuses.
  const stores = ['a', 'b', 'c', 'd'].map((app) => ({
    app,
    controls: {
      'Open Project...': {
        attempts: 2, outcomes: { blocked: 2 }, streak: { outcome: 'blocked', count: 2 },
      },
    },
  }));
  const patterns = derivePatterns(stores);
  assert.ok(patterns.length > 0, 'the shape was noticed');

  const fresh = { app: 'e', controls: {} };
  assert.deepEqual(refusalsFrom(fresh, patterns), [],
    'a fifth app refuses nothing it has not seen itself');
  assert.ok(rankOf(fresh, 'Save As...', patterns) > 0,
    'but the same shape is explored later there');
});

test('a pattern needs more than one app behind it', () => {
  // One app's habits are not a pattern. aigui alone would teach that every
  // "..." blocks, which is true of aigui and not of every ImGui app.
  const patterns = derivePatterns([{
    app: 'aigui',
    controls: { 'Load Model...': { attempts: 2, outcomes: { blocked: 2 }, streak: { outcome: 'blocked', count: 2 } } },
  }]);
  assert.deepEqual(patterns, []);
});

/* ── The seam ─────────────────────────────────────────────────────────────── */

test('a learned refusal is a plain label, so it goes through mayOperate unchanged', async () => {
  // The load-bearing one. refusals.mjs owns the whole refusal list; three
  // copies once drifted and a --allow-click tour pressed "Deploy to
  // production". Learning must add DATA to the existing `refuse` channel, never
  // a second mechanism — so what comes out of here has to be exactly what
  // --refuse accepts.
  const { mayOperate } = await import('../compute/plan/refusals.mjs');
  const store = after('unrecoverable', 'unrecoverable');
  const refuse = refusalsFrom(store);
  assert.equal(mayOperate('Debug', refuse).ok, false);
  assert.equal(mayOperate('Something Else', refuse).ok, true);
});

test('a record trimmed by hand does not crash the next tour', () => {
  // The store is hand-editable on purpose — that is how a wrong lesson is fixed
  // in one line — so a human may well leave behind a partial record. Crashing
  // on it turns "I corrected the store" into "cofisample stopped working".
  const store = { app: 'a', controls: { Debug: { streak: { outcome: 'blocked', count: 1 } } } };
  const after = observe(store, { label: 'Debug', outcome: 'blocked' });
  assert.equal(after.controls.Debug.attempts, 1);
  assert.deepEqual(after.controls.Debug.outcomes, { blocked: 1 });
  assert.equal(after.controls.Debug.streak.count, 2);
});


/* ── one application is not two, however many times it was toured ───────── */

const ctl = (label, selector, outcome, count = 2) => [label, {
  selector, attempts: count, outcomes: { [outcome]: count }, streak: { outcome, count },
}];
const store = (app, pairs) => ({ app, controls: Object.fromEntries(pairs) });

const CALC = [ctl('Clear', 'ax:Clear', 'unrecoverable'), ctl('All Clear', 'ax:AllClear', 'inert'),
  ctl('Percent', 'ax:Percent', 'inert'), ctl('Add', 'ax:Add', 'inert')];

test('stores of the same app, toured under different names, are one application', () => {
  // Real case: ~/.cofisample/learned held calculator, calculator2 and calculator3,
  // all of them the same macOS Calculator with identical ax: selectors. Counting
  // files would call anything they share a cross-app pattern on one app's say-so.
  const groups = distinctApps([store('calculator', CALC), store('calculator2', CALC.slice(0, 3)),
    store('calculator3', CALC)]);
  assert.equal(groups.length, 1);
});

test('genuinely different applications stay apart', () => {
  const groups = distinctApps([
    store('calculator', CALC),
    store('coficube', [ctl('Fix ✦', 'button.auto-btn', 'inert'), ctl('Clear', '#root > button', 'inert'),
      ctl('View ↗', '#root > a', 'inert')]),
  ]);
  assert.equal(groups.length, 2);
});

test('a shared LABEL is not enough to merge two apps', () => {
  // "Clear" is in both. Only the label AND the selector together identify an app.
  const groups = distinctApps([
    store('a', [ctl('Clear', '#a1', 'inert'), ctl('Run', '#a2', 'inert'), ctl('Go', '#a3', 'inert')]),
    store('b', [ctl('Clear', '#b1', 'inert'), ctl('Run', '#b2', 'inert'), ctl('Go', '#b3', 'inert')]),
  ]);
  assert.equal(groups.length, 2);
});

test('two nearly empty stores are never merged on one coincidence', () => {
  const groups = distinctApps([
    store('a', [ctl('OK', '#ok', 'inert')]),
    store('b', [ctl('OK', '#ok', 'inert')]),
  ]);
  assert.equal(groups.length, 2);
});

test('one app toured three times derives no pattern', () => {
  // The whole point of PATTERN_MIN_APPS. Before distinctApps this returned a
  // pattern, on the evidence of one application.
  const trap = (n) => store(n, [ctl('Save As...', 'ax:SaveAs', 'unrecoverable'),
    ctl('Open...', 'ax:Open', 'unrecoverable'), ctl('Add', 'ax:Add', 'inert')]);
  assert.deepEqual(derivePatterns([trap('calc'), trap('calc2'), trap('calc3')]), []);
});

/* ── shapes worth knowing, none of them app-specific ────────────────────── */

test('shapeOf reads the decoration conventions, not the words', () => {
  assert.equal(shapeOf('Open Project...'), 'ellipsis');
  assert.equal(shapeOf('Save As…'), 'ellipsis');
  assert.equal(shapeOf('Fix ✦'), 'ai');
  assert.equal(shapeOf('View ↗'), 'external');
  assert.equal(shapeOf('File ▾'), 'menu');
  assert.equal(shapeOf('Simple [ON]'), 'state');
  assert.equal(shapeOf('Run'), null);
  assert.equal(shapeOf(''), null);
});

test('a shape must be the decoration, not a word that contains one', () => {
  // "Fixture" contains no marker; "AI assistant" is a name, not a ✦ button.
  assert.equal(shapeOf('AI assistant'), null);
  assert.equal(shapeOf('Fixture'), null);
});

/* ── inert is a pattern too, and a different one from a trap ────────────── */

test('a shape that is inert in two apps becomes an inert pattern', () => {
  // 58 of 71 real observations are `inert`, and none of them could ever become
  // a pattern: derivePatterns only looked at TRAPS.
  const a = store('a', [ctl('Fix ✦', '#a', 'inert'), ctl('Run', '#ar', 'ok')]);
  const b = store('b', [ctl('Auto ✦', '#b', 'inert'), ctl('Go', '#bg', 'ok')]);
  const [p] = derivePatterns([a, b]);
  assert.equal(p.shape, 'ai');
  assert.equal(p.outcome, 'inert');
  assert.equal(p.apps.length, 2);
});

test('a trap pattern and an inert pattern are kept apart', () => {
  const a = store('a', [ctl('Wipe...', '#a', 'unrecoverable'), ctl('Fix ✦', '#a2', 'inert')]);
  const b = store('b', [ctl('Purge…', '#b', 'unrecoverable'), ctl('Auto ✦', '#b2', 'inert')]);
  const kinds = Object.fromEntries(derivePatterns([a, b]).map((p) => [p.shape, p.outcome]));
  assert.deepEqual(kinds, { ellipsis: 'trap', ai: 'inert' });
});

test('a trap pattern demotes further than an inert one, and neither refuses', () => {
  const patterns = [{ shape: 'ellipsis', outcome: 'trap', apps: ['a', 'b'] },
    { shape: 'ai', outcome: 'inert', apps: ['a', 'b'] }];
  const empty = { app: 'new', controls: {} };
  assert.equal(rankOf(empty, 'Wipe...', patterns), 2);
  assert.equal(rankOf(empty, 'Fix ✦', patterns), 1);
  assert.equal(rankOf(empty, 'Run', patterns), 0);
  // The load-bearing one: a pattern may reorder exploration, never refuse.
  assert.deepEqual(refusalsFrom(empty, patterns), []);
});
