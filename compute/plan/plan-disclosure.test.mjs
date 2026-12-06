// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openerFor } from './plan-disclosure.mjs';
import { planTour } from './plan.mjs';
import { validateBeats } from '../../data/beats-validate.mjs';

// A press planned against a control inside an OPEN menu, with nothing to open
// it. The explorer probed the Workspace Prompt screen with the ⟲ Prompt History
// dropdown open, so `button.cf-sessions__item` was on the page and was planned
// as 83-do-2. In capture the menu was closed — and a `-back-` reload had been
// planned in front of it, which closes any menu anyway — so the beat failed
// with "nothing matches button.cf-sessions__item" and exit 1.

const OPENER_TEXT = '⟲ Prompt History 3';
const opener = (over = {}) => ({
  text: OPENER_TEXT, selector: '.cf-sessions > button', tag: 'button',
  ariaExpanded: 'true', ariaControls: null, behind: null, disabled: false, ...over,
});
const item = (text, over = {}) => ({
  text, selector: 'button.cf-sessions__item', tag: 'button',
  ariaExpanded: null, ariaControls: null,
  behind: { text: OPENER_TEXT, ariaControls: null }, disabled: false, ...over,
});
const estimate = item('Give me an estimate for repairing and replacing …');

// ── refusals ────────────────────────────────────────────────────────────────

test('a control behind a menu is not pressed when nothing probed opens that menu', () => {
  const v = openerFor(estimate, [estimate]);
  assert.equal(v.opener, null);
  assert.match(v.refused, /behind a menu/);
  assert.match(v.refused, /Prompt History/);
});

test('a closed disclosure is not the opener of a menu that was open when probed', () => {
  // Same label, but aria-expanded="false" is some OTHER disclosure: the one that
  // opened this menu was open at the moment of the probe, by definition.
  const v = openerFor(estimate, [opener({ ariaExpanded: 'false' }), estimate]);
  assert.equal(v.opener, null);
  assert.match(v.refused, /behind a menu/);
});

test('a control behind a menu is not pressed when two open controls could be its opener', () => {
  // A guess presses the wrong one half the time, and the wrong toggle CLOSES
  // whatever it opened. Ambiguity is a refusal, not a coin toss.
  const v = openerFor(estimate, [opener(), opener({ selector: '#other' }), estimate]);
  assert.equal(v.opener, null);
  assert.match(v.refused, /2 open controls/);
});

test('a control behind a menu is not pressed when its opener is refused', () => {
  // The menu's contents inherit the opener's verdict: pressing a refused
  // control to reach a permitted one is pressing the refused control.
  const v = openerFor(estimate, [opener(), estimate], { refuse: ['prompt history'] });
  assert.equal(v.opener, null);
  assert.match(v.refused, /Prompt History/);
});

test('a disabled opener cannot open the menu', () => {
  const v = openerFor(estimate, [opener({ disabled: true }), estimate]);
  assert.equal(v.opener, null);
  assert.match(v.refused, /cannot be pressed/);
});

test('aria-controls names the opener when the labels disagree', () => {
  const linked = item('Rename', { behind: { text: 'Actions ▾', ariaControls: 'menu-7' } });
  const button = opener({ text: '⋯', ariaControls: 'menu-7' });
  assert.equal(openerFor(linked, [button, linked]).opener, button);
});

test('a control in plain view needs no opener', () => {
  // Guard, not new behaviour: it passes before the feature exists, and pins
  // that the rule never touches the overwhelmingly common case.
  const plain = { text: 'Run', selector: '#run', behind: null };
  assert.deepEqual(openerFor(plain, [plain]), { opener: null });
});

// ── the plan ────────────────────────────────────────────────────────────────

const workspace = (buttons) => ({
  name: 'Workspace Prompt',
  kind: 'goto',
  url: 'http://app.test/?layout=coordinator',
  digest: { title: 'Workspace Prompt' },
  probe: { ready: '#root', landmarks: [{ selector: 'main', tag: 'main', text: 'x' }],
    buttons, inputs: [], scrollables: [] },
});
const home = { ...workspace([]), name: 'Home', kind: 'home', url: 'http://app.test/' };

test('a press inside an open menu is preceded by the press that opens it', () => {
  // 83-do-2, as planned: see the comment at the top of this file.
  const { beats } = planTour({ screens: [home, workspace([opener(), estimate])] });
  const at = beats.findIndex((b) => b.action === 'click' && b.text === estimate.text);
  assert.ok(at > 0, 'the session item is still planned');
  const open = beats[at - 1];
  assert.equal(open.action, 'click');
  assert.equal(open.selector, '.cf-sessions > button');
  assert.equal(beats[at].needs, open.id, 'fit must drop the item with its opener');
  // Open, never toggle: if the menu is already open, pressing it closes it.
  assert.equal(open.ensureExpanded, true);
  assert.equal(open.narration, false);
});

test('every reload is followed by reopening the menu', () => {
  // `returnBetween` reloads between siblings, and a reload closes every menu.
  const second = item('What is the weather in Lisbon?');
  const { beats } = planTour({ screens: [home, workspace([estimate, second])] .map((s, i) =>
    (i ? { ...s, probe: { ...s.probe, buttons: [opener(), estimate, second] } } : s)) });
  const items = beats.filter((b) => b.selector === 'button.cf-sessions__item' && b.action === 'click');
  assert.equal(items.length, 2);
  for (const press of items) {
    const before = beats[beats.indexOf(press) - 1];
    assert.equal(before.ensureExpanded, true, `${press.id} must reopen the menu first`);
    assert.equal(press.needs, before.id);
  }
});

test('a control behind a menu nobody can open is named in the notes, not filmed', () => {
  const { beats, notes } = planTour({ screens: [home, workspace([estimate])] });
  assert.equal(beats.some((b) => b.selector === 'button.cf-sessions__item'), false);
  assert.ok(notes.some((n) => /behind a menu/.test(n) && n.includes('Give me an estimate')),
    notes.join('\n'));
});

test('the opener beat the planner writes is one capture understands', () => {
  // A field the schema does not declare "does nothing" as far as doctor knows,
  // and doctor says so on every tour that crosses a menu.
  const { beats } = planTour({ screens: [home, workspace([opener(), estimate])] });
  const open = beats.find((b) => b.ensureExpanded);
  const { problems, warnings } = validateBeats({ video: { url: 'http://app.test/' }, beats: [open] });
  assert.deepEqual(problems, []);
  assert.deepEqual(warnings.filter((w) => w.includes('ensureExpanded')), []);
});
