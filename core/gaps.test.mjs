/**
 * Dead air, and the beat that produced the most of it: a failure.
 *
 * A beat whose control never appears waits out its whole timeout, and the
 * recording keeps rolling — on a real site that put 21.6 static seconds into a
 * 65-second video, a third of the finished cut, showing a page doing nothing.
 * The film cannot be un-shot, so the wait is MARKED here and degap splices it.
 *
 *   npm test        (node --test core/gaps.test.mjs)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markDeadAir, markFailedBeat, markPreroll } from './gaps.mjs';

test('a stretch of waiting is marked, with context kept at each end', () => {
  const gaps = [];
  const gap = markDeadAir(gaps, { from: 10, to: 30, reason: 'generating' });
  assert.equal(gaps.length, 1);
  assert.equal(gap.from, 12.5);   // keepHead
  assert.equal(gap.to, 29);       // keepTail
});

test('a wait too short to be worth a splice is not marked', () => {
  const gaps = [];
  assert.equal(markDeadAir(gaps, { from: 10, to: 11, reason: 'blink' }), null);
  assert.equal(gaps.length, 0);
});

test('a beat that failed on a timeout has its wasted film marked for the cut', () => {
  // Measured on www.cofibrain.com: a quiz answer whose text changes between the
  // tour and the capture, so the beat waited out the full 20s locator timeout.
  const gaps = [];
  const gap = markFailedBeat(gaps, { from: 30.1, to: 51.7, id: '20-choose-0' });
  assert.ok(gap, 'a 21.6s failure is exactly what degap exists to remove');
  assert.ok(gap.to <= 51.7, 'the cut must not run past the moment it failed');
  assert.ok(gap.to - gap.from > 15, `only ${(gap.to - gap.from).toFixed(1)}s of 21.6 marked`);
});

test('the reason names the beat, so the cut can be traced to what caused it', () => {
  const gaps = [];
  const gap = markFailedBeat(gaps, { from: 0, to: 25, id: '20-choose-0' });
  assert.match(gap.reason, /20-choose-0/);
  assert.match(gap.reason, /failed/i);
});

test('a beat that failed at once leaves nothing to cut', () => {
  // "no such selector" can come back immediately. There is no dead air to
  // remove, and a splice here would only shorten a beat that is already brief.
  const gaps = [];
  assert.equal(markFailedBeat(gaps, { from: 12, to: 12.4, id: 'x' }), null);
  assert.equal(gaps.length, 0);
});

test('the load before the first beat is cut, and the leader is kept', () => {
  // Measured on www.cofibrain.com: 3.8s of page load before the first beat on a
  // warm run, 18.5s on a cold one. Either way it is a still page with no caption
  // on it, and the video opens on it.
  const gaps = [];
  const gap = markPreroll(gaps, { until: 3.8, leader: 1.2 });
  assert.ok(gap, 'a 3.8s head with a 1.2s leader has 2.6s to cut');
  assert.equal(gap.from, 0, 'the head is trimmed, not spliced in the middle');
  assert.ok(Math.abs(gap.to - 2.6) < 0.001, `kept ${(3.8 - gap.to).toFixed(1)}s of leader`);
});

test('a cold start is cut down to the same leader as a warm one', () => {
  const gaps = [];
  const gap = markPreroll(gaps, { until: 18.5, leader: 1.2 });
  assert.equal(gap.from, 0);
  assert.ok(Math.abs(gap.to - 17.3) < 0.001);
});

test('a pre-roll no longer than its own leader is left alone', () => {
  const gaps = [];
  assert.equal(markPreroll(gaps, { until: 1.6, leader: 1.2 }), null);
  assert.equal(gaps.length, 0);
});

test('the pre-roll cut says what it was, so degap log is readable', () => {
  const gap = markPreroll([], { until: 10, leader: 1.2 });
  assert.match(gap.reason, /before the first beat|loading/i);
});
