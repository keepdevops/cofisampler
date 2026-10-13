// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitToTarget, resolveExclusions, TOLERANCE } from './fit.mjs';
import { budgets } from './word-budget.mjs';
import { estimate, HOLD_FLOOR, HOLD_CEILING } from './duration.mjs';

const pacing = { settle: 0.45, typeDelay: 45 };

const tour = () => [
  { id: '01-open', action: 'hold', hold: 3 },
  { id: '02-look', action: 'hover', hold: 3 },
  { id: '03-scroll', action: 'scroll', hold: 2, scrollSeconds: 8 },
  { id: '04-type', action: 'type', hold: 3, text: 'a query' },
  { id: '05-do', action: 'click', hold: 3 },
  { id: '06-more', action: 'tabTo', hold: 3 },
  { id: '99-outro', action: 'hold', hold: 3 },
];

const lands = (out) => Math.abs(out.after - out.target) <= TOLERANCE;

test('shortening lands on the target', () => {
  const out = fitToTarget({ beats: tour(), pacing, target: 25 });
  assert.ok(out.after < out.before);
  assert.ok(Math.abs(out.after - 25) < 3, `wanted ~25s, got ${out.after.toFixed(2)}s`);
});

test('lengthening stops at the hold ceiling rather than staring', () => {
  const out = fitToTarget({ beats: tour(), pacing, target: 120 });
  const looks = out.beats.filter((b) => b.action === 'hold' || b.action === 'hover' || b.action === 'scroll');
  assert.ok(looks.every((b) => b.hold <= HOLD_CEILING));
  assert.match(out.notes.join('\n'), /more to show, not longer to show it/);
});

test('a hold already above the ceiling is cut even when the cut is short of the target', () => {
  const beats = [
    { id: '01-open', action: 'hold', hold: 53 },
    { id: '02-look', action: 'hover', hold: 3 },
    { id: '99-outro', action: 'hold', hold: 3 },
  ];
  const out = fitToTarget({ beats, pacing, target: 180 });
  assert.ok(out.beats.every((b) => !Number.isFinite(Number(b.hold)) || b.hold <= HOLD_CEILING));
});

test('a small trim costs no scenes — only holds move', () => {
  const before = estimate(tour(), pacing).seconds;
  const out = fitToTarget({ beats: tour(), pacing, target: before - 3 });
  assert.deepEqual(out.dropped, []);
  assert.equal(out.beats.length, 7);
});

test('a large trim drops scenes, and says which', () => {
  const out = fitToTarget({ beats: tour(), pacing, target: 15 });
  assert.ok(out.dropped.length > 0);
  assert.match(out.notes.join('\n'), /dropped to fit/);
  assert.ok(lands(out), `wanted 15s, got ${out.after.toFixed(2)}s`);
});

test('the opening and the outro survive any cut', () => {
  const out = fitToTarget({ beats: tour(), pacing, target: 12 });
  const ids = out.beats.map((b) => b.id);
  assert.equal(ids[0], '01-open');
  assert.equal(ids.at(-1), '99-outro');
});

test('the longest beat is the first to go — most time for fewest scenes', () => {
  const out = fitToTarget({ beats: tour(), pacing, target: 22 });
  assert.equal(out.dropped[0], '03-scroll');
});

test('a weight overrides that, so a planner can protect a scene', () => {
  const beats = tour().map((b) => (b.id === '03-scroll' ? { ...b, weight: 99 } : b));
  const out = fitToTarget({ beats, pacing, target: 22 });
  assert.equal(out.dropped.includes('03-scroll'), false);
});

test('a pinned beat is never dropped', () => {
  const beats = tour().map((b) => (b.id === '03-scroll' ? { ...b, pinned: true } : b));
  const out = fitToTarget({ beats, pacing, target: 15 });
  assert.equal(out.dropped.includes('03-scroll'), false);
});

test('it refuses to cut below a walkthrough', () => {
  const out = fitToTarget({ beats: tour(), pacing, target: 4 });
  assert.ok(out.beats.length >= 3);
  assert.match(out.notes.join('\n'), /not a walkthrough/);
});

test('lengthening lingers on the look, not on the click that arrived', () => {
  const beats = [
    { id: '01-open', action: 'hold', hold: 3, pinned: true },
    { id: '20-to-1', action: 'click', hold: 2.5 },
    { id: '20-see', action: 'hover', hold: 3 },
    { id: '99-outro', action: 'hold', hold: 3, pinned: true },
  ];
  const out = fitToTarget({ beats, pacing, target: 40 });
  const click = out.beats.find((b) => b.id === '20-to-1');
  const see = out.beats.find((b) => b.id === '20-see');
  assert.ok(click.hold <= 2.5 + 0.01, `click hold stretched to ${click.hold}`);
  assert.ok(see.hold > 3, `look should absorb the slack, hold ${see.hold}`);
});

