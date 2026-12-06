// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Which element a click beat actually aims at.
 *
 * The selector is often a `#root > … > nth-child` path. Capture used to treat
 * that as an id, drop the label, and click whatever currently sat in that
 * child index — Graph and Fix filmed as success and changed nothing.
 *
 *   node --test compute/actions/builtin.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clickNeedle, findTarget, builtinActions } from './builtin.mjs';

test('a path selector uses the beat text so the named button is the one clicked', () => {
  assert.equal(clickNeedle({
    selector: '#root > header > button:nth-child(3)',
    text: 'Graph',
  }), 'Graph');
});

test('a path with only a label still filters — existing beats never stored text', () => {
  assert.equal(clickNeedle({
    selector: '#root > header > button:nth-child(2)',
    label: 'Fix / Convert',
  }), 'Fix / Convert');
});

test('a real id does not filter by a glyph label that hasText would miss', () => {
  assert.equal(clickNeedle({ selector: '#theme', label: '🌙' }), null);
  assert.equal(clickNeedle({ selector: '[data-testid="go"]', label: 'Go' }), null);
});

/**
 * A control that is still rendering is not a control that is absent.
 *
 * `click` took ONE snapshot: `if (await loc.count() === 0) throw`. A tour of
 * Devin reloaded its signup screen between two presses, and the frame at the
 * moment of the third shows the heading and a spinner where the buttons go —
 * so "Sign up" was reported as "nothing matches button.inline-flex", a control
 * that was 200ms from existing. `goto` waits for domcontentloaded and, unless
 * the beat carries a selector, nothing more; an SPA hydrates after that.
 */
const fakeScope = (counts) => {
  let calls = 0;
  const make = (key) => ({
    key,
    filter: ({ hasText }) => make(`${key}|${hasText}`),
    first: () => make(key),
    count: async () => {
      const n = counts(key, calls);
      calls += 1;
      return n;
    },
  });
  return { locator: (sel) => make(sel) };
};

test('a control still rendering is waited for, not reported absent', async () => {
  const scope = fakeScope((key, call) => (key.startsWith('button.inline-flex') && call >= 3 ? 1 : 0));
  const found = await findTarget(scope, { sel: 'button.inline-flex', needle: 'Sign up', waitMs: 3000 });
  assert.ok(found, 'the control appeared inside the budget and must be clicked');
  assert.equal(found.key, 'button.inline-flex|Sign up');
});

test('a control that never renders still fails, and inside its budget', async () => {
  // The message has to stay wrong-selector-shaped: `repair` reads it, and a
  // beat that waits forever is a capture that never ends.
  const t0 = Date.now();
  const found = await findTarget(fakeScope(() => 0), { sel: '#gone', needle: null, waitMs: 600 });
  assert.equal(found, null);
  const spent = Date.now() - t0;
  assert.ok(spent >= 600 && spent < 3000, `waited ${spent}ms`);
});

test('a control already on the page costs no wait', async () => {
  const t0 = Date.now();
  const found = await findTarget(fakeScope(() => 1), { sel: '#run', needle: null, waitMs: 5000 });
  assert.equal(found.key, '#run');
  assert.ok(Date.now() - t0 < 200, 'a present control must not pay for the budget');
});

test('the label fallback is retried too, not just the first strategy', async () => {
  // The nth-child path going stale and the page still rendering are different
  // failures with the same symptom. Both strategies get the whole budget.
  const scope = fakeScope((key, call) => (key.startsWith('button,') && call >= 3 ? 1 : 0));
  const found = await findTarget(scope, { sel: '#stale:nth-child(3)', needle: 'Graph', waitMs: 3000 });
  assert.equal(found.key, 'button, [role="button"]|Graph');
});

// ── opening a menu, never toggling it ───────────────────────────────────────
//
// compute/plan/plan-disclosure.mjs plans a press of the menu's opener before a press
// inside it, marked `ensureExpanded`. An app that restores the menu open would
// have it CLOSED by that press — and the next beat would fail exactly the way
// 83-do-2 did, with "nothing matches button.cf-sessions__item".

const fakeToggle = (expanded) => {
  const loc = {
    filter: () => loc,
    first: () => loc,
    count: async () => 1,
    getAttribute: async (a) => (a === 'aria-expanded' ? expanded : null),
  };
  // No `mouse`: reaching the click at all is a TypeError, which fails the test.
  return { locator: () => loc };
};

test('an opener already open is not pressed again, which would close its menu', async () => {
  const lines = [];
  await builtinActions.click(fakeToggle('true'), {
    beat: { id: '83-open-2', action: 'click', selector: '.cf-sessions > button', text: 'Prompt History', ensureExpanded: true },
    cursor: null,
    log: (l) => lines.push(l),
  });
  assert.match(lines.join('\n'), /already open/);
});
