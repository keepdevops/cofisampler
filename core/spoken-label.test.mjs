// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spokenLabel } from './spoken-label.mjs';

test('a real name is kept, trimmed', () => {
  assert.equal(spokenLabel('  Loader ', '#o'), 'Loader');
  assert.equal(spokenLabel('Agent #2', '#o'), 'Agent #2');
});

test('a label that is the selector is no name', () => {
  assert.equal(spokenLabel('div.cf-node__handle.source:nth-of-type(2)',
    'div.cf-node__handle.source:nth-of-type(2)'), null);
});

test("the probe's positional node names are identities, not names", () => {
  assert.equal(spokenLabel('node@312,140', '#o'), null);
  assert.equal(spokenLabel('node@-4,0', '#o'), null);
  assert.equal(spokenLabel('node', '#o'), null);
});

test('empty is no name', () => {
  assert.equal(spokenLabel('', '#o'), null);
  assert.equal(spokenLabel(undefined, '#o'), null);
  assert.equal(spokenLabel(null), null);
});
