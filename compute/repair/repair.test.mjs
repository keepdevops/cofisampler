// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * A repair proposes fixes for beats that failed. Everything here is about what
 * it may NOT do: the whole reason the loop is safe to point at a profile is
 * that a bad proposal can waste a lap and cannot break a capture in a new way.
 *
 * Mirror of compute/script/apply.mjs, which is why a writer can only write words.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyRepair, offeredSelectors, offeredControls, REPAIRABLE } from './repair.mjs';

const beats = () => [
  { id: '01-open', action: 'hold', hold: 3, caption: 'Distillation Launcher', weight: 90 },
  { id: '10-tab', action: 'tabTo', hold: 3, caption: 'Data Prep', selector: 'button:nth-child(2)', weight: 60 },
  { id: '10-check', action: 'check', hold: 2, caption: 'Deep filter output', selector: 'input[name="cb-3"]', needs: '10-tab', weight: 50 },
  { id: '20-run', action: 'click', hold: 3, caption: 'Run the pipeline', selector: '#run', weight: 80 },
  { id: '99-outro', action: 'hold', hold: 3, caption: 'Thanks', weight: 90 },
];

// What a fresh probe reported for each failing beat's screen.
const seen = {
  '10-check': ['label[data-testid="deep-filter"] input', 'div:nth-child(4) > input:nth-child(1)'],
  '10-tab': ['[data-testid="data-prep-tab"]'],
};

/* ── Refusals ─────────────────────────────────────────────────────────────── */

test('a selector the probe never reported is refused, however plausible', () => {
  // The single rule that makes the loop safe. A model asked to fix a broken
  // selector will happily produce one that looks exactly right for the app and
  // matches nothing — and the next lap fails identically, so it never
  // converges. Nothing invents a selector.
  const out = applyRepair(beats(), {
    edits: [{ id: '10-check', selector: 'input[data-testid="deep-filter-checkbox"]' }],
  }, seen);
  assert.equal(out.beats.find((b) => b.id === '10-check').selector, 'input[name="cb-3"]',
    'the beat must be left exactly as it was');
  assert.match(out.notes.join('\n'), /never saw|did not see|not among/i);
  assert.equal(out.changed, 0);
});

test('a beat with nothing observed for it cannot be re-anchored at all', () => {
  // No candidates means no evidence, not free rein.
  const out = applyRepair(beats(), {
    edits: [{ id: '20-run', selector: '#run-button' }],
  }, seen);
  assert.equal(out.beats.find((b) => b.id === '20-run').selector, '#run');
  assert.equal(out.changed, 0);
});

test('a repair may not change what a beat DOES', () => {
  // Swapping `click` for `hover` makes a failing beat pass by no longer doing
  // the thing the video exists to show. That is not a repair, it is a quiet
  // rewrite of the demonstration.
  const out = applyRepair(beats(), {
    edits: [{ id: '20-run', action: 'hover', hold: 99, caption: 'Something else' }],
  }, seen);
  const b = out.beats.find((x) => x.id === '20-run');
  assert.equal(b.action, 'click');
  assert.equal(b.hold, 3);
  assert.equal(b.caption, 'Run the pipeline');
  assert.match(out.notes.join('\n'), /action/);
});

test('a repair may not widen what cofisample is allowed to press', () => {
  // Making a beat pass by loosening a refusal is the one move that turns a
  // failed capture into a real-world consequence. Refusals are not the repair
  // loop's to negotiate with.
  for (const key of ['refuse', 'allow', 'allowClick', 'allow-click']) {
    const out = applyRepair(beats(), { edits: [{ id: '20-run', [key]: [] }] }, seen);
    assert.equal(out.changed, 0, key);
    assert.match(out.notes.join('\n'), new RegExp(key.replace(/[-]/g, '.')),
      `${key} must be named in the refusal note`);
  }
});