test('holds stay inside their bounds however extreme the target', () => {
  for (const target of [5, 10, 30, 120, 600]) {
    const out = fitToTarget({ beats: tour(), pacing, target });
    for (const b of out.beats) {
      if (!Number.isFinite(b.hold)) continue;
      assert.ok(b.hold >= HOLD_FLOOR && b.hold <= HOLD_CEILING,
        `target ${target}: ${b.id} hold ${b.hold} is outside ${HOLD_FLOOR}–${HOLD_CEILING}`);
    }
  }
});

test('a target nothing can reach is reported, not silently missed', () => {
  const out = fitToTarget({ beats: tour(), pacing, target: 600 });
  assert.match(out.notes.join('\n'), /more to show, not longer to show it/);
});

test('never mutates the beats it was given', () => {
  const original = tour();
  fitToTarget({ beats: original, pacing, target: 15 });
  assert.equal(original.length, 7);
  assert.equal(original[0].hold, 3);
});

test('selectors and actions are untouched by fitting', () => {
  const beats = tour().map((b) => ({ ...b, selector: `#${b.id}` }));
  const out = fitToTarget({ beats, pacing, target: 20 });
  for (const b of out.beats) {
    assert.equal(b.selector, `#${b.id}`);
    assert.equal(b.action, beats.find((x) => x.id === b.id).action);
  }
});

test('a nonsense target is refused', () => {
  assert.throws(() => fitToTarget({ beats: tour(), pacing, target: 0 }), /not a length/);
  assert.throws(() => fitToTarget({ beats: [], pacing, target: 30 }), /no beats/);
});

test('a shorter video gives each beat a smaller word budget', () => {
  const long = fitToTarget({ beats: tour(), pacing, target: 60 });
  const short = fitToTarget({ beats: tour(), pacing, target: 20 });
  const a = budgets(long.beats, pacing);
  const b = budgets(short.beats, pacing);
  assert.ok(a['01-open'] > b['01-open'],
    `60s budget ${a['01-open']} should exceed 20s budget ${b['01-open']}`);
});

test('dropping a route step drops the steps that depend on it', () => {
  // The failure this exists for: a card click was dropped to reach 1:30 and the
  // "Configure Agents" step after it survived. That button is disabled until a
  // card is chosen, so the beat could only ever fail — and it did, on a real
  // application, taking the beat after it down with it.
  const beats = [
    { id: '01-open', action: 'hold', hold: 3, pinned: true },
    // Filler, so the "never below three beats" floor does not mask the drop.
    ...[1, 2, 3, 4].map((k) => ({ id: `1${k}-see`, action: 'hold', hold: 6, weight: 50 })),
    { id: '50-to-4-1', action: 'click', selector: '#card', hold: 6, weight: 1 },
    { id: '50-to-4-2', action: 'click', selector: '#cfg', hold: 6, weight: 90, needs: '50-to-4-1' },
    { id: '99-outro', action: 'hold', hold: 3, pinned: true },
  ];
  const out = fitToTarget({ beats, pacing: {}, target: 20 });
  const ids = out.beats.map((b) => b.id);
  assert.equal(ids.includes('50-to-4-2'), false,
    'the dependent step must not survive its prerequisite');
  assert.equal(ids.includes('50-to-4-1'), false);
});

/* ── excludes: a beat that destroys another ───────────────────────────────── */

// profiles/distill, 2026-08-10. Choosing "SFT" removes the quantisation
// controls from the page entirely — it is the mode that turns distillation
// off. Two later beats were planned against those controls and could only ever
// fail. `needs` cannot express this: it names a PREREQUISITE, and nothing said
// "this beat destroys that one". The repair loop can only find such a pair by
// experiment — drop one, re-capture, see whether two others come back — at
// roughly two minutes a guess, re-learned on every run.
const conflicted = () => [
  { id: '01-open', action: 'hold', hold: 3, weight: 90 },
  { id: '10-sft', action: 'choose', hold: 2, weight: 40, excludes: ['10-quant4', '10-quant8'] },
  { id: '10-quant4', action: 'choose', hold: 2, weight: 60 },
  { id: '10-quant8', action: 'choose', hold: 2, weight: 55 },
  { id: '20-run', action: 'click', hold: 3, weight: 80 },
  { id: '99-outro', action: 'hold', hold: 3, weight: 90 },
];

test('two beats that cannot coexist do not both survive', () => {
  const out = resolveExclusions(conflicted());
  const ids = out.beats.map((b) => b.id);
  assert.ok(!ids.includes('10-sft'), 'the conflict must actually be resolved');
  assert.ok(ids.includes('10-quant4') && ids.includes('10-quant8'));
});

test('the planner decides which side survives, not the order they were written', () => {
  // weight is the planner's opinion of what the video is FOR. Dropping two
  // beats worth 60 and 55 to keep one worth 40 would be the wrong trade, and
  // it is the trade that array order would make.
  const out = resolveExclusions(conflicted());
  assert.deepEqual(out.dropped, ['10-sft']);
});

test('the exclusion holds however it was declared', () => {
  // A conflict is a property of the pair. Requiring both sides to say so means
  // a hand-edited profile silently keeps a pair that cannot work.
  const beats = conflicted().map((b) => (b.id === '10-sft' ? { ...b, excludes: undefined } : b));
  const flipped = beats.map((b) => (b.id === '10-quant4' ? { ...b, excludes: ['10-sft'] } : b));
  const out = resolveExclusions(flipped);
  assert.ok(!out.beats.map((x) => x.id).includes('10-sft'));
});

