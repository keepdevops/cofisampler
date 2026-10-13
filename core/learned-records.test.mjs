// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The three record kinds cofisample keeps besides controls.
 *
 * Every one of these is EVIDENCE — what was seen, when, how often. No verdict
 * is stored, because a store whose wrong lesson you can find is a store you can
 * fix with one line. The verdicts are computed here too, and tested separately.
 *
 *   node --test core/learned-records.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  observeScreen, observeAnchor, observeRot, observeBeat, observeFlow, observeFlowWorth, observeSample, flowKey,
  rottenStrategies, ROT_BEFORE_DEMOTING,
} from './learned-records.mjs';
import { emptyLearned } from './learned-store.mjs';
import { observe } from './learned.mjs';

const store = () => emptyLearned('app');

/* ── never mutate ───────────────────────────────────────────────────────── */

test('every fold returns a new store and leaves the old one alone', () => {
  // The tour merges while it walks, so "what did we know BEFORE this run" has
  // to stay answerable for the report. Same rule as observe() in learned.mjs.
  const before = store();
  const folds = [
    () => observeScreen(before, { name: 'Home' }),
    () => observeAnchor(before, { label: 'Run', selector: '#run', strategy: 'id' }),
    () => observeRot(before, { label: 'Run', strategy: 'id' }),
    () => observeBeat(before, { id: 'b1', error: 'gone' }),
    () => observeFlow(before, { screens: ['Home', 'Reports'] }),
    () => observeSample(before, { kind: 'type', selector: '#ed', text: 'x' }),
  ];
  for (const fold of folds) {
    const after = fold();
    assert.notEqual(after, before);
    assert.deepEqual(before, store(), 'the original store was mutated');
  }
});

/* ── screens ────────────────────────────────────────────────────────────── */

test('a screen records what it is called and what it says', () => {
  const s = observeScreen(store(), {
    name: 'Datasets',
    signature: 'sig-1',
    headings: ['Corpus Sources', 'Uploads'],
    copy: ['Add a dataset to begin.'],
    via: { kind: 'tab', selector: '[role=tab]', text: 'Datasets' },
    at: '2026-08-13',
  });
  const rec = s.screens.Datasets;
  assert.equal(rec.signature, 'sig-1');
  assert.deepEqual(rec.headings, ['Corpus Sources', 'Uploads']);
  assert.equal(rec.via.text, 'Datasets');
  assert.equal(rec.seen, 1);
  assert.equal(rec.lastSeen, '2026-08-13');
});

test('seeing a screen again counts it without duplicating its words', () => {
  let s = observeScreen(store(), { name: 'Home', headings: ['Welcome'] });
  s = observeScreen(s, { name: 'Home', headings: ['Welcome', 'News'] });
  assert.equal(s.screens.Home.seen, 2);
  assert.deepEqual(s.screens.Home.headings, ['Welcome', 'News']);
});

test('a screen with no name is ignored rather than stored under ""', () => {
  assert.deepEqual(observeScreen(store(), { headings: ['x'] }).screens, {});
});

test('a later visit that saw nothing keeps what the first one found', () => {
  // A screen reached a second way can probe thinner — an empty headings list is
  // an absence of evidence, not evidence the headings are gone.
  let s = observeScreen(store(), { name: 'Home', headings: ['Welcome'], signature: 'sig' });
  s = observeScreen(s, { name: 'Home' });
  assert.deepEqual(s.screens.Home.headings, ['Welcome']);
  assert.equal(s.screens.Home.signature, 'sig');
});

/* ── anchors ────────────────────────────────────────────────────────────── */

test('an anchor records the selector chosen and the strategy that produced it', () => {
  const s = observeAnchor(store(), {
    label: 'Fix / Convert', selector: '#fix', strategy: 'id', at: '2026-08-13',
  });
  const rec = s.anchors['Fix / Convert'];
  assert.deepEqual(rec.chose, { selector: '#fix', strategy: 'id' });
  assert.deepEqual(rec.rotted, {});
  assert.equal(rec.lastSeen, '2026-08-13');
});

test('a rot is counted against the STRATEGY, not the selector', () => {
  // A selector that broke is gone; the strategy that produced it will produce
  // another one just like it. Gradio renumbering `radio-8` is not a fact about
  // radio-8 — it is a fact about anchoring to a generated name in that app.
  let s = observeAnchor(store(), { label: 'Model', selector: 'input[name=radio-8]', strategy: 'name' });
  s = observeRot(s, { label: 'Model', strategy: 'name' });
  s = observeRot(s, { label: 'Model', strategy: 'name' });
  assert.equal(s.anchors.Model.rotted.name, 2);
});

test('a rot on a label never anchored still records the strategy', () => {
  const s = observeRot(store(), { label: 'Model', strategy: 'path' });
  assert.equal(s.anchors.Model.rotted.path, 1);
  assert.equal(s.anchors.Model.chose, null);
});

test('a rot with no strategy is ignored — there is nothing to demote', () => {
  assert.deepEqual(observeRot(store(), { label: 'Model' }).anchors, {});
});

test('rottenStrategies totals rot across every label in the app', () => {
  let s = observeRot(store(), { label: 'A', strategy: 'path' });
  s = observeRot(s, { label: 'B', strategy: 'path' });
  s = observeRot(s, { label: 'B', strategy: 'name' });
  assert.deepEqual(rottenStrategies(s), { path: 2, name: 1 });
});

