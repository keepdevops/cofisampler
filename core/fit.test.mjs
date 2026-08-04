import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitToTarget, budgets, TOLERANCE } from './fit.mjs';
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
  assert.ok(lands(out), `wanted 25s, got ${out.after.toFixed(2)}s`);
  assert.ok(out.after < out.before);
});

test('lengthening lands on the target', () => {
  const out = fitToTarget({ beats: tour(), pacing, target: 50 });
  assert.ok(lands(out), `wanted 50s, got ${out.after.toFixed(2)}s`);
  assert.ok(out.after > out.before);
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