test('what depends on a dropped beat goes with it', () => {
  // Same rule `needs` already has. A beat dropped for a conflict leaves
  // dependants that can only fail, exactly as one dropped to fit would.
  const beats = [...conflicted(), { id: '10-after', action: 'click', hold: 2, weight: 10, needs: '10-quant4' }];
  const withSft = beats.map((b) => (b.id === '10-sft' ? { ...b, weight: 99 } : b));
  const out = resolveExclusions(withSft);
  const ids = out.beats.map((b) => b.id);
  assert.ok(!ids.includes('10-quant4'), 'the loser goes');
  assert.ok(!ids.includes('10-after'), 'and so does what needed it');
});

/* ── Refusals ─────────────────────────────────────────────────────────────── */

test('a profile with no exclusions is returned untouched', () => {
  // Every profile written before this existed. Identity, not merely equality:
  // a rewrite here would churn beats.json on every fit for no reason.
  const beats = tour();
  const out = resolveExclusions(beats);
  assert.deepEqual(out.beats.map((b) => b.id), beats.map((b) => b.id));
  assert.deepEqual(out.dropped, []);
  assert.deepEqual(out.notes, []);
});

test('an exclusion naming a beat that is not there is not an error', () => {
  // beats.json is hand-edited, and a stale id after a re-cut is ordinary.
  // Throwing would make a typo fatal to a video that is otherwise fine.
  const beats = [...tour()];
  beats[1] = { ...beats[1], excludes: ['06-more', 'a-beat-that-left'] };
  const out = resolveExclusions(beats);
  assert.equal(out.beats.length, beats.length - 1);
  assert.deepEqual(out.dropped, ['06-more']);
});

test('a beat cannot exclude itself out of existence', () => {
  const beats = [...tour()];
  beats[2] = { ...beats[2], excludes: ['03-scroll'] };
  const out = resolveExclusions(beats);
  assert.ok(out.beats.map((b) => b.id).includes('03-scroll'));
  assert.deepEqual(out.dropped, []);
});

test('a chain of exclusions terminates and keeps a video', () => {
  // A excludes B, B excludes C. Resolving must converge rather than cascade
  // until nothing is left — an empty cut that reports success is the failure
  // mode this whole area is built to avoid.
  const beats = [
    { id: '01-open', action: 'hold', hold: 3, weight: 90 },
    { id: 'a', action: 'click', hold: 2, weight: 50, excludes: ['b'] },
    { id: 'b', action: 'click', hold: 2, weight: 40, excludes: ['c'] },
    { id: 'c', action: 'click', hold: 2, weight: 30 },
    { id: '99-outro', action: 'hold', hold: 3, weight: 90 },
  ];
  const out = resolveExclusions(beats);
  const ids = out.beats.map((x) => x.id);
  assert.ok(ids.includes('a') && ids.includes('c'), 'a and c never conflicted');
  assert.ok(!ids.includes('b'));
  assert.ok(ids.length >= 3);
});

test('a dropped beat is always reported, never quietly removed', () => {
  const out = resolveExclusions(conflicted());
  assert.ok(out.notes.length > 0, 'silence here reads as "nothing was cut"');
  assert.match(out.notes.join('\n'), /10-sft/);
  assert.match(out.notes.join('\n'), /10-quant4|10-quant8/);
});

test('fitting resolves the conflict even when the cut is already short enough', () => {
  // The pair cannot coexist at ANY length: this is correctness, not fitting.
  // Only ever running it when a video is too long would leave the common case
  // — no --target at all — filming a beat that can only fail.
  const out = fitToTarget({ beats: conflicted(), pacing, target: 600 });
  assert.ok(!out.beats.map((b) => b.id).includes('10-sft'));
  assert.match(out.notes.join('\n'), /10-sft/);
});

test('a beat dropped for a conflict is not reported as dropped to fit', () => {
  // Two different reasons that read identically in a log lead somewhere wrong:
  // "dropped to fit" invites you to ask for a longer video, and a longer video
  // would not bring these back. They could not coexist at any length.
  const out = fitToTarget({ beats: conflicted(), pacing, target: 600 });
  const said = out.notes.join('\n');
  assert.match(said, /10-sft cannot coexist/);
  assert.doesNotMatch(said, /dropped to fit/, 'nothing was dropped for length here');
});

test('the two reasons are both reported when both happened', () => {
  const out = fitToTarget({ beats: conflicted(), pacing, target: 8 });
  const said = out.notes.join('\n');
  assert.match(said, /cannot coexist/);
  assert.match(said, /dropped to fit/);
  // and the conflict casualty is not listed under the length one
  const toFit = said.split('\n').find((l) => l.includes('dropped to fit')) || '';
  assert.ok(!toFit.includes('10-sft'), `"${toFit}" must not blame length for a conflict`);
});
