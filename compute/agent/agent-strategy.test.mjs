// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What the agent tries next when a lap learned nothing.
 *
 * Everything valuable here is about restraint. The ladder exists so the loop
 * does not spend three laps repeating one tour — but an agent that can rewrite
 * its own instructions is one bad rung away from pressing something the operator
 * forbade, so most of these tests are about what it will NOT change.
 *
 *   node --test compute/agent/agent-strategy.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  adapt, describe, SCREENS_STEP, SCREENS_CEILING, SETTLE_CEILING, DROPPED_CROWDED,
} from './agent-strategy.mjs';
import { DEFAULT_MAX_SCREENS } from '../explore/explore.mjs';

/** A lap that found nothing it did not already know. */
const STALLED = { screens: 3, newScreens: 0, flows: 0, payoffs: 0 };
/** A lap that reached further. */
const PROGRESS = { screens: 5, newScreens: 2, flows: 1, payoffs: 1 };

test('a lap that learned nothing follows the app forward first', () => {
  const step = adapt({ url: 'http://x' }, STALLED);
  assert.equal(step.flag, 'deep');
  assert.equal(step.to, true);
  assert.equal(step.flags.deep, true);
  assert.equal(step.flags.url, 'http://x', 'and carries the rest of the flags through');
});

test('a planned wire is progress — the ladder does not then flip --deep', () => {
  assert.equal(adapt({}, { ...STALLED, wires: 1 }), null);
  assert.equal(adapt({}, { ...STALLED, models: 1 }), null);
});

test('a lap that got somewhere changes nothing', () => {
  // The ladder is a response to a stall. A lap finding two new screens is
  // working, and moving its flags would throw away the reason it worked.
  assert.equal(adapt({}, PROGRESS), null);
});

test('the ladder climbs in order of cost, one rung per lap', () => {
  // deep costs nothing; settling longer costs wall-clock on every screen; more
  // screens costs page loads against someone's live application.
  const seen = [];
  let flags = {};
  const adapted = new Set();
  for (let i = 0; i < 6; i += 1) {
    const step = adapt(flags, STALLED, { adapted });
    if (!step) break;
    seen.push(step.flag);
    adapted.add(step.flag);
    flags = step.flags;
  }
  assert.deepEqual(seen, ['deep', 'settle', 'max-screens']);
});

test('the ladder never reaches for a model on its own', () => {
  // --llm-explore is the most effective answer to a stalled walk and is
  // deliberately not on the ladder: it sends the screens of the operator's app
  // to a vendor and spends their money. compute/llm/index.mjs exists so that cannot
  // happen by accident, and a score is not consent.
  const adapted = new Set();
  let flags = {};
  for (let i = 0; i < 6; i += 1) {
    const step = adapt(flags, STALLED, { adapted });
    if (!step) break;
    assert.notEqual(step.flag, 'llm-explore');
    assert.notEqual(step.flag, 'llm-path');
    assert.notEqual(step.flag, 'llm');
    adapted.add(step.flag);
    flags = step.flags;
  }
  assert.equal(flags['llm-explore'], undefined);
});

test('a flag the operator typed is never moved', () => {
  // --no-press means they do not want anything pressed on their app. An agent
  // that "learned" past a typed flag is doing the thing the flag forbade.
  const step = adapt({ deep: true, 'llm-explore': true }, STALLED, {
    locked: ['deep', 'llm-explore', 'settle', 'max-screens'],
  });
  assert.equal(step, null, 'with every rung locked there is nothing left to try');
});

test('a rung with nothing left to give is skipped, not stuck', () => {
  // deep is already on, so the ladder moves past it rather than reporting a
  // change that changes nothing.
  const step = adapt({ deep: true }, STALLED);
  assert.equal(step.flag, 'settle');
});

test('the screen budget is raised by a step and never past the ceiling', () => {
  const adapted = new Set(['deep', 'settle']);
  const step = adapt({}, STALLED, { adapted });
  assert.equal(step.flag, 'max-screens');
  assert.equal(step.to, DEFAULT_MAX_SCREENS + SCREENS_STEP);

  const atCeiling = adapt({ 'max-screens': SCREENS_CEILING }, STALLED, { adapted });
  assert.equal(atCeiling, null, 'every screen is a page load against a real app');
});

test('settling longer stops at the ceiling too', () => {
  const adapted = new Set(['deep']);
  const step = adapt({ settle: SETTLE_CEILING }, STALLED, { adapted });
  assert.notEqual(step?.flag, 'settle');
});

test('a lap whose beats were dropped plans fewer screens, not more', () => {
  // Not a stall — this lap did too much. fit cut beats to reach --target, so the
  // video is a cut of a plan that never fitted.
  const step = adapt({}, { screens: 9, newScreens: 2, dropped: DROPPED_CROWDED });
  assert.equal(step.flag, 'max-screens');
  assert.equal(step.to, DEFAULT_MAX_SCREENS - SCREENS_STEP);
});

test('the screen budget cannot be raised and then lowered in one run', () => {
  // Otherwise a stalled lap widens it, a crowded lap narrows it, and the
  // operator watches the number tug back and forth learning nothing.
  const adapted = new Set(['deep', 'settle']);
  const wider = adapt({}, STALLED, { adapted });
  assert.equal(wider.flag, 'max-screens');
  adapted.add(wider.flag);
  assert.equal(adapt(wider.flags, { dropped: 9 }, { adapted }), null);
});

test('nothing consequential is on the ladder', () => {
  // No rung may reach --force (overwriting a hand-fitted profile), --refuse
  // (what cofisample will not press), or --no-press. The ladder widens what
  // cofisample NOTICES; what it will DO is not negotiable by a score.
  const forbidden = ['force', 'refuse', 'no-press', 'allow', 'allow-click'];
  const adapted = new Set();
  let flags = { dropped: 0 };
  for (let i = 0; i < 12; i += 1) {
    const step = adapt(flags, { ...STALLED, dropped: 9 }, { adapted });
    if (!step) break;
    assert.ok(!forbidden.includes(step.flag), `the ladder must never touch --${step.flag}`);
    adapted.add(step.flag);
    flags = step.flags;
  }
});

test('a change explains itself', () => {
  const line = describe(adapt({}, STALLED));
  assert.match(line, /--deep/);
  assert.match(line, /front door/, 'and says why, so an operator can disagree with it');
  assert.equal(describe(null), null);
});
