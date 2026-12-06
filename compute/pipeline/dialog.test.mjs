// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 *   node --test compute/pipeline/dialog.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickDialogLeave } from '../plan/refusals.mjs';
import { collectDialogButtons } from './dialog.mjs';

test('Cancel leaves without committing; Save only if Cancel cannot', () => {
  assert.equal(pickDialogLeave([
    { text: 'Cancel' },
    { text: 'Save Changes' },
  ]).text, 'Cancel');
  assert.equal(pickDialogLeave([
    { text: 'Save Changes', disabled: true },
    { text: 'Cancel' },
  ]).text, 'Cancel');
  assert.equal(pickDialogLeave([
    { text: 'Save Changes' },
  ]).text, 'Save Changes');
});

test('collectDialogButtons is a self-contained in-page collector', () => {
  // Serialised into page.evaluate — a closed-over module const would be a
  // ReferenceError at capture time, not a build error.
  const src = Function.prototype.toString.call(collectDialogButtons);
  assert.match(src, /role="dialog"/);
  assert.equal(src.includes('pickDialogLeave'), false);
});
