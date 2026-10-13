// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { graphKey, proposeBeam, BEAM_CAP, EMPTY_KEY } from './path-graph.mjs';

test('an empty graph has a stable key, and two empty objects agree', () => {
  assert.equal(graphKey({}), EMPTY_KEY);
  assert.equal(graphKey({ wires: [], models: [] }), EMPTY_KEY);
});

test('wire order and model order do not change the key', () => {
  const a = graphKey({
    wires: [{ from: 'B', to: 'C' }, { from: 'A', to: 'B' }],
    models: [{ field: 'Worker', value: 'qwen' }, { field: 'Coordinator', value: 'llama' }],
  });
  const b = graphKey({
    wires: [{ from: 'A', to: 'B' }, { from: 'B', to: 'C' }],
    models: [{ field: 'Coordinator', value: 'llama' }, { field: 'Worker', value: 'qwen' }],
  });
  assert.equal(a, b);
});

test('no ports and no model select is one empty candidate', () => {
  const beam = proposeBeam({ ports: [], selects: [] });
  assert.equal(beam.length, 1);
  assert.deepEqual(beam[0], { wires: [], models: [] });
  assert.equal(graphKey(beam[0]), EMPTY_KEY);
});

test('named source and target on different nodes become a wire', () => {
  const beam = proposeBeam({
    ports: [
      { selector: '#a-out', node: 'Coordinator', side: 'source' },
      { selector: '#b-in', node: 'Researcher', side: 'target' },
    ],
    selects: [],
  });
  assert.deepEqual(beam[0].wires, [{ from: 'Coordinator', to: 'Researcher' }]);
  assert.deepEqual(beam[0].models, []);
});

test('a self-loop is not a candidate', () => {
  const beam = proposeBeam({
    ports: [
      { selector: '#a-out', node: 'Solo', side: 'source' },
      { selector: '#a-in', node: 'Solo', side: 'target' },
    ],
  });
  assert.equal(graphKey(beam[0]), EMPTY_KEY);
});

test('model-like selects contribute at most three option values', () => {
  const beam = proposeBeam({
    selects: [{
      text: 'Agent model',
      options: ['a', 'b', 'c', 'd', 'e'],
    }],
  });
  assert.equal(beam.length, 3);
  assert.deepEqual(beam.map((g) => g.models[0].value), ['a', 'b', 'c']);
  assert.equal(beam[0].models[0].field, 'Agent model');
});

test('a Price select is not treated as a model', () => {
  const beam = proposeBeam({
    selects: [{ text: 'Price', options: ['Any', '$200k'] }],
  });
  assert.equal(graphKey(beam[0]), EMPTY_KEY);
});

test('the beam never exceeds BEAM_CAP', () => {
  const ports = [];
  for (let i = 0; i < 20; i++) {
    ports.push({ selector: `#s${i}`, node: `N${i}`, side: 'source' });
    ports.push({ selector: `#t${i}`, node: `M${i}`, side: 'target' });
  }
  assert.ok(proposeBeam({ ports }).length <= BEAM_CAP);
});
