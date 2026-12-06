// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  attemptId, mergeAttempt, pickCandidate, lockAttempt, markLost,
  rememberCandidate, hasUnseen, pathCounts, isPathLoser,
} from './path-attempt.mjs';
import { graphKey, EMPTY_KEY } from './path-graph.mjs';

const g = { wires: [{ from: 'A', to: 'B' }], models: [] };

test('attemptId is a 12-hex hash of the graph key', () => {
  const id = attemptId(g);
  assert.match(id, /^[a-f0-9]{12}$/);
  assert.equal(id, attemptId({ wires: [{ from: 'A', to: 'B' }] }));
  assert.notEqual(id, attemptId({ wires: [{ from: 'B', to: 'A' }] }));
});

test('merge increments seen and keeps a lock; higher score replaces unless locked', () => {
  let store = {};
  store = mergeAttempt(store, { graph: g, score: 4, breakdown: [], beatIds: ['a'] });
  const key = graphKey(g);
  assert.equal(store[key].seen, 1);
  assert.equal(store[key].score, 4);
  store = mergeAttempt(store, { graph: g, score: 10, beatIds: ['b'] });
  assert.equal(store[key].seen, 2);
  assert.equal(store[key].score, 10);
  assert.deepEqual(store[key].beatIds, ['b']);
  store = lockAttempt(store, store[key].id);
  store = mergeAttempt(store, { graph: g, score: 99, beatIds: ['c'] });
  assert.equal(store[key].score, 10);
  assert.deepEqual(store[key].beatIds, ['b']);
  assert.equal(store[key].locked, true);
});

test('pick skips lost, honours a lock, else unseen then highest score', () => {
  const a = { wires: [{ from: 'A', to: 'B' }], models: [] };
  const b = { wires: [{ from: 'C', to: 'D' }], models: [] };
  const c = { wires: [{ from: 'E', to: 'F' }], models: [] };
  let store = {};
  store = mergeAttempt(store, { graph: a, score: 8 });
  store = markLost(store, graphKey(a));
  store = mergeAttempt(store, { graph: b, score: 3 });
  assert.deepEqual(pickCandidate(store).graph.wires[0], b.wires[0]);
  store = mergeAttempt(store, { graph: c, score: 1 });
  store = lockAttempt(store, attemptId(c));
  assert.equal(graphKey(pickCandidate(store).graph), graphKey(c));
});

test('lockAttempt refuses an unknown id, listing valid ones', () => {
  const store = mergeAttempt({}, { graph: g, score: 1 });
  const id = store[graphKey(g)].id;
  assert.throws(() => lockAttempt(store, 'nope'), new RegExp(`nope.*${id}`));
});

test('empty store picks the empty graph', () => {
  assert.equal(graphKey(pickCandidate({}).graph), EMPTY_KEY);
});

test('pick prefers path evidence over a fit-dominated total score', () => {
  const empty = { wires: [], models: [] };
  const wired = { wires: [{ from: 'A', to: 'B' }], models: [] };
  let store = {};
  store = mergeAttempt(store, {
    graph: empty, score: 5, path: { wires: 0, models: 0, effects: 0 },
  });
  store = mergeAttempt(store, {
    graph: wired, score: -20, path: { wires: 1, models: 0, effects: 0 },
  });
  assert.equal(graphKey(pickCandidate(store).graph), graphKey(wired));
  assert.equal(store[graphKey(wired)].path.wires, 1);
});

test('the first filmed score replaces a remembered placeholder, even when negative', () => {
  let store = rememberCandidate({}, g);
  store = mergeAttempt(store, { graph: g, score: -34, beatIds: ['20-connect'] });
  assert.equal(store[graphKey(g)].score, -34);
  assert.deepEqual(store[graphKey(g)].beatIds, ['20-connect']);
  store = mergeAttempt(store, { graph: g, score: -40, beatIds: ['worse'] });
  assert.equal(store[graphKey(g)].score, -34);
  store = mergeAttempt(store, { graph: g, score: -10, beatIds: ['better'] });
  assert.equal(store[graphKey(g)].score, -10);
});

test('rememberCandidate inserts unseen (seen 0) and does not overwrite a filmed one', () => {
  let store = rememberCandidate({}, g);
  assert.equal(store[graphKey(g)].seen, 0);
  assert.equal(hasUnseen(store), true);
  store = mergeAttempt(store, { graph: g, score: 2 });
  store = rememberCandidate(store, g);
  assert.equal(store[graphKey(g)].seen, 1);
  assert.equal(store[graphKey(g)].score, 2);
});

test('pathCounts read connect/select from the plan; effects need a take', () => {
  const beats = [
    { action: 'connect', fromLabel: 'A', toLabel: 'B' },
    { action: 'selectOption', option: 'llama' },
  ];
  assert.deepEqual(pathCounts({ build: false, beats }), {
    wires: 1, models: 1, effects: 0, echoes: 0,
  });
  assert.deepEqual(pathCounts({
    build: true,
    beats,
    effects: [{ kind: 'wired' }, null],
    echoes: 2,
  }), { wires: 1, models: 1, effects: 1, echoes: 2 });
});

test('a non-empty graph with no path progress is a loser', () => {
  assert.equal(isPathLoser(0, { wires: 0, models: 0, effects: 0 }, g), true);
  assert.equal(isPathLoser(0, { wires: 0, models: 0, effects: 0 }, { wires: [], models: [] }), false);
  assert.equal(isPathLoser(0, { wires: 1, models: 0, effects: 0 }, g), false);
  assert.equal(isPathLoser(8, { wires: 0, models: 0, effects: 0 }, g), false);
});
