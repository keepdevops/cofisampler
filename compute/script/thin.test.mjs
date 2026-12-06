// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { thinLines, retryThin } from './thin.mjs';
import { write } from './cloud.mjs';
import { scoreLine } from './rank.mjs';

// The mirror of the over-budget retry. Under --tone benefit, with 28 words of
// room on each press and an example line to copy, Qwen2.5-14B still wrote
// "Launch the agent swarm to start processing." — six words. A general brief
// did not move it; a direct, per-line request is what a model that size
// follows. Only under a pitch: plain narration is meant to be terse.

const room = { a: 28, b: 28, c: 8, d: 28, e: 28 };
const beats = [
  { id: 'a', action: 'click', caption: 'Launch', narration: 'Launch the agent swarm to start processing.' },
  { id: 'b', action: 'click', caption: 'Edit', narration: 'Edit the settings for this agent, so memory stays inside the budget and a launch is never blocked.' },
  { id: 'c', action: 'click', caption: 'Go', narration: 'Go.' },
  { id: 'd', action: 'click', caption: 'Quiet', narration: false },
  { id: 'e', action: 'click', caption: 'Caption only' },
];
const planFor = (list) => list.map((b) => ({ id: b.id, action: b.action, words: room[b.id] }));
const spy = (lines) => {
  const calls = [];
  return { calls, writer: { name: 'spy', write: async (ctx) => { calls.push(ctx); return { lines }; } } };
};

// ── refusals ────────────────────────────────────────────────────────────────

test('without a pitch, short lines are left alone — no second call', async () => {
  const { calls, writer } = spy([]);
  const out = await retryThin(writer, beats, room, { style: null }, { planFor });
  assert.equal(calls.length, 0);
  assert.equal(out.beats, beats);
});

test('a silent beat, a caption-only beat, and a beat with little room are not asked to grow', () => {
  assert.deepEqual(thinLines(beats, room).map((b) => b.id), ['a']);
});

test('a longer rewrite that runs over its budget is not taken', async () => {
  const long = Array.from({ length: 30 }, () => 'word').join(' ');
  const { writer } = spy([{ id: 'a', narration: long }]);
  const out = await retryThin(writer, beats, room, { style: 'benefit brief' }, { planFor });
  assert.equal(out.beats[0].narration, beats[0].narration);
  assert.ok(out.notes.some((n) => /over its budget/.test(n)), out.notes.join('\n'));
});

test('a rewrite that is no longer is not taken', async () => {
  const { writer } = spy([{ id: 'a', narration: 'Launch the swarm.' }]);
  const out = await retryThin(writer, beats, room, { style: 'benefit brief' }, { planFor });
  assert.equal(out.beats[0].narration, beats[0].narration);
});

test('a failed second pass leaves the first lines standing, and says so', async () => {
  const writer = { name: 'x', write: async () => { throw new Error('server went away'); } };
  const out = await retryThin(writer, beats, room, { style: 'benefit brief' }, { planFor });
  assert.equal(out.beats, beats);
  assert.match(out.notes.join('\n'), /server went away/);
});

// ── the happy path ──────────────────────────────────────────────────────────

test('under a pitch, a thin line is asked again — that beat only — and the longer line is taken', async () => {
  const longer = 'Launch the agent swarm, and every agent picks up its share of the work in parallel.';
  const { calls, writer } = spy([{ id: 'a', narration: longer }]);
  const out = await retryThin(writer, beats, room, { style: 'benefit brief' }, { planFor });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].retry, 'longer');
  assert.deepEqual(calls[0].plan.map((p) => p.id), ['a']);
  assert.equal(out.beats[0].narration, longer);
  assert.equal(out.changed, 1);
});

test('the writer is told to fill the room, not to shorten', async () => {
  const seen = [];
  const engine = { name: 'fake', complete: async (o) => { seen.push(o); return { lines: [] }; } };
  await write({ engine, plan: [{ id: 'a', action: 'click', words: 28 }], name: 'X', retry: 'longer' });
  assert.match(seen[0].prompt, /used too little of their room/);
  assert.doesNotMatch(seen[0].prompt, /fewer words/);
});

test('under a pitch, a line that uses its room outscores an equally grounded short one', () => {
  const ctx = { words: 28, evidence: new Set(['swarm', 'launch']), pitch: true };
  const short = scoreLine('narration', 'Launch the swarm.', ctx).score;
  const full = scoreLine('narration', 'Launch the swarm, and every agent picks up its share of the work in parallel.', ctx).score;
  assert.ok(full > short, `${full} > ${short}`);
  const plain = { ...ctx, pitch: false };
  assert.equal(scoreLine('narration', 'Launch the swarm.', plain).score,
    scoreLine('narration', 'Launch the swarm, and every agent picks up its share of the work in parallel.', plain).score,
    'without a pitch, length earns nothing');
});

test('"uses its room" and "thin" are one line, not two', async () => {
  // Live: the longer pass returned 8–13 words of 28, which cleared thin but not
  // the old half-room point, so every rewrite tied and the six-word line stayed.
  const { THIN } = await import('./thin.mjs');
  const ctx = { words: 28, evidence: new Set(['swarm']), pitch: true };
  const atLine = Array.from({ length: Math.ceil(28 * THIN) }, () => 'swarm').join(' ');
  const below = Array.from({ length: Math.ceil(28 * THIN) - 1 }, () => 'swarm').join(' ');
  assert.ok(scoreLine('narration', atLine, ctx).breakdown.some((b) => b.check === 'room'));
  assert.ok(!scoreLine('narration', below, ctx).breakdown.some((b) => b.check === 'room'));
});