test('rottenStrategies is empty for a store that has never seen one rot', () => {
  assert.deepEqual(rottenStrategies(store()), {});
  assert.deepEqual(rottenStrategies(null), {});
});

test('one rot is not yet a pattern', () => {
  // Same reasoning as REFUSE_AFTER in learned.mjs: a selector can break once
  // because the app was mid-render. Demoting a whole strategy on one observation
  // would push `testid` below `path` on an app that had one bad run.
  assert.ok(ROT_BEFORE_DEMOTING >= 2);
});

/* ── beats ──────────────────────────────────────────────────────────────── */

test('a failed beat records how often and the last reason', () => {
  let s = observeBeat(store(), { id: '20-check', error: 'no match for #a' });
  s = observeBeat(s, { id: '20-check', error: 'no match for #b' });
  assert.equal(s.beats['20-check'].failures, 2);
  assert.equal(s.beats['20-check'].lastError, 'no match for #b');
});

test('a repair records what the beat was re-anchored to', () => {
  const s = observeBeat(store(), { id: '20-check', repairedTo: '[data-testid=go]' });
  assert.equal(s.beats['20-check'].repairedTo, '[data-testid=go]');
  assert.equal(s.beats['20-check'].failures, 0);
});

test('a beat with no id is ignored', () => {
  assert.deepEqual(observeBeat(store(), { error: 'x' }).beats, {});
});

/* ── the folds have to compose ──────────────────────────────────────────── */

test('observe() carries the other sections through untouched', () => {
  // The tour folds control observations and record observations into ONE store
  // and saves it once. observe() spreads the store, so a section it does not
  // know about survives — but that is the kind of thing that stops being true
  // silently, and the symptom would be a screen history erased by a press.
  let s = observeScreen(emptyLearned('app'), { name: 'Home', headings: ['Welcome'] });
  s = observeRot(s, { label: 'Run', strategy: 'path' });
  s = observe(s, { label: 'Run', outcome: 'inert' });

  assert.equal(s.controls.Run.attempts, 1);
  assert.deepEqual(s.screens.Home.headings, ['Welcome']);
  assert.equal(s.anchors.Run.rotted.path, 1);
});

/* ── flows ──────────────────────────────────────────────────────────────── */

test('a flow records the screen order and how often it was walked', () => {
  const s = observeFlow(store(), {
    screens: ['Home', 'Agents', 'Deploy'],
    at: '2026-08-13',
  });
  const key = flowKey(['Home', 'Agents', 'Deploy']);
  assert.equal(s.flows[key].seen, 1);
  assert.deepEqual(s.flows[key].screens, ['Home', 'Agents', 'Deploy']);
});

test('a lone screen is not a flow', () => {
  assert.deepEqual(observeFlow(store(), { screens: ['Home'] }).flows, {});
});

test('walking the same sequence again counts it', () => {
  let s = observeFlow(store(), { screens: ['Home', 'Reports'] });
  s = observeFlow(s, { screens: ['Home', 'Reports'] });
  assert.equal(s.flows[flowKey(['Home', 'Reports'])].seen, 2);
});

test('a route that paid off is marked without counting a second walk', () => {
  // `seen` means "times walked". If a payoff incremented it too, the agent would
  // teach itself that one walk was two, and `confidence` ranks by that number.
  const key = flowKey(['Home', 'Deploy']);
  let s = observeFlow(store(), { screens: ['Home', 'Deploy'] });
  s = observeFlowWorth(s, { screens: ['Home', 'Deploy'], at: '2026-08-14' });
  assert.equal(s.flows[key].payoffs, 1);
  assert.equal(s.flows[key].seen, 1);
  assert.deepEqual(s.flows[key].screens, ['Home', 'Deploy'], 'and the route is left intact');
});

test('a payoff cannot invent a route no walk produced', () => {
  // Ranking must never be able to prefer a sequence no tour ever walked.
  const s = observeFlowWorth(store(), { screens: ['Home', 'Imaginary'] });
  assert.deepEqual(s.flows, {});
});

test('what an editor held is kept as a sample, not as a verdict', () => {
  // The next tour types THIS, not a greeting and not a language core invented.
  // Evidence: the bytes. The planner decides whether to use them.
  const s = observeSample(store(), {
    kind: 'type',
    selector: 'div.cm-content',
    text: 'def main():\n    pass\n',
    at: '2026-08-18',
  });
  const rec = s.samples['type:div.cm-content'];
  assert.equal(rec.kind, 'type');
  assert.match(rec.text, /def main/);
  assert.equal(rec.seen, 1);
});

test('seeing the editor again refreshes the sample without duplicating it', () => {
  let s = observeSample(store(), { kind: 'type', selector: '#ed', text: 'aaa' });
  s = observeSample(s, { kind: 'type', selector: '#ed', text: 'bbb' });
  assert.equal(s.samples['type:#ed'].text, 'bbb');
  assert.equal(s.samples['type:#ed'].seen, 2);
});

test('an empty sample is not stored', () => {
  assert.deepEqual(observeSample(store(), { kind: 'type', selector: '#ed', text: '  ' }).samples, {});
});
