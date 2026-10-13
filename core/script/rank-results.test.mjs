// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreLine, rankBeats, rankContext } from './rank.mjs';

// A beat that waits for a result may only claim what its take showed. The
// outcome-verb list (claims.mjs) leaked three lines from one Qwen2.5-14B run
// over the 2:00 Cofiswarm take, each wrong in a way the list cannot name:
//
//   82-result    "Agent swarm is ready to respond to prompts."  — filmed nothing
//   82-asked     "Swarm responds with a detailed system design." — filmed only
//                a "Swarm not running" banner DISAPPEARING
//   83-result-2  "Agent swarm is now shut down."                 — filmed nothing
//
// Phrasing is unbounded; what the take showed is not. Effects below are the
// real ones from that take.

const TAKE = {
  '82-do': null,
  '82-result': null,
  '82-ask': { appeared: { items: ['Hello from cofisample', 'Swarm not running — open CONFIGURE and launch the swarm.'] } },
  '82-asked': { disappeared: { items: ['Swarm not running — open CONFIGURE and launch the swarm.'] } },
  '83-do-2': null,
  '83-result-2': null,
  '81-result': {
    appeared: { items: ['Phi-3-mini-4k-instruct-q4'] },
    disappeared: { items: ['gemma-2-2b-it-Q4_K_M-synthesis'] },
    states: { 'Agent model': 'gemma-2-2b-it→Phi-3-mini-4k-instruct-q4' },
  },
  'online': { appeared: { items: ['✓ Swarm online'] }, states: { 'Workspace Prompt': '○ OFFLINE→↻ LIVE' } },
};
const PLAN = [{ id: '82-ask', target: 'Hello from cofisample' }, { id: '82-do', target: '🚀 Launch Agent Swarm' }];
const waits = (id, needs) => ({ id, action: 'awaitResult', needs, caption: 'And here is the result.' });
const ctx = (beat) => rankContext(beat, { effects: TAKE, plan: PLAN });
const refused = (beat, line) => scoreLine('narration', line, ctx(beat)).refused;
const finished = (beat, line) => rankBeats([beat], [{ ...beat, narration: line }], new Map(), ctx).beats[0];

// ── refusals ────────────────────────────────────────────────────────────────

test('a result beat whose take showed nothing is silent, not its caption', () => {
  // "And here is the result." over nothing is a claim too.
  for (const [beat, line] of [
    [waits('82-result', '82-do'), 'Agent swarm is ready to respond to prompts.'],
    [waits('83-result-2', '83-do-2'), 'Agent swarm is now shut down.'],
  ]) {
    assert.equal(refused(beat, line), true, line);
    assert.equal(finished(beat, line).narration, false, beat.id);
  }
});

test('what disappeared is not a result to describe', () => {
  // 82-asked: the only thing filmed was a banner going away.
  const beat = waits('82-asked', '82-ask');
  assert.equal(refused(beat, 'Swarm responds with a detailed system design.'), true);
  assert.equal(finished(beat, 'Swarm responds with a detailed system design.').narration, false);
});

test('a result line must name something the result showed', () => {
  const beat = waits('online', '82-do');
  assert.equal(refused(beat, 'The model replies in detail.'), true);
});

test("the press's own label does not count as the result", () => {
  // Naming what was pressed is not describing what came of it.
  const beat = waits('online', '82-do');
  assert.equal(refused(beat, 'Launch Agent Swarm complete.'), true);
});

// ── what must keep working ─────────────────────────────────────────────────

test('a result line naming what the result showed is spoken', () => {
  assert.equal(refused(waits('online', '82-do'), 'Agent swarm is now online.'), false);
  assert.equal(refused(waits('81-result', '81-do'), 'The agent now runs Phi-3 mini.'), false);
});

test('beats that do not wait for a result are not judged this way', () => {
  const press = { id: '82-do', action: 'click', caption: 'Launch' };
  assert.equal(refused(press, 'Launch the agent swarm to process requests.'), false);
});

test('without a take there is nothing to hold a result line to', () => {
  const beat = waits('82-result', '82-do');
  assert.equal(scoreLine('narration', 'Agent swarm is ready.', rankContext(beat, {})).refused, false);
});

test('when the wait itself changed nothing, the result is the one its press showed', () => {
  // A fast result lands on the press: "Swarm online" while Launch was pressed,
  // and nothing new during the wait (rank-claims.test.mjs pins the same case).
  // 82-asked is the other side: its wait recorded a change, so the press's own
  // reaction — the prompt failing — is not its result.
  const effects = { '82-do': { appeared: { items: ['✓ Swarm online'] } }, '82-result': null };
  const beat = waits('82-result', '82-do');
  assert.equal(scoreLine('narration', 'Agent swarm is now online.', rankContext(beat, { effects, plan: PLAN })).refused, false);
});
