// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The SSE reader must not treat a dropped connection as a finished stage.
 *
 *   node --test web/runner.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFrame, closedWithoutDone } from './runner.js';

test('a log frame becomes its payload', () => {
  assert.deepEqual(parseFrame('event: log\ndata: "clicked Fix"'), {
    event: 'log',
    data: 'clicked Fix',
  });
});

test('an empty split leftover is not a frame', () => {
  assert.equal(parseFrame(''), null);
  assert.equal(parseFrame('\n'), null);
});

test('a frame without event or data is a refusal, not a skip', () => {
  assert.throws(() => parseFrame('data: "orphan"'), /missing event or data/);
  assert.throws(() => parseFrame('event: log\n'), /missing event or data/);
});

test('unparseable JSON names the fault instead of vanishing into console.error', () => {
  assert.throws(() => parseFrame('event: log\ndata: not-json'), /unparseable/);
});

test('a stream that ends without done is a dropped connection', () => {
  assert.match(closedWithoutDone(false, ''), /connection dropped/);
  assert.equal(closedWithoutDone(true, ''), null);
});

test('a truncated last frame is reported, not discarded', () => {
  assert.match(closedWithoutDone(false, 'event: log\ndata: "half'), /truncated/);
});
