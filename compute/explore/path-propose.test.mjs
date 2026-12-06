// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * LLM ranks path-beam candidates; code disposes.
 *
 *   node --test compute/explore/path-propose.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proposeBeam, graphKey } from './path-graph.mjs';
import {
  parseRanks, disposeBeam, resolvePathBeam, rankPathBeam, buildPathPrompt,
} from './path-propose.mjs';

const KEYS = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'COFISAMPLE_LLM_URL', 'COFISAMPLE_LLM_MODEL', 'COFISAMPLE_LLM_KEY'];

function bare(fn) {
  const saved = {};
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  try { return fn(); } finally {
    for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v;
  }
}

const probe = {
  ports: [
    { selector: '#o1', side: 'source', node: 'Loader', disabled: false },
    { selector: '#i1', side: 'target', node: 'Transform', disabled: false },
    { selector: '#o2', side: 'source', node: 'Delete workspace', disabled: false },
    { selector: '#i2', side: 'target', node: 'Reviewer', disabled: false },
  ],
};

const legal = proposeBeam(probe);
const good = graphKey({ wires: [{ from: 'Loader', to: 'Transform' }], models: [] });
const forbidden = graphKey({ wires: [{ from: 'Delete workspace', to: 'Reviewer' }], models: [] });

test('parseRanks accepts graphKey strings or graph objects', () => {
  assert.deepEqual(parseRanks({ ranks: [good, 'nope'] }), [good, 'nope']);
  assert.deepEqual(
    parseRanks({ candidates: [{ wires: [{ from: 'Loader', to: 'Transform' }], models: [] }] }),
    [good],
  );
  assert.deepEqual(parseRanks({}), []);
  assert.deepEqual(parseRanks(null), []);
});

test('parseRanks accepts a top-level array — local models skip the wrapper object', () => {
  assert.deepEqual(parseRanks([good, 'nope']), [good, 'nope']);
});

test('parseRanks splits a single string the model used instead of an array', () => {
  assert.deepEqual(
    parseRanks({ ranks: `${good}\nLoader -> Reviewer`, why: 'x' }),
    [good, 'Loader -> Reviewer'],
  );
});

test('dispose accepts a key the model rewrote with ASCII arrows or spaces', () => {
  const kept = disposeBeam({
    proposed: ['1. Loader -> Transform', '  Loader  →  Transform  '],
    legal,
  });
  assert.equal(graphKey(kept[0]), good);
  assert.equal(kept.length, 1);
});

test('dispose still drops a rewrite that could be two legal keys', () => {
  const twin = [
    { wires: [{ from: 'Loader', to: 'Transform' }], models: [] },
    { wires: [{ from: 'Loader', to: 'Transform' }, { from: 'Loader', to: 'Reviewer' }], models: [] },
  ];
  const kept = disposeBeam({
    proposed: ['Loader'],
    legal: twin,
  });
  assert.equal(kept.length, 0, 'ambiguous substring is not a unique dispose');
});

test('dispose drops keys the probe never offered', () => {
  const kept = disposeBeam({
    proposed: ['invented', good, 'also-fake'],
    legal,
  });
  assert.equal(kept.length, 1);
  assert.equal(graphKey(kept[0]), good);
});

test('dispose drops graphs that name a refused verb', () => {
  const kept = disposeBeam({
    proposed: [forbidden, good],
    legal,
  });
  assert.deepEqual(kept.map(graphKey), [good]);
});

test('dispose drops a graph the attempts store marked lost', () => {
  const kept = disposeBeam({
    proposed: [good],
    legal,
    attempts: { [good]: { graphKey: good, lost: true } },
  });
  assert.equal(kept.length, 0);
});

test('empty disposed beam falls back to the heuristic', () => {
  assert.deepEqual(resolvePathBeam([], legal), legal);
  assert.notEqual(resolvePathBeam([legal[0]], legal), legal);
});

test('prompt lists only legal graphKey strings — generic UI English', () => {
  const text = buildPathPrompt({ legal });
  assert.match(text, /CANDIDATES/);
  assert.match(text, new RegExp(good.replace(/[→|]/g, '\\$&')));
  assert.equal(/OpenHands|cofiswarm|LangGraph/i.test(text), false);
});

test('an empty probe is not sent to the model — there is nothing to rank', async () => {
  let n = 0;
  const engines = [{
    name: 'spy',
    available: () => { n += 1; return true; },
    complete: async () => { n += 1; return { ranks: ['ghost'], why: 'x' }; },
  }];
  const notes = [];
  const beam = await rankPathBeam({
    enabled: true,
    probe: {},
    engines,
    llm: { name: 'spy', complete: engines[0].complete },
    log: (m) => notes.push(m),
  });
  assert.deepEqual(beam, proposeBeam({}));
  assert.equal(n, 0);
  assert.match(notes.join('\n'), /no graph on the probe/);
});

test('rankPathBeam without the flag never talks to an engine', async () => {
  let n = 0;
  const engines = [{
    name: 'spy',
    available: () => { n += 1; return true; },
    complete: async () => { n += 1; return { ranks: [] }; },
  }];
  const beam = await rankPathBeam({ enabled: false, probe, engines });
  assert.deepEqual(beam, proposeBeam(probe));
  assert.equal(n, 0);
});

test('a schema echo is retried once without the schema dump', async () => {
  let n = 0;
  const later = graphKey({ wires: [{ from: 'Loader', to: 'Reviewer' }], models: [] });
  const engines = [{
    name: 'parrot',
    available: () => true,
    complete: async (opts) => {
      n += 1;
      if (n === 1) {
        assert.ok(opts.schema);
        return { type: 'object', properties: { ranks: { type: 'array', items: { type: 'string' } } } };
      }
      assert.equal(opts.schema, undefined);
      return { ranks: [later], why: 'the review wire' };
    },
  }];
  const notes = [];
  const beam = await rankPathBeam({
    enabled: true,
    probe,
    engines,
    llm: { name: 'parrot', complete: engines[0].complete },
    log: (m) => notes.push(m),
  });
  assert.equal(n, 2);
  assert.equal(graphKey(beam[0]), later);
  assert.match(notes.join('\n'), /ranked 1 path/);
});

test('empty model ranks fall back to the heuristic beam', async () => {
  const engines = [{
    name: 'empty',
    available: () => true,
    complete: async () => ({ ranks: [] }),
  }];
  const beam = await rankPathBeam({
    enabled: true, probe, engines, llm: { name: 'empty', complete: engines[0].complete },
  });
  assert.deepEqual(beam, proposeBeam(probe));
});

test('model order is kept after invalid keys are dropped', async () => {
  const later = graphKey({ wires: [{ from: 'Loader', to: 'Reviewer' }], models: [] });
  const engines = [{
    name: 'ranker',
    available: () => true,
    complete: async () => ({ ranks: ['ghost', later, good, forbidden], why: 'x' }),
  }];
  const beam = await rankPathBeam({
    enabled: true,
    probe,
    engines,
    llm: { name: 'ranker', complete: engines[0].complete },
  });
  assert.deepEqual(beam.map(graphKey), [later, good].filter((k) => legal.some((g) => graphKey(g) === k)));
});

test('enabled with no engine names the fix, never silently skips', async () => {
  await bare(async () => {
    await assert.rejects(
      () => rankPathBeam({ enabled: true, probe, llm: 'auto', config: {}, engines: [] }),
      /no engine is configured/,
    );
  });
});
