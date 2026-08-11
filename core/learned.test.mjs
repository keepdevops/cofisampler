/**
 * What herocap keeps from touring an application.
 *
 * The rules here decide whether a control is refused on every future run, so
 * they are exactly the kind that must be provable without an app: a wrong one
 * removes a capability from the video silently and permanently, and the only
 * symptom is a tour that is quietly shorter than it should be.
 *
 * Pure over plain objects — no filesystem, no bridge, no browser. The disk half
 * lives in learned-store.mjs.
 *
 *   node --test core/learned.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  observe, refusalsFrom, rankOf, derivePatterns, REFUSE_AFTER,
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

test('a control herocap has never had trouble with is not refused', () => {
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
  const { mayOperate } = await import('./refusals.mjs');
  const store = after('unrecoverable', 'unrecoverable');
  const refuse = refusalsFrom(store);
  assert.equal(mayOperate('Debug', refuse).ok, false);
  assert.equal(mayOperate('Something Else', refuse).ok, true);
});
