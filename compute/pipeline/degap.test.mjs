// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The re-timing math is the one part of degap that can silently desync every
 * caption in the video, so it is tested directly.
 *
 *   npm test        (node --test compute/pipeline/degap.test.mjs)
 *
 * Note: not `node --test build/` — that also tries to load render.sh.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeGaps, shiftTime, retime, keepSegments } from './degap.mjs';

/** A timeline shaped like a real run: the deploy wait sits inside 09-launch. */
const timeline = () => ({
  video: { width: 1600, height: 900 },
  duration: 150,
  beats: [
    { id: '08-presets', chapter: 'a', start: 30, end: 37 },
    { id: '09-launch', chapter: 'b', start: 37, end: 105 },   // holds the wait
    { id: '10-prompt', chapter: 'c', start: 105, end: 112 },
    { id: '11-stream', chapter: 'c', start: 112, end: 150 },
  ],
  gaps: [{ from: 42, to: 102, reason: 'weight loading' }],     // 60s, inside 09
  failures: [],
});

test('normalizeGaps merges overlaps and drops degenerate spans', () => {
  const g = normalizeGaps(
    [{ from: 50, to: 110 }, { from: 100, to: 120 }, { from: 5, to: 5 }, { from: 9, to: 'x' }], 200);
  assert.deepEqual(g.map((x) => [x.from, x.to]), [[50, 120]]);
});

test('normalizeGaps clamps a gap that runs past the end of the video', () => {
  const g = normalizeGaps([{ from: 80, to: 500 }], 92);
  assert.deepEqual(g.map((x) => [x.from, x.to]), [[80, 92]]);
});

test('shiftTime: before, inside and after a gap', () => {
  const g = normalizeGaps([{ from: 50, to: 120 }], 200);
  assert.equal(shiftTime(40, g), 40);          // untouched
  assert.equal(shiftTime(80, g), 50);          // collapses to the cut point
  assert.equal(shiftTime(150, g), 80);         // full gap removed
});

test('retime shrinks the duration by exactly the dead air', () => {
  const tl = timeline();
  const out = retime(tl, normalizeGaps(tl.gaps, tl.duration));
  assert.equal(out.duration, 90);              // 150 - 60
  assert.equal(out.degapped, true);
});

test('retime leaves beats before the cut alone and shifts the rest', () => {
  const tl = timeline();
  const out = retime(tl, normalizeGaps(tl.gaps, tl.duration));
  assert.deepEqual(
    out.beats.map((b) => [b.id, b.start, b.end]),
    [
      ['08-presets', 30, 37],   // before the gap: identical
      ['09-launch', 37, 45],    // 68s beat becomes 8s — the wait is gone
      ['10-prompt', 45, 52],    // everything after slides back 60s
      ['11-stream', 52, 90],
    ]);
});

test('retime keeps beats monotonic and non-overlapping', () => {
  const tl = timeline();
  const out = retime(tl, normalizeGaps(tl.gaps, tl.duration));
  out.beats.forEach((b, i) => {
    assert.ok(b.end >= b.start, `${b.id} inverted`);
    if (i > 0) assert.ok(b.start >= out.beats[i - 1].start, `${b.id} out of order`);
  });
  assert.deepEqual(out.dropped, []);
});

test('retime reports a beat swallowed whole by a gap instead of hiding it', () => {
  const tl = timeline();
  // A gap that runs past 09 and over all of 10-prompt — the caption would sit
  // over footage that no longer exists, so it has to be named.
  const out = retime(tl, normalizeGaps([{ from: 42, to: 112 }], tl.duration));
  assert.deepEqual(out.dropped, ['10-prompt']);
});

test('keepSegments spans the video around the gaps', () => {
  const tl = timeline();
  const gaps = normalizeGaps(tl.gaps, tl.duration);
  const segs = keepSegments(gaps, tl.duration);
  assert.deepEqual(segs, [[0, 42], [102, 150]]);
  // The kept footage must be exactly as long as the re-timed duration, or the
  // captions after the cut land on the wrong frames.
  const kept = segs.reduce((a, [x, y]) => a + (y - x), 0);
  assert.equal(kept, retime(tl, gaps).duration);
});

test('no gaps means no changes', () => {
  const g = normalizeGaps([], 92);
  assert.equal(g.length, 0);
  assert.equal(shiftTime(50, g), 50);
});

test('retime keeps the run id, which effects.json is checked against', () => {
  const tl = { run: 'r1', beats: [{ id: 'a', start: 0, end: 2 }], duration: 2 };
  assert.equal(retime(tl, [{ from: 0.5, to: 1 }]).run, 'r1');
});
