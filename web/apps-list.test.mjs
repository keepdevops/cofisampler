/**
 * Which applications the picker offers.
 *
 * Missing directories stay in the registry so `herocap apps --prune` can see
 * them, but they are not a thing you can video — selecting one used to open
 * a row that failed on every click.
 *
 *   node --test web/apps-list.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listedApps } from './apps-list.js';

test('the picker only offers apps whose profile is still on disk', () => {
  const listed = listedApps([
    { name: 'live', dir: '/p/live', exists: true },
    { name: 'gone', dir: '/p/gone', exists: false },
  ]);
  assert.deepEqual(listed.map((a) => a.name), ['live']);
});

test('an empty or missing list is empty, not an error', () => {
  assert.deepEqual(listedApps([]), []);
  assert.deepEqual(listedApps(null), []);
});
