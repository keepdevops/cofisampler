// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Who speaks each line.
 *
 * Pure by design — the role→engine decision is what a published video
 * sounds like, so it is asserted from plain values rather than from a
 * render. Same reasoning as compute/plan/fit.mjs and compute/plan/refusals.mjs.
 *
 *   node --test compute/writing/cast.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveCast, speakerFor, planSpeakers, collapseCast, castSummary, isMixed } from './cast.mjs';

const NARRATION = {
  provider: 'local',
  voice: 'af_heart',
  cast: {
    customer: { provider: 'say', voice: 'Daniel' },
    expert: { voice: 'am_michael' },
  },
};

test('a profile with no cast resolves to the voice it already had', () => {
  // The whole feature is additive: an existing profile must produce exactly
  // the speaker it produces today, and a cast of zero.
  const cast = resolveCast({ provider: 'local', voice: 'af_heart' });
  assert.deepEqual(cast.fallback, { provider: 'local', voice: 'af_heart' });
  assert.equal(cast.size, 0);
});

test('a cast member may omit its provider and inherit the profile default', () => {
  // Repeating provider: 'local' on every member invites the two lines to
  // drift apart, and the common case is two voices from one engine.
  const cast = resolveCast(NARRATION);
  assert.deepEqual(cast.roles.get('expert'), { provider: 'local', voice: 'am_michael' });
});

test('a cast member may name its own engine', () => {
  const cast = resolveCast(NARRATION);
  assert.deepEqual(cast.roles.get('customer'), { provider: 'say', voice: 'Daniel' });
});

test('a cue with no role speaks in the profile voice', () => {
  const cast = resolveCast(NARRATION);
  assert.deepEqual(speakerFor({ id: '01-open', voice: null }, cast),
    { provider: 'local', voice: 'af_heart' });
});

test('a cue naming a role speaks in that role', () => {
  const cast = resolveCast(NARRATION);
  assert.deepEqual(speakerFor({ id: '30-ask', voice: 'customer' }, cast),
    { provider: 'say', voice: 'Daniel' });
});

test('an unknown role is refused, naming the beat and the roles that exist', () => {
  // Never narrated by the default: a silently substituted voice on a public
  // render is what compute/tts refuses everywhere else.
  const cast = resolveCast(NARRATION);
  assert.throws(() => speakerFor({ id: '30-ask', voice: 'custmer' }, cast),
    /30-ask.*"custmer".*customer, expert/s);
});

test('a role named on a profile with no cast at all says so', () => {
  // The message must not read "roles that exist: " with nothing after it.
  const cast = resolveCast({ provider: 'local', voice: 'af_heart' });
  assert.throws(() => speakerFor({ id: '30-ask', voice: 'customer' }, cast),
    /no cast/);
});

test('every cue is given a speaker, and an unknown role fails the whole run', () => {
  // Fails BEFORE anything is synthesised: a run that is going to fail should
  // fail having written nothing, the same invariant the provider resolution
  // in narrate.mjs already keeps for a missing API key.
  const cast = resolveCast({ provider: 'local', voice: 'af_heart',
    cast: { customer: { provider: 'say', voice: 'Daniel' } } });
  const cues = [
    { id: '01-open', text: 'Meet Ledgerly', voice: null },
    { id: '30-ask', text: 'Can it read my Postgres?', voice: 'customer' },
  ];
  assert.deepEqual(planSpeakers(cues, cast).map((p) => p.speaker), [
    { provider: 'local', voice: 'af_heart' },
    { provider: 'say', voice: 'Daniel' },
  ]);
  assert.throws(() => planSpeakers([{ id: '99-out', text: 'bye', voice: 'ghost' }], cast),
    /99-out/);
});

test('collapsing maps the fallback and every role to one speaker', () => {
  const one = { provider: 'say', voice: 'Samantha' };
  const flat = collapseCast(resolveCast(NARRATION), one);
  assert.deepEqual(flat.fallback, one);
  assert.deepEqual(flat.roles.get('customer'), one);
  assert.deepEqual(flat.roles.get('expert'), one);
});

test('the summary names every distinct speaker for the log line', () => {
  assert.equal(castSummary(resolveCast(NARRATION)),
    'local/af_heart + say/Daniel + local/am_michael');
});

test('one speaker is not a mix, two are', () => {
  // This is the gate on per-clip levelling: a single-voice run must keep
  // exactly today's audio.
  const one = { provider: 'local', voice: 'af_heart' };
  assert.equal(isMixed([one, { ...one }]), false);
  assert.equal(isMixed([one, { provider: 'say', voice: 'Daniel' }]), true);
});