test('a drop with no reason is refused', () => {
  // Dropping is the cheapest way to reach "0 failed", and an agent scored on
  // that will delete its way to an empty video that reports success. Making
  // the reason mandatory is what keeps the report honest.
  const out = applyRepair(beats(), { edits: [{ id: '10-check', drop: true }] }, seen);
  assert.equal(out.beats.length, 5);
  assert.match(out.notes.join('\n'), /refused the drop/);
  assert.match(out.notes.join('\n'), /why/i, 'and it must say what is missing');
});

test('a repair cannot empty the video', () => {
  const out = applyRepair(beats(), {
    edits: [
      { id: '10-tab', drop: true, reason: 'gone' },
      { id: '10-check', drop: true, reason: 'gone' },
      { id: '20-run', drop: true, reason: 'gone' },
    ],
  }, seen);
  assert.ok(out.beats.length >= 3, `left ${out.beats.length} beats`);
  assert.match(out.notes.join('\n'), /3 beats|not a walkthrough/i);
});

test('an edit naming a beat that does not exist is reported, not applied', () => {
  const out = applyRepair(beats(), { edits: [{ id: 'nope', drop: true, reason: 'x' }] }, seen);
  assert.equal(out.beats.length, 5);
  assert.match(out.notes.join('\n'), /nope/);
});

test('a repair that is not shaped like a repair is a bug worth surfacing', () => {
  // Same reasoning as applyScript: silently treating prose as "no changes"
  // hides a broken proposal behind a lap that changed nothing.
  assert.throws(() => applyRepair(beats(), 'sorry, I could not fix it', seen), /edits/);
  assert.throws(() => applyRepair(beats(), null, seen), /edits/);
});

/* ── What it may do ───────────────────────────────────────────────────────── */

test('re-anchoring to something the probe actually saw is applied', () => {
  const out = applyRepair(beats(), {
    edits: [{ id: '10-check', selector: 'label[data-testid="deep-filter"] input' }],
  }, seen);
  assert.equal(out.beats.find((b) => b.id === '10-check').selector,
    'label[data-testid="deep-filter"] input');
  assert.equal(out.changed, 1);
});

test('dropping a beat takes what depended on it, exactly as fit does', () => {
  // `10-check` needs `10-tab`. A dropped prerequisite that leaves its dependant
  // behind produces a beat that can only fail — the bug `needs` exists for, and
  // repair must not reintroduce it by using a different drop path.
  const out = applyRepair(beats(), {
    edits: [{ id: '10-tab', drop: true, reason: 'the tab is no longer in the app' }],
  }, seen);
  const ids = out.beats.map((b) => b.id);
  assert.ok(!ids.includes('10-tab'));
  assert.ok(!ids.includes('10-check'), 'the dependant goes too');
});

test('a discovered conflict is recorded rather than re-learned every lap', () => {
  // T6 gave `excludes` its meaning; this is what writes one. Finding a pair
  // that cannot coexist costs a capture, and without somewhere to put it the
  // loop pays that cost again on every run.
  const out = applyRepair(beats(), {
    edits: [{ id: '10-tab', excludes: ['20-run'], reason: 'running resets the tab' }],
  }, seen);
  assert.deepEqual(out.beats.find((b) => b.id === '10-tab').excludes, ['20-run']);
});

test('an exclusion naming a beat that is not there is refused', () => {
  const out = applyRepair(beats(), {
    edits: [{ id: '10-tab', excludes: ['ghost'], reason: 'x' }],
  }, seen);
  assert.equal(out.beats.find((b) => b.id === '10-tab').excludes, undefined);
  assert.match(out.notes.join('\n'), /ghost/);
});

/* ── The report ───────────────────────────────────────────────────────────── */

test('the report says what the VIDEO lost, not only which ids went', () => {
  // "dropped 10-check" tells you nothing about whether the cut still shows the
  // product. The caption is what a person can judge.
  const out = applyRepair(beats(), {
    edits: [{ id: '10-check', drop: true, reason: 'the control no longer exists' }],
  }, seen);
  const said = out.notes.join('\n');
  assert.match(said, /Deep filter output/, 'name the scene, not just the id');
  assert.match(said, /the control no longer exists/, 'and why it went');
});

