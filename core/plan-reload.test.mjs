// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planTour } from './plan.mjs';
import { reloadReaches } from './plan-screen.mjs';

// A reload only returns to a screen that is reached BY its URL. A tour of the
// Cofiswarm workbench planned, on the Workspace Prompt screen:
//
//   83-back-1  goto /?layout=coordinator
//   83-do-2    click 💾 Save to file
//
// Workspace Prompt is reached by pressing "Workspace Prompt" — the URL is the
// same before and after, because the screen is application state, not an
// address. The reload landed on "Choose Coordinator" (the effect digest of the
// failed take says so), and the press after it failed with "nothing matches".
// The arrival logic in plan-screen.mjs already knew this — it replays clicks
// for exactly this reason — and the reload path never asked it.

const HOME = 'http://app.test/';
const WORKSPACE_URL = 'http://app.test/?layout=coordinator';
const probe = (buttons) => ({
  ready: '#root', landmarks: [{ selector: 'main', tag: 'main', text: 'x' }],
  buttons, inputs: [], scrollables: [],
});
const btn = (text, selector, over = {}) => ({ text, selector, disabled: false, ...over });
const home = { name: 'Home', kind: 'home', url: HOME, digest: { title: 'Home' },
  probe: probe([btn('Workspace Prompt', '#to-ws')]) };
const workspace = (buttons) => ({
  name: 'Workspace Prompt', kind: 'deep', url: WORKSPACE_URL, digest: { title: 'Workspace' },
  steps: [{ selector: '#to-ws', text: 'Workspace Prompt' }],
  probe: probe(buttons),
});
const byAddress = (buttons) => ({
  name: 'Invoices', kind: 'goto', url: 'http://app.test/invoices', digest: { title: 'Invoices' },
  probe: probe(buttons),
});
const reloadsTo = (beats, url) => beats.filter((b) => b.action === 'goto' && /-back-/.test(b.id) && b.url === url);

// ── refusals ────────────────────────────────────────────────────────────────

test('a screen reached by pressing is not reloaded between presses — its URL lands somewhere else', () => {
  const { beats, notes } = planTour({ screens: [home, workspace([
    btn('💾 Save to file', '#save'), btn('Clear KV cache', '#clear'),
  ])] });
  assert.deepEqual(reloadsTo(beats, WORKSPACE_URL), [], 'no reload to the coordinator URL');
  const presses = beats.filter((b) => b.action === 'click' && ['#save', '#clear'].includes(b.selector));
  assert.equal(presses.length, 1, 'the first press is filmed, the second cannot be reached again');
  assert.ok(notes.some((n) => /not pressed/.test(n) && /reached by pressing/.test(n)), notes.join('\n'));
});

test('a screen reached by pressing gets no trailing reload after a link either', () => {
  const { beats } = planTour({ screens: [home, workspace([
    btn('Docs', '#docs', { href: 'http://app.test/docs' }),
  ])] });
  assert.deepEqual(reloadsTo(beats, WORKSPACE_URL), []);
});

test('reloadReaches refuses a screen with no URL, or one reached by steps, cards or options', () => {
  assert.equal(reloadReaches({ url: null }, { index: 1, homeUrl: HOME }), false);
  const arrival = { action: 'click', selector: '#to-ws' };
  assert.equal(reloadReaches(workspace([]), { index: 1, arrival, homeUrl: HOME }), false);
  // A goto to a DIFFERENT address is not arriving by this one.
  assert.equal(reloadReaches(byAddress([]), { index: 1, arrival: { action: 'goto', url: HOME }, homeUrl: HOME }), false);
});

// ── the happy path, which must not regress ──────────────────────────────────

test('a screen reached by its own URL still reloads between presses', () => {
  const { beats } = planTour({ screens: [home, byAddress([
    btn('New invoice', '#new'), btn('Export CSV', '#export'),
  ])] });
  assert.equal(reloadsTo(beats, 'http://app.test/invoices').length, 1);
  assert.equal(reloadReaches(byAddress([]),
    { index: 1, arrival: { action: 'goto', url: 'http://app.test/invoices/' }, homeUrl: HOME }), true,
  'a trailing slash is the same address');
});

test('the front door reloads to itself — capture starts there', () => {
  assert.equal(reloadReaches(home, { index: 0, homeUrl: HOME }), true);
});
