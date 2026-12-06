// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Which <option> a beat means.
 *
 * These run without a browser: optionValue takes a locator only to read the
 * option list off it, so a fake one is enough to pin the rule down. The rule is
 * worth pinning — Playwright's own label and value matching are both exact, and
 * the failure mode of getting this wrong is not an error but a beat that films
 * the wrong selection.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { optionValue } from './interact.mjs';

/** A stand-in for a Playwright locator on a <select>. */
function fakeSelect(options, { emptyFirst = 0 } = {}) {
  let calls = 0;
  return {
    async evaluate(fn) {
      // The real evaluate serialises `fn` into the page and hands it the
      // element; here it is called directly with a matching shape.
      const el = { options: calls++ < emptyFirst ? [] : options };
      return fn(el);
    },
    page: () => ({ waitForTimeout: async () => {} }),
  };
}

const APPS = [
  { value: '/p/cofiswarm', label: 'cofiswarm  ·  1:46, 6 screens', textContent: '' },
  { value: '/p/demo-app', label: 'demo-app  ·  0:36, 5 screens', textContent: '' },
  { value: '/p/demo-app-two', label: 'demo-app-two  ·  1:00, 3 screens', textContent: '' },
];

test('an exact label wins', async () => {
  const got = await optionValue(fakeSelect(APPS), 'cofiswarm  ·  1:46, 6 screens', 1000);
  assert.equal(got.value, '/p/cofiswarm');
});

test('an exact value wins, since that is what a stable beat names', async () => {
  const got = await optionValue(fakeSelect(APPS), '/p/demo-app', 1000);
  assert.equal(got.value, '/p/demo-app');
});

test('a decorated label is matched by the name a person would say', async () => {
  const got = await optionValue(fakeSelect([APPS[0], APPS[1]]), 'demo-app', 1000);
  assert.equal(got.value, '/p/demo-app');
});

test('an ambiguous name is refused rather than resolved to the first match', async () => {
  const got = await optionValue(fakeSelect(APPS), 'demo-app', 1000);
  assert.equal(got.value, null);
  assert.match(got.why, /2 options match/);
});

test('an unknown name reports the options there were, so the fix is visible', async () => {
  const got = await optionValue(fakeSelect(APPS), 'nope', 1000);
  assert.equal(got.value, null);
  assert.match(got.why, /no option matches/);
  assert.ok(got.labels.some((l) => l.startsWith('demo-app  ·')));
});

test('options that arrive late are waited for, not read as absent', async () => {
  const got = await optionValue(fakeSelect(APPS, { emptyFirst: 2 }), 'demo-app-two', 1000);
  assert.equal(got.value, '/p/demo-app-two');
});

test('a list that never fills gives up at the timeout and says so', async () => {
  const got = await optionValue(fakeSelect(APPS, { emptyFirst: 1e9 }), 'demo-app', 40);
  assert.equal(got.value, null);
  assert.deepEqual(got.labels, []);
});