test('the whitelist is stated in one place and is what the notes quote', () => {
  const out = applyRepair(beats(), { edits: [{ id: '20-run', hold: 9 }] }, seen);
  assert.match(out.notes.join('\n'), new RegExp(REPAIRABLE.join('.*')));
});

test('a repair that changes nothing is not reported as a change', () => {
  const out = applyRepair(beats(), {
    edits: [{ id: '20-run', selector: '#run' }],
  }, { '20-run': ['#run'] });
  assert.equal(out.changed, 0, 'setting a field to what it already held is not a change');
});

/* ── Reading candidates off a probe ───────────────────────────────────────── */

test('what a page offers is every selector it could actually name', () => {
  // capture records this the instant a beat fails, because the control it
  // wanted only exists on the tab that was open at that moment — a later probe
  // sees a different screen.
  const offered = offeredSelectors({
    checkboxes: [{ selector: '#a', text: 'Deep filter' }, { selector: null, text: 'unnamed' }],
    radios: [{ selector: '[data-testid="mlx-radio-label"] input', text: 'MLX' }],
    ports: [],
  });
  assert.deepEqual(offered, ['#a', '[data-testid="mlx-radio-label"] input']);
});

test('it reads the shape the page ACTUALLY reports, not the resolved one', () => {
  // Found by wiring the repair loop up: capture hands this the raw output of
  // `collectControls`, where every element carries `selector: null` and a
  // `selectors` list still to be ranked. Reading `selector` alone returned []
  // for every failure — so the evidence base a repair may re-anchor to was
  // always empty, and no repair could ever have re-anchored anything. Silent,
  // and it would have looked like "the model never proposes anything usable".
  const offered = offeredSelectors({
    checkboxes: [{
      selector: null,
      selectors: [
        { how: 'name', token: 'cb-3', selector: 'input[name="cb-3"]' },
        { how: 'testid-ancestor', token: 'deep-filter', selector: '[data-testid="deep-filter"] input' },
      ],
    }],
  });
  assert.deepEqual(offered, ['[data-testid="deep-filter"] input'],
    'and the one it offers is the durable one, by the same ranking scaffold uses');
});

test('what a control is CALLED travels with it, or nothing offline can re-anchor', () => {
  // A selector list alone forces a repair to guess which control the beat meant.
  // The name is the durable identity the beat already carries, so it has to be
  // on both sides of the comparison.
  const offers = offeredControls({
    checkboxes: [{ selector: null, selectors: [{ how: 'testid', token: 'offline', selector: '#offline' }], text: 'Offline' }],
    buttons: [{ selector: '#run', text: 'Run' }, { selector: null, selectors: [], text: 'Unnameable' }],
  });
  // Ordered by kind, not by the order the probe happened to be built in: two
  // probes describing the same screen should offer the same list.
  assert.deepEqual(offers, [
    { kind: 'buttons', text: 'Run', selector: '#run' },
    { kind: 'checkboxes', text: 'Offline', selector: '#offline' },
  ]);
});

test('every selector a repair may use is also offered as a control', () => {
  // The two lists are the whitelist and the evidence behind it. If they can
  // disagree, a proposal reads a control it is then refused for naming.
  const probe = {
    buttons: [{ selector: '#a', text: 'A' }],
    tabs: [{ selector: '#b', text: 'B' }],
    checkboxes: [{ selector: null, selectors: [], text: 'unnameable' }],
  };
  assert.deepEqual(
    offeredControls(structuredClone(probe)).map((o) => o.selector).sort(),
    offeredSelectors(structuredClone(probe)).sort());
});

test('nothing probed yields nothing offered, never undefined', () => {
  // A repair reads this list and refuses anything not in it. `undefined` here
  // would be a crash at exactly the wrong moment.
  assert.deepEqual(offeredSelectors(null), []);
  assert.deepEqual(offeredSelectors({}), []);
  assert.deepEqual(offeredSelectors({ checkboxes: [] }), []);
});
