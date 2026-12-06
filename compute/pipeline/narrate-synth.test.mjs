// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * synthesizeAll's one job is routing: a job for the customer's engine must
 * reach that engine, with that job's own voice, and never leak into another
 * engine's batch. Get the grouping wrong and the failure is a line spoken in
 * the wrong voice — audible, but nothing downstream checks for it, because
 * every stage after this one trusts the clip on disk was made correctly.
 *
 *   node --test compute/pipeline/narrate-synth.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { synthesizeAll } from './narrate-synth.mjs';

/** A provider that batches — like local.mjs (Kokoro). */
function fakeBatchProvider() {
  const calls = [];
  return {
    calls,
    async synthesizeBatch(jobs, opts) { calls.push({ jobs, opts }); },
  };
}

/** A provider with no batch entry point — like say or a cloud engine. */
function fakeLineProvider() {
  const calls = [];
  return {
    calls,
    async synthesize(job) { calls.push(job); },
  };
}

test('a batching provider gets one call holding every one of its jobs', async () => {
  const local = fakeBatchProvider();
  const providers = new Map([['local', local]]);
  const jobs = [
    { cue: { id: '01', text: 'Meet Ledgerly' }, speaker: { provider: 'local', voice: 'af_heart' }, rawPath: 'a.wav' },
    { cue: { id: '02', text: 'Can it read my Postgres?' }, speaker: { provider: 'local', voice: 'am_michael' }, rawPath: 'b.wav' },
  ];
  await synthesizeAll(providers, jobs, { rate: 170 });

  assert.equal(local.calls.length, 1, 'one synthesizeBatch call, not one per job');
  assert.equal(local.calls[0].jobs.length, 2);
  assert.deepEqual(local.calls[0].jobs.map((j) => j.voice), ['af_heart', 'am_michael']);
});

test('a non-batching provider gets one synthesize call per job, each with its own voice', async () => {
  const say = fakeLineProvider();
  const providers = new Map([['say', say]]);
  const jobs = [
    { cue: { id: '01', text: 'Hello' }, speaker: { provider: 'say', voice: 'Daniel' }, rawPath: 'a.wav' },
    { cue: { id: '02', text: 'Goodbye' }, speaker: { provider: 'say', voice: 'Samantha' }, rawPath: 'b.wav' },
  ];
  await synthesizeAll(providers, jobs, { rate: 170 });

  assert.equal(say.calls.length, 2);
  assert.equal(say.calls[0].voice, 'Daniel');
  assert.equal(say.calls[1].voice, 'Samantha');
});

test('two engines in one run each receive exactly their own jobs, nothing of the other\'s', async () => {
  const local = fakeBatchProvider();
  const say = fakeLineProvider();
  const providers = new Map([['local', local], ['say', say]]);
  const jobs = [
    { cue: { id: '01-open', text: 'Meet Ledgerly' }, speaker: { provider: 'local', voice: 'af_heart' }, rawPath: 'a.wav' },
    { cue: { id: '30-ask', text: 'Can it read my Postgres?' }, speaker: { provider: 'say', voice: 'Daniel' }, rawPath: 'b.wav' },
    { cue: { id: '40-close', text: 'Try it free' }, speaker: { provider: 'local', voice: 'af_heart' }, rawPath: 'c.wav' },
  ];
  await synthesizeAll(providers, jobs, { rate: 170 });

  assert.equal(local.calls.length, 1);
  assert.deepEqual(local.calls[0].jobs.map((j) => j.outPath), ['a.wav', 'c.wav']);
  assert.equal(say.calls.length, 1);
  assert.equal(say.calls[0].outPath, 'b.wav');
});

test('a batching call carries the group\'s own voice as its request-level default', async () => {
  const local = fakeBatchProvider();
  const providers = new Map([['local', local]]);
  const jobs = [
    { cue: { id: '01', text: 'Meet Ledgerly' }, speaker: { provider: 'local', voice: 'af_bella' }, rawPath: 'a.wav' },
  ];
  await synthesizeAll(providers, jobs, { rate: 170, voice: 'af_heart' });

  // The run's own default ('af_heart') must not leak into the batch call as
  // the request-level voice — the group's own voice does, so a bad name in
  // this cast member's own line names itself, not the run's fallback voice.
  assert.equal(local.calls[0].opts.voice, 'af_bella');
});
