/**
 * Stages that read beats.json. Running one with unsaved panel edits films the
 * last save, and the editor looks like it was ignored.
 *
 *   node --test web/run-guard.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirtyBlocks } from './run-guard.js';

test('unsaved caption edits block recording and export, not a setup check', () => {
  assert.equal(dirtyBlocks('capture', true), true);
  assert.equal(dirtyBlocks('build', true), true);
  assert.equal(dirtyBlocks('overlay', true), true);
  assert.equal(dirtyBlocks('fit', true), true);
  assert.equal(dirtyBlocks('doctor', true), false);
  assert.equal(dirtyBlocks('agent', true), false);
});

test('a saved panel never blocks', () => {
  assert.equal(dirtyBlocks('capture', false), false);
  assert.equal(dirtyBlocks('build', false), false);
});
