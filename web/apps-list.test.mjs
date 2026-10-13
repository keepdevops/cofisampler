// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Which applications the picker offers.
 *
 * Missing directories stay in the registry so `cofisample apps --prune` can see
 * them, but they are not a thing you can video — selecting one used to open
 * a row that failed on every click.
 *
 *   node --test web/apps-list.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listedApps, resolvePick } from './apps-list.js';

const APPS = [
  { name: 'aigui', dir: '/p/aigui', exists: true },
  { name: 'demo-app', dir: '/p/demo-app', exists: true },
];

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

test('no preference is a blank slate, not the first name in the list', () => {
  assert.equal(resolvePick(APPS, null), null);
  assert.equal(resolvePick(APPS, ''), null);
});

test('a name or directory opens that app', () => {
  assert.equal(resolvePick(APPS, 'demo-app'), '/p/demo-app');
  assert.equal(resolvePick(APPS, '/p/aigui'), '/p/aigui');
  assert.equal(resolvePick(APPS, '/p/aigui/'), '/p/aigui');
});

test('an unknown name stays blank rather than opening whoever sorted first', () => {
  assert.equal(resolvePick(APPS, 'no-such-app'), null);
});
