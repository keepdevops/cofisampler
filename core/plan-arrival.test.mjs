// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planTour } from './plan.mjs';
import { fitToTarget } from './fit.mjs';

// Every beat that only works on a screen depends on the beat that brings that
// screen up. A tour of the Cofiswarm workbench cut to 1:00 dropped the two
// beats that open the 📊 Live Statistics tab (40-to-3-1, 40-to-3-2) and kept
//
//   83-ask   type into [aria-label="Search agents"]
//   83-read  scroll div.cf-agents
//
// because neither said it needed them: the type beat only chained to an
// earlier PRESS on its screen, and there was none — 🚀 Launch Agent Swarm had
// been pressed on the screen before. Both waited out their timeouts on the
// Session tab, and the build exited 1.

const HOME = 'http://app.test/';
const WS = 'http://app.test/?layout=coordinator';
const launch = { text: '🚀 Launch Agent Swarm', selector: '#launch', disabled: false };
const workProbe = (extra = {}) => ({
  ready: '#root', landmarks: [{ selector: 'main', tag: 'main', text: 'x' }],
  buttons: [launch],
  inputs: [{ selector: '[aria-label="Search agents"]', tag: 'input', type: 'text', placeholder: 'Search agents' }],
  scrollables: [{ selector: 'div.cf-agents' }],
  ...extra,
});
const home = { name: 'Home', kind: 'home', url: HOME, digest: { title: 'Home' },
  probe: { ready: '#root', landmarks: [{ selector: 'main', tag: 'main', text: 'x' }],
    buttons: [{ text: 'Workspace Prompt', selector: '#ws', disabled: false }], inputs: [], scrollables: [] } };
const workspace = { name: 'Workspace', kind: 'deep', url: WS, digest: { title: 'Workspace' },
  steps: [{ selector: '#ws', text: 'Workspace Prompt' }], probe: workProbe() };
const stats = { name: 'Live Statistics', kind: 'deep', url: WS, digest: { title: 'Stats' },
  steps: [{ selector: '#ws', text: 'Workspace Prompt' }, { selector: 'button.cf-tab', text: '📊 Live Statistics' }],
  probe: workProbe() };

const plan = () => planTour({ screens: [home, workspace, stats] });
const onStats = (beats, action) => beats.filter((b) => b.chapter === 'Live Statistics' && b.action === action);
const arrivalOf = (beats) => [...beats].reverse()
  .find((b) => b.chapter === 'Live Statistics' && /-to-/.test(b.id) && b.action === 'click');

// ── refusals: fit must not keep a beat whose screen it cut ──────────────────

test('typing on a screen with no press before it depends on the beat that arrives there', () => {
  const { beats } = plan();
  const [typed] = onStats(beats, 'type');
  assert.ok(typed, 'the Live Statistics screen gets a type beat');
  assert.equal(typed.needs, arrivalOf(beats).id);
});

test('the read-through scroll depends on the beat that arrives at its screen', () => {
  const { beats } = plan();
  const read = beats.find((b) => b.chapter === 'Live Statistics' && /-read$/.test(b.id));
  assert.ok(read, 'the Live Statistics screen gets a read beat');
  assert.equal(read.needs, arrivalOf(beats).id);
});

test('when fit cuts the way to a screen, nothing filmed on that screen survives', () => {
  // The 83-ask failure end to end: shorten until the tab's arrival goes, then
  // check that no beat anchored to that screen is left behind.
  const { beats } = plan();
  const arrival = arrivalOf(beats);
  for (const target of [20, 25, 30, 35, 40, 45]) {
    const kept = fitToTarget({ beats, pacing: { settle: 0.45 }, target }).beats;
    if (kept.some((b) => b.id === arrival.id)) continue;
    const orphans = kept.filter((b) => b.chapter === 'Live Statistics' && b.action !== 'goto');
    assert.deepEqual(orphans.map((b) => b.id), [], `at ${target}s the tab is never opened`);
  }
});

// ── the happy path ──────────────────────────────────────────────────────────

test('typing after a press on the same screen still chains to that press', () => {
  // The existing rule — a prompt typed after Launch needs Launch — is kept.
  const { beats } = plan();
  const typed = beats.find((b) => b.chapter === 'Workspace' && b.action === 'type');
  const press = beats.find((b) => b.chapter === 'Workspace' && b.selector === '#launch');
  assert.equal(typed.needs, press.id);
});

test('the read-through scroll comes before the presses that can leave its screen', () => {
  // 2:00 Cofiswarm take: 83-read scrolled div.cf-agents on Live Statistics
  // AFTER 83-do pressed "+ New Prompt", which leaves that tab — "never became
  // visible", build exit 1. A survey of a screen is filmed while it is there.
  const newPrompt = { text: '+ New Prompt', selector: '#new-prompt', disabled: false };
  const screen = { ...stats, probe: workProbe({ buttons: [launch, newPrompt] }) };
  const { beats } = planTour({ screens: [home, workspace, screen] });
  const read = beats.findIndex((b) => b.chapter === 'Live Statistics' && /-read$/.test(b.id));
  const press = beats.findIndex((b) => b.chapter === 'Live Statistics' && b.selector === '#new-prompt');
  assert.ok(read >= 0 && press >= 0, 'both are planned');
  assert.ok(read < press, `read (${read}) must come before the press (${press})`);
});
