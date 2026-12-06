// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Which browser films, and whether it remembers anything between runs.
 *
 * Only the CHOOSING is testable without launching Chromium, so that is what is
 * split out and tested here. The launch itself is proved by
 * `.claude/skills/run-cofisample/driver.mjs smoke`.
 *
 *   node --test compute/pipeline/browser.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseExecutable } from './browser.mjs';

const both = { cached: '/cache/chromium', system: '/Applications/Chrome' };

test('own-app prefers the cached build — a stable revision, no user profile', () => {
  assert.equal(chooseExecutable(both, { preferSystem: false }).path, '/cache/chromium');
});

test('third-party prefers real Chrome — a real brand and a real user agent', () => {
  // The reverse of the own-app preference, and for the opposite reason: looking
  // like the browser a person would use IS the access strategy. Nothing here
  // spoofs anything; it stops volunteering that this is a test build.
  assert.equal(chooseExecutable(both, { preferSystem: true }).path, '/Applications/Chrome');
});

test('preferring system Chrome still falls back when it is not installed', () => {
  assert.equal(
    chooseExecutable({ cached: '/cache/chromium', system: null }, { preferSystem: true }).path,
    '/cache/chromium');
});

test('preferring the cache still falls back to Chrome when nothing is cached', () => {
  assert.equal(
    chooseExecutable({ cached: null, system: '/Applications/Chrome' }, { preferSystem: false }).path,
    '/Applications/Chrome');
});

test('nothing found is null, so the caller can raise its own remediation', () => {
  // resolveExecutable owns the error message naming the fix; this must not
  // throw a second, less useful one from underneath it.
  assert.equal(chooseExecutable({ cached: null, system: null }, {}), null);
});

test('the choice says where it came from, because the log line matters', () => {
  const picked = chooseExecutable(both, { preferSystem: true });
  assert.match(picked.source, /system Chrome/i);
});
