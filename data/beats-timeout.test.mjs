// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { timeoutMs } from './beats-schema.mjs';

const beat = { id: 'b1' };

test('an absent timeout uses the action default, in seconds', () => {
  assert.equal(timeoutMs(undefined, 30, beat), 30000);
  assert.equal(timeoutMs(null, 4.5, beat), 4500);
});

test('a timeout is read as seconds, not milliseconds', () => {
  // The whole point: 30 means half a minute on every driver, not 30ms.
  assert.equal(timeoutMs(30, 20, beat), 30000);
});

test('a long native-style wait is accepted', () => {
  // profiles/aigui-deep beat 38b-await-forge waits 180s for a model to answer.
  assert.equal(timeoutMs(180, 30, beat), 180000);
});

test('a value that can only be milliseconds is refused, naming the fix', () => {
  // Accepting it would wait eight hours with the camera running — a hang, which
  // reads as cofisample having frozen rather than as a beats.json that needs an edit.
  assert.throws(() => timeoutMs(30000, 30, beat), (err) => {
    assert.match(err.message, /SECONDS/);
    assert.match(err.message, /Write 30 for 30s/);
    assert.match(err.message, /b1/);
    return true;
  });
});

test('a non-number and a non-positive number are both refused', () => {
  assert.throws(() => timeoutMs('soon', 30, beat), /positive number of seconds/);
  assert.throws(() => timeoutMs(0, 30, beat), /positive number of seconds/);
  assert.throws(() => timeoutMs(-5, 30, beat), /positive number of seconds/);
});

test('the field name is named, so enableTimeout does not report as timeout', () => {
  assert.throws(() => timeoutMs(5000, 5, beat, 'enableTimeout'), /"enableTimeout"/);
});
