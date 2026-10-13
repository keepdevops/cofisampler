// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Stages that read beats.json. Running one with unsaved panel edits films the
 * last save, and the editor looks like it was ignored.
 *
 *   node --test web/run-guard.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirtyBlocks, dirtyAction, needsTake } from './run-guard.js';

test('unsaved caption edits block recording and export, not a setup check', () => {
  assert.equal(dirtyBlocks('capture', true), true);
  assert.equal(dirtyBlocks('build', true), true);
  assert.equal(dirtyBlocks('overlay', true), true);
  assert.equal(dirtyBlocks('fit', true), true);
  assert.equal(dirtyBlocks('doctor', true), false);
  // Walk / Forget now overwrite beats.json at the chosen length, so unsaved
  // panel edits would be discarded underneath the editor.
  assert.equal(dirtyBlocks('agent', true), true);
});

test('Make video saves first; Walk still stops so it cannot discard the editor', () => {
  assert.equal(dirtyAction('build', true), 'save');
  assert.equal(dirtyAction('degap', true), 'save');
  assert.equal(dirtyAction('agent', true), 'block');
  assert.equal(dirtyAction('doctor', true), 'ok');
});

test('cutting silence needs a recording, Make video does not', () => {
  assert.equal(needsTake('degap'), true);
  assert.equal(needsTake('overlay'), true);
  assert.equal(needsTake('build'), false);
  assert.equal(needsTake('capture'), false);
});
