// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Who writes, who edits, who checks — and how many model calls a run may spend.
 *   node --test compute/writing/writing-team.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTeam, teamFromServers, labelOf, memberLlm, makeCap, assignWrites } from './writing-team.mjs';

test('a roster names writers, an editor and a checker by engine and model', () => {
  const t = parseTeam('writer=ollama:qwen2.5,writer=llama-server,editor=anthropic,checker=ollama:qwen2.5');
  assert.deepEqual(t.writers.map(labelOf), ['qwen2.5', 'llama-server']);
  assert.equal(t.writers[0].writer, 'cloud');
  assert.equal(labelOf(t.editor), 'anthropic');
  assert.equal(labelOf(t.checker), 'qwen2.5');
});

test('heuristic is a writer that needs no model', () => {
  const t = parseTeam('writer=heuristic');
  assert.deepEqual(t.writers, [{ engine: 'heuristic', model: null, url: null, writer: 'heuristic' }]);
  assert.equal(t.editor, null);
});

test('an unknown role or engine is refused, naming the valid ones', () => {
  assert.throws(() => parseTeam('poet=ollama'), /role "poet" — one of writer, editor, checker/);
  assert.throws(() => parseTeam('writer=gpt9'), /engine "gpt9" — one of .*ollama.*heuristic/);
  assert.throws(() => parseTeam('editor=ollama'), /needs at least one writer/);
});

test('without a roster, every discovered local model writes and the first also edits', () => {
  const t = teamFromServers([
    { url: 'http://127.0.0.1:8080/v1', models: [{ id: 'qwen' }, { id: 'llama' }] },
  ]);
  assert.deepEqual(t.writers.map(labelOf), ['qwen', 'llama']);
  assert.equal(labelOf(t.editor), 'qwen');
  assert.equal(t.checker, null);
  assert.equal(t.writers[0].url, 'http://127.0.0.1:8080/v1');
});

test('no model anywhere: one heuristic writer, no editor, no checker', () => {
  assert.deepEqual(teamFromServers([]), {
    writers: [{ engine: 'heuristic', model: null, url: null, writer: 'heuristic' }], editor: null, checker: null,
  });
});

test('a member brings its own model and url, over the run defaults', () => {
  const m = { engine: 'compatible', model: 'qwen', url: 'http://x/v1', writer: 'cloud' };
  assert.deepEqual(memberLlm({ url: 'http://base/v1', model: 'base', apiKey: 'k' }, m),
    { url: 'http://x/v1', model: 'qwen', apiKey: 'k' });
});

test('the cap counts every call and never exceeds its limit', () => {
  const cap = makeCap(2);
  assert.equal(cap.take(), true);
  assert.equal(cap.take(), true);
  assert.equal(cap.take(), false);
  assert.equal(cap.used, 2);
  assert.throws(() => makeCap(-1), /--narrations must be a whole number/);
});

test('writes go to writers in turn, the most credited first', () => {
  const t = parseTeam('writer=ollama:a,writer=ollama:b,writer=ollama:c');
  assert.deepEqual(assignWrites(t, 3, {}).map(labelOf), ['a', 'b', 'c']);
  assert.deepEqual(assignWrites(t, 2, { c: 5, b: 1 }).map(labelOf), ['c', 'b']);
  assert.deepEqual(assignWrites(t, 4, {}).map(labelOf), ['a', 'b', 'c', 'a']);
});
