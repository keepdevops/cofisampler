// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Screens whose clicks do not start at the front door.
 *
 * A screen reached by a LINK and then clicks — Setup (a link), then "Next step"
 * — records its clicks from Setup, not from the front door. The explorer says
 * so with `stepsFrom`. Capture used to replay every screen's clicks from the
 * front door, or from wherever the previous screen left the browser, so the
 * click landed on a page that does not have it.
 *
 *   node --test compute/plan/plan-origin.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planTour } from './plan.mjs';

const HOME = 'http://app.test/';
const SETUP = 'http://app.test/setup';
const HISTORY = 'http://app.test/history';

const probe = (name) => ({
  ready: '#root',
  landmarks: [{ selector: 'main', tag: 'main', text: name }],
  buttons: [], inputs: [], scrollables: [],
});
const home = { name: 'Home', kind: 'home', url: HOME, digest: { title: 'Home' }, probe: probe('Home') };
const setup = { name: 'Setup', kind: 'goto', url: SETUP, steps: [], probe: probe('Setup') };
const step2 = {
  name: 'Step 2', kind: 'deep', url: SETUP, stepsFrom: SETUP,
  steps: [{ selector: '#next', text: 'Next step' }], probe: probe('Step 2'),
};
const history = { name: 'History', kind: 'goto', url: HISTORY, steps: [], probe: probe('History') };
const q2 = {
  name: 'Q2', kind: 'tab', url: SETUP, stepsFrom: SETUP,
  steps: [{ selector: '#next', text: 'Next step' }, { selector: '#q2', text: 'Q2' }], probe: probe('Q2'),
};

/** The navigation beats planned for one screen, as [action, url-or-text]. */
const arrivalOf = (beats, chapter) => beats
  .filter((b) => b.chapter === chapter && ['goto', 'click', 'tabTo', 'selectOption'].includes(b.action))
  .map((b) => [b.action, b.action === 'goto' ? b.url : b.text]);

test('a screen found after another page is filmed from where its clicks start', () => {
  // Q2's clicks start on Setup, but History was filmed just before it. Picking
  // up "where the last screen left off" pressed Q2 on the History page.
  const { beats } = planTour({ screens: [home, setup, step2, history, q2], name: 'x', press: false });
  assert.deepEqual(arrivalOf(beats, 'Q2'), [['goto', SETUP], ['click', 'Next step'], ['click', 'Q2']]);
});

test('a screen right after the page its clicks start on just continues', () => {
  // Setup was just loaded, so Step 2 is one click on — reloading Setup first
  // would be a wasted beat. This is the case that always worked; keep it.
  const { beats } = planTour({ screens: [home, setup, step2], name: 'x', press: false });
  assert.deepEqual(arrivalOf(beats, 'Step 2'), [['click', 'Next step']]);
});

test('a screen whose clicks start elsewhere never goes back to the front door', () => {
  // Several card spokes make a tour non-sequential, so every branch is
  // replayed in full — and the front door has no "Next step" to press.
  const card = (n) => ({
    name: `Card ${n}`, kind: 'card', url: HOME, selector: `#c${n}`, text: `Card ${n}`,
    steps: [{ selector: `#c${n}`, text: `Card ${n}` }], probe: probe(`Card ${n}`),
  });
  const { beats } = planTour({ screens: [home, card(1), card(2), setup, step2], name: 'x', press: false });
  const nav = arrivalOf(beats, 'Step 2');
  assert.deepEqual(nav, [['goto', SETUP], ['click', 'Next step']], JSON.stringify(nav));
});

test('the reload to where the clicks start outweighs the clicks', () => {
  // fit drops the lightest beats first; keeping a click and dropping the
  // reload it depends on would press "Next step" on the wrong page.
  const { beats } = planTour({ screens: [home, setup, step2, history, q2], name: 'x', press: false });
  const go = beats.find((b) => b.chapter === 'Q2' && b.action === 'goto');
  const clicks = beats.filter((b) => b.chapter === 'Q2' && b.action === 'click');
  assert.ok(clicks.every((c) => go.weight > c.weight), `goto ${go.weight} vs clicks ${clicks.map((c) => c.weight)}`);
  assert.match(go.id, /-back-/, 'the arrival read-back finds beats by -to-/-back-');
});

test('the first screen after the front door, if its clicks start elsewhere, reloads that page first', () => {
  // No screen loads Setup before Step 2 — `tour --films howto` selects exactly
  // this — and "nothing replayed yet" means the browser is on the FRONT DOOR,
  // not on whatever page Step 2's clicks need. Read as "matches anything", it
  // pressed "Next step" on the front door, and the how-to film failed to capture.
  const { beats } = planTour({ screens: [home, step2], name: 'x', press: false });
  assert.deepEqual(arrivalOf(beats, 'Step 2'), [['goto', SETUP], ['click', 'Next step']]);
});

test('after a tab switch the replay position is unknown, so nothing continues from it', () => {
  // The tab branch marks the position unknown (null). Only "nothing replayed
  // yet" means the front door; an unknown position must reload.
  const tab = { name: 'Tab', kind: 'tab', url: HOME, selector: '#t', text: 'Tab', steps: [], probe: probe('Tab') };
  const { beats } = planTour({ screens: [home, tab, step2], name: 'x', press: false });
  assert.deepEqual(arrivalOf(beats, 'Step 2'), [['goto', SETUP], ['click', 'Next step']]);
});
