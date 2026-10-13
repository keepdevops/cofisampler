// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * How the status row says this run vs the last-good baseline.
 *
 *   node --test web/score.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatScore } from './score.js';

test('nothing scored is hidden, not a row of zeroes', () => {
  assert.deepEqual(formatScore(null), []);
  assert.deepEqual(formatScore({}), []);
});

test('a first run is labelled as the new baseline', () => {
  const rows = formatScore({
    run: {
      kind: 'agent', pass: true, score: 22,
      evidence: { screens: 4, presses: 2, payoffs: 1, captureFailures: 0 },
      failures: [],
    },
    baseline: null,
    vs: null,
    role: 'first',
  });
  assert.equal(rows[0].k, 'demo');
  assert.match(rows[0].v, /pass/);
  assert.match(rows[0].v, /22/);
  assert.equal(rows[0].cls, 'good');
  assert.ok(rows.some((r) => /baseline/i.test(r.v) && /first|saved/i.test(r.v)));
});

test('a later run shows deltas on payoffs, misses, screens, presses', () => {
  const rows = formatScore({
    run: {
      kind: 'agent', pass: false, score: 4,
      evidence: { screens: 3, presses: 1, payoffs: 0, captureFailures: 2 },
      failures: ['a', 'b'],
    },
    baseline: {
      kind: 'agent', pass: true, score: 22,
      evidence: { screens: 4, presses: 2, payoffs: 1, captureFailures: 0 },
    },
    vs: { payoffs: -1, captureFailures: 2, screens: -1, presses: -1, failures: 2 },
    role: 'compared',
  });
  const byK = Object.fromEntries(rows.map((r) => [r.k, r]));
  assert.match(byK.demo.v, /fail|miss/i);
  assert.equal(byK.demo.cls, 'bad');
  assert.match(byK.payoffs.v, /0/);
  assert.match(byK.payoffs.v, /-1/);
  assert.match(byK.missed.v, /a, b|a,b/);
  assert.match(byK.screens.v, /-1/);
  assert.match(byK.presses.v, /-1/);
});
