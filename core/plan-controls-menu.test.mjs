// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { controlBeats, otherOptions } from './plan-controls.mjs';

// The 2:00 tour of the Cofiswarm workbench planned 40-select-0/1/2 against
// [aria-label="Past sessions"] — the listbox INSIDE the ⟲ Prompt History menu,
// which probe-controls collects as a dropdown because it carries
// role="listbox". Capture found the menu closed ("never became visible"), and
// the one it could open had no option called "Hello from cofisamplesess_179 ·
// 1 run · 5:26:09 PM": the label carries the time of day, so it is a different
// string on every run. The build exited 1.

const toggle = {
  text: '⟲ Prompt History', selector: '.cf-sessions > button', tag: 'button',
  ariaExpanded: 'true', ariaControls: null, behind: null, disabled: false,
};
const sessions = (options, over = {}) => ({
  text: 'Past sessions', selector: '[aria-label="Past sessions"]', tag: 'ul', role: 'listbox',
  options, value: null, disabled: false,
  behind: { text: '⟲ Prompt History', ariaControls: null }, ...over,
});

// ── refusals ────────────────────────────────────────────────────────────────

test('an option labelled with a time of day is not chosen — it reads differently every run', () => {
  const s = { options: [
    'Hello from cofisamplesess_179 · 1 run · 5:26:09 PM',
    'agents · 11:52 AM',
    'Deploy log — 3 min ago',
  ], value: null };
  assert.deepEqual(otherOptions(s), []);
});

test('a dropdown behind a menu nobody can open is not planned, and says why', () => {
  const notes = [];
  const beats = controlBeats({ selects: [sessions(['Sequence', 'Class'])], buttons: [] }, { notes });
  assert.equal(beats.some((b) => b.action === 'selectOption'), false);
  assert.ok(notes.some((n) => /behind a menu/.test(n) && /Past sessions/.test(n)), notes.join('\n'));
});

// ── the happy path ──────────────────────────────────────────────────────────

test('a dropdown inside an open menu opens the menu before every pick', () => {
  // Choosing an option closes a menu, so each pick reopens it.
  const beats = controlBeats({ selects: [sessions(['Sequence', 'Class'])], buttons: [toggle] }, {});
  const picks = beats.filter((b) => b.action === 'selectOption');
  assert.equal(picks.length, 2);
  for (const pick of picks) {
    const open = beats[beats.indexOf(pick) - 1];
    assert.equal(open.ensureExpanded, true, `${pick.id} reopens the menu first`);
    assert.equal(open.selector, '.cf-sessions > button');
    assert.equal(open.narration, false);
    assert.equal(pick.needs, open.id);
  }
});

test('durations, ratios and versions are still real options', () => {
  // Guard: the clock rule wants seconds or AM/PM, so a "1:30" target or a
  // "16:9" frame is not mistaken for a timestamp.
  const s = { options: ['1:30', '16:9', 'v1.2', 'Sequence'], value: null };
  assert.deepEqual(otherOptions(s), ['1:30', '16:9', 'v1.2', 'Sequence']);
});

test('a tour names the dropdown it would not plan in its notes', async () => {
  const { planTour } = await import('./plan.mjs');
  const probe = {
    ready: '#root', landmarks: [{ selector: 'main', tag: 'main', text: 'x' }],
    buttons: [], inputs: [], scrollables: [], selects: [sessions(['Sequence', 'Class'])],
  };
  const { notes } = planTour({ screens: [{ name: 'Home', kind: 'home', url: 'http://app.test/', digest: { title: 'H' }, probe }] });
  assert.ok(notes.some((n) => /behind a menu/.test(n) && /Past sessions/.test(n)), notes.join('\n'));
});
