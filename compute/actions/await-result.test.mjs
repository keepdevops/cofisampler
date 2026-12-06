// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Which part of a wait is cuttable.
 *
 * The arithmetic is worth pinning because both ways of getting it wrong are
 * silent: mark too much and the cut jumps from a click straight to a finished
 * screen, mark too little and forty-five seconds of an unchanged page ship with
 * a caption sitting on them. Neither fails a run.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { waitMarker } from './await-result.mjs';

/** A clock that advances only when the test says so, standing in for `since`. */
function clock(start = 10) {
  let t = start;
  return { since: () => t, advance: (d) => { t += d; } };
}

test('a long wait is handed to degap, minus its head and tail', () => {
  const gaps = [];
  const c = clock(10);
  const mark = waitMarker({ id: '09-found' }, c.since, gaps, () => {});
  c.advance(45);
  mark();

  assert.equal(gaps.length, 1);
  assert.equal(gaps[0].from, 11);        // 1s of head kept: the press causing it
  assert.equal(gaps[0].to, 54.5);        // 0.5s of tail kept: the result landing
  assert.match(gaps[0].reason, /09-found/);
});

test('a wait too short to be worth a splice is left alone', () => {
  const gaps = [];
  const c = clock(0);
  const mark = waitMarker({ id: 'x' }, c.since, gaps, () => {});
  c.advance(2.5);                        // 1.0 cuttable once head and tail are kept
  mark();
  assert.deepEqual(gaps, []);
});

test('a beat can widen what it keeps, for an app whose result animates in', () => {
  const gaps = [];
  const c = clock(0);
  const mark = waitMarker({ id: 'x', gapHead: 2, gapTail: 3 }, c.since, gaps, () => {});
  c.advance(30);
  mark();
  assert.deepEqual(gaps.map((g) => [g.from, g.to]), [[2, 27]]);
});

test('gone waits until a spinner that appeared then left', async () => {
  const { waitForGone } = await import('./await-result.mjs');
  const vis = [false, true, true, false];
  let i = 0;
  const page = {
    locator() {
      return {
        count: async () => (vis[Math.min(i, vis.length - 1)] ? 1 : 0),
        first: () => ({ isVisible: async () => vis[Math.min(i, vis.length - 1)] }),
      };
    },
    waitForTimeout: async () => { i += 1; },
  };
  const logs = [];
  const ok = await waitForGone(page, '.spin', {
    timeout: 5000, started: Date.now() - 10, log: (m) => logs.push(m), id: 'x',
  });
  assert.equal(ok, true);
  assert.match(logs.join('\n'), /gone/);
});

test('gone that never appears does not sit out the full timeout', async () => {
  const { waitForGone } = await import('./await-result.mjs');
  let polls = 0;
  const page = {
    locator() {
      return {
        count: async () => 0,
        first: () => ({ isVisible: async () => false }),
      };
    },
    waitForTimeout: async () => { polls += 1; },
  };
  const t0 = Date.now();
  const ok = await waitForGone(page, '.spin', {
    timeout: 120000, started: t0, appearMs: 0, tick: 1, log: () => {}, id: 'x',
  });
  assert.equal(ok, false);
  assert.ok(Date.now() - t0 < 2000, 'must not wait the 120s ceiling');
});

test('no capture context — a unit test, a custom driver — marks nothing', () => {
  // `since` and `gaps` come from capture.mjs. Without them this has to be a
  // no-op rather than a crash: awaitResult is also reachable from a profile's
  // own action, where there is no timeline to record a gap onto.
  assert.doesNotThrow(() => waitMarker({ id: 'x' }, undefined, undefined, () => {})());
  assert.doesNotThrow(() => waitMarker({ id: 'x' }, () => 0, null, () => {})());
});
