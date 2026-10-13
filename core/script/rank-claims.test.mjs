// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreLine, rankBeats, rankContext } from './rank.mjs';

// Two lines the local writer (qwen2.5-coder-7b) offered for the Cofiswarm take,
// both passing every check that existed, both wrong:
//
//   81-result  "Settings updated successfully."  — the take filmed NO change
//   81-do      "Edit 'qwen2.5-coder-7b-instruct-q4_k_m' settings."
//
// The first is grounded (the screen says "Settings"), and invents the outcome.
// The second reads a GGUF file name aloud because the dialog shows it.
//
// The first version of the outcome rule refused a claim only where the take
// filmed NO change. The next live run wrote "The configuration changes have
// been applied." for 81-result — whose press had filmed a change: the Edit
// dialog opening. Nothing was applied. So a claimed outcome now has to be in
// what was filmed, not merely accompanied by some change. `filmed` replaced the
// boolean `unchanged` in these tests for that reason.

const ev = (...w) => new Set(w);

// ── refusals ────────────────────────────────────────────────────────────────

test('a line announcing a result is refused on a beat the take filmed no change for', () => {
  for (const t of ['Settings updated successfully.', 'Swarm launched.', 'Your changes are saved.', 'The run completed.']) {
    assert.equal(scoreLine('narration', t, { evidence: ev('settings'), filmed: new Set() }).refused, true, t);
    assert.equal(scoreLine('caption', t, { evidence: ev('settings'), filmed: new Set() }).refused, true, t);
  }
});

test('a model file name is not read aloud', () => {
  for (const t of [
    "Edit 'qwen2.5-coder-7b-instruct-q4_k_m' settings.",
    'Meta-Llama-3.1-8B-Instruct answers here.',
    'Load gemma-2-2b-it-Q4_K_M.gguf to start.',
  ]) {
    assert.equal(scoreLine('narration', t, { evidence: ev() }).refused, true, t);
  }
});

test('when every narration the writer offers is refused, the beat speaks its caption', () => {
  // rankField keeps a refused line when nothing else is on offer — right for
  // a caption, which must say something. Narration has a safe fallback: absent
  // narration speaks the caption (subtitles.mjs:spokenText).
  const before = [{ id: '81-result', caption: 'And here is the result.' }];
  const after = [{ id: '81-result', caption: 'And here is the result.', narration: 'Settings updated successfully.' }];
  const out = rankBeats(before, after, new Map(), () => ({ evidence: ev('settings'), filmed: new Set() }));
  assert.equal(Object.hasOwn(out.beats[0], 'narration'), false);
  assert.ok(out.notes.some((n) => /81-result narration/.test(n) && /refused/.test(n)), out.notes.join('\n'));
});

// ── what "filmed no change" means ──────────────────────────────────────────

test('filmed is null without a take, empty when the take filmed nothing', () => {
  // planEffects writes `null` for a filmed beat with no effect and leaves out a
  // beat it has no evidence for. Absent is not "nothing happened".
  const effects = { a: null, b: { appeared: { items: ['Swarm online'] } } };
  assert.deepEqual([...rankContext({ id: 'a' }, { effects }).filmed], []);
  assert.ok(rankContext({ id: 'b' }, { effects }).filmed.has('online'));
  assert.equal(rankContext({ id: 'c' }, { effects }).filmed, null);
  assert.equal(rankContext({ id: 'a' }, {}).filmed, null, 'no take, no claim about it');
});

test('a result the take did not film is refused even when something else changed', () => {
  // 81-result, second live run. Its press filmed the Edit dialog opening.
  const effects = {
    '81-do': { appeared: { headings: ['Edit Agent'], items: ['Inference Backend'] } },
    '81-result': null,
  };
  const ctx = rankContext({ id: '81-result', action: 'awaitResult', needs: '81-do' }, { effects });
  assert.equal(scoreLine('narration', 'The configuration changes have been applied.', ctx).refused, true);
});
// ── what must keep working ─────────────────────────────────────────────────

test('a result line is spoken when the take filmed the result, or when there is no take', () => {
  const t = 'Swarm launched successfully.';
  assert.equal(scoreLine('narration', t, { evidence: ev('swarm'), filmed: ev('swarm', 'launched') }).refused, false);
  assert.equal(scoreLine('narration', t, { evidence: ev('swarm') }).refused, false);
});

test('versions, short file names and hyphenated words are still spoken', () => {
  for (const t of ['Report.pdf is ready.', 'v1.2 shipped today.', 'GPT-4 answers here.', 'Watch real-time statistics.', 'Pick a 7B model.']) {
    assert.equal(scoreLine('narration', t, { evidence: ev() }).refused, false, t);
  }
});

test('a caption may still show a file name — the screen does', () => {
  // rank.test.mjs keeps filenames allowed in captions; only SPEAKING one is refused.
  assert.equal(scoreLine('caption', 'qwen2.5-coder-7b-instruct-q4_k_m', { evidence: ev() }).refused, false);
});

test('an awaitResult speaks the result its press filmed', () => {
  // take.mjs:inertPresses — an awaitResult presses nothing, its result is the
  // press's. 82-result: the press filmed "Swarm online".
  const effects = { '82-do': { appeared: { items: ['✓ Swarm online'] } }, '82-result': null };
  const ctx = rankContext({ id: '82-result', action: 'awaitResult', needs: '82-do' }, { effects });
  assert.equal(scoreLine('narration', 'The agent swarm is now online.', ctx).refused, false);
});
