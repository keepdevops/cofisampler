// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wordsFor, takeBudgets } from './word-budget.mjs';

test('wordsFor leaves 0.6s of air and counts at the rate', () => {
  assert.equal(wordsFor(3.6), 8);      // 3.0s * 170/60 = 8.5 → 8
  assert.equal(wordsFor(0.5), 0);
});

test('takeBudgets reads each beat\'s measured slot', () => {
  const timeline = { beats: [
    { id: 'a', start: 0, end: 3.6 },
    { id: 'b', start: 3.6, end: 4.0 },
  ] };
  assert.deepEqual(takeBudgets(timeline), { a: 8, b: 0 });
});
