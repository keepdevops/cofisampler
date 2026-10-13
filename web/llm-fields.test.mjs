// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * How the panel turns two text fields into flags the server will accept.
 *
 * Blank is offline. One field filled and the other empty is a misconfiguration
 * that should name the fix, not POST a URL with no model (or a model with no
 * server) and fail two minutes into a tour.
 *
 *   node --test web/llm-fields.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  llmSpawnArgs, llmConnectBody, loadLlm, saveLlm, LLM_URL_KEY, LLM_MODEL_KEY,
  llmPicks, shortModel, llmEmptyHint,
} from './llm-fields.js';

test('blank fields send nothing — the tour stays the offline path', () => {
  assert.deepEqual(llmSpawnArgs({ url: '', model: '' }), {});
  assert.deepEqual(llmConnectBody({ url: '  ', model: '' }), {});
});

test('both fields become the flags the spawn allowlist already knows', () => {
  assert.deepEqual(llmSpawnArgs({
    url: ' http://127.0.0.1:8092/v1 ',
    model: ' qwen2.5 ',
  }), {
    'llm-url': 'http://127.0.0.1:8092/v1',
    'llm-model': 'qwen2.5',
    llm: 'compatible',
  });
});

test('a local llama.cpp door uses llama-server and does not demand a model', () => {
  assert.deepEqual(llmSpawnArgs({ url: 'http://127.0.0.1:8080/v1' }), {
    'llm-url': 'http://127.0.0.1:8080/v1',
    llm: 'llama-server',
  });
  assert.deepEqual(llmSpawnArgs({ url: 'http://localhost:9001/v1', model: 'Qwen.gguf' }), {
    'llm-url': 'http://localhost:9001/v1',
    'llm-model': 'Qwen.gguf',
    llm: 'llama-server',
  });
});

test('local chat doors :8086–:8088 are llama-server, not compatible', () => {
  for (const port of [8086, 8087, 8088]) {
    assert.deepEqual(llmSpawnArgs({ url: `http://127.0.0.1:${port}/v1` }), {
      'llm-url': `http://127.0.0.1:${port}/v1`,
      llm: 'llama-server',
    });
  }
});

test('Connect on :8087 names llama-server and does not send llmExplore', () => {
  const body = llmConnectBody({ url: 'http://127.0.0.1:8087/v1' });
  assert.equal(body.llm, 'llama-server');
  assert.equal(body.llmUrl, 'http://127.0.0.1:8087/v1');
  assert.equal(body.llmExplore, undefined);
});

test('picking llama-server uses that engine even on a non-door URL, model optional', () => {
  assert.deepEqual(llmSpawnArgs({
    url: 'http://127.0.0.1:8092/v1',
    engine: 'llama-server',
  }), {
    'llm-url': 'http://127.0.0.1:8092/v1',
    llm: 'llama-server',
  });
  assert.deepEqual(llmSpawnArgs({ engine: 'llama-server' }), { llm: 'llama-server' });
});

test('explicit compatible still needs a model name', () => {
  assert.throws(
    () => llmSpawnArgs({ url: 'http://127.0.0.1:8080/v1', engine: 'compatible' }),
    /both a server URL and a model/,
  );
  assert.throws(
    () => llmConnectBody({ url: 'http://127.0.0.1:8092/v1', model: '' }),
    /both a server URL and a model/,
  );
});

test('the connect body uses camelCase, matching the rest of /api/connect', () => {
  assert.deepEqual(llmConnectBody({
    url: 'http://127.0.0.1:8092/v1',
    model: 'qwen2.5',
  }), {
    llmUrl: 'http://127.0.0.1:8092/v1',
    llmModel: 'qwen2.5',
    llm: 'compatible',
  });
});

test('one field without the other names the fix rather than POSTing a half config', () => {
  assert.throws(() => llmSpawnArgs({ url: 'http://127.0.0.1:8092/v1', model: '' }),
    /both a server URL and a model/);
  assert.throws(() => llmConnectBody({ url: '', model: 'qwen2.5' }),
    /both a server URL and a model/);
});

test('the last URL and model survive a reload, in a storage the caller injects', () => {
  const storage = new Map();
  const fake = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, v),
    removeItem: (k) => storage.delete(k),
  };
  saveLlm({ url: 'http://127.0.0.1:8092/v1', model: 'qwen2.5' }, fake);
  assert.equal(storage.get(LLM_URL_KEY), 'http://127.0.0.1:8092/v1');
  assert.equal(storage.get(LLM_MODEL_KEY), 'qwen2.5');
  assert.deepEqual(loadLlm(fake), { url: 'http://127.0.0.1:8092/v1', model: 'qwen2.5' });
  saveLlm({ url: '', model: '' }, fake);
  assert.equal(storage.has(LLM_URL_KEY), false);
  assert.deepEqual(loadLlm(fake), { url: '', model: '' });
});

test('discovered servers become buttons labelled by the short model and port', () => {
  assert.equal(shortModel('/Users/Shared/llama/models/large/Qwen2.5-14B-Instruct-Q4_K_M.gguf'),
    'Qwen2.5-14B-Instruct-Q4_K_M');
  assert.deepEqual(llmPicks([{
    port: 8092,
    url: 'http://127.0.0.1:8092/v1',
    models: [{ id: '/Users/Shared/llama/models/large/Qwen2.5-14B-Instruct-Q4_K_M.gguf' }],
  }]), [{
    url: 'http://127.0.0.1:8092/v1',
    model: '/Users/Shared/llama/models/large/Qwen2.5-14B-Instruct-Q4_K_M.gguf',
    label: 'Qwen2.5-14B-Instruct-Q4_K_M · :8092',
    preferred: false,
  }]);
});

test('the preferred chat model is listed first', () => {
  assert.deepEqual(llmPicks([{
    port: 9000,
    url: 'http://127.0.0.1:9000/v1',
    preferred: 'Qwen2.5-14B-Instruct',
    models: [{ id: 'tinyllama-1.1b' }, { id: 'Qwen2.5-14B-Instruct' }],
  }]).map((p) => p.model), ['Qwen2.5-14B-Instruct', 'tinyllama-1.1b']);
  assert.equal(llmPicks([{
    port: 9000,
    url: 'http://127.0.0.1:9000/v1',
    preferred: 'Qwen2.5-14B-Instruct',
    models: [{ id: 'tinyllama-1.1b' }, { id: 'Qwen2.5-14B-Instruct' }],
  }])[0].preferred, true);
});

test('an empty scan names matrix-safe as the control plane, not a missing writer', () => {
  assert.match(llmEmptyHint([]), /9000/);
  assert.match(llmEmptyHint([]), /9090/);
  assert.match(llmEmptyHint([]), /matrix-safe/);
  const hint = llmEmptyHint([
    { port: 9001, error: 'matrix-safe control plane — OpenAI chat is on the llama-server it spawned, not this port' },
  ]);
  assert.match(hint, /9001/);
  assert.match(hint, /not a writer/);
  assert.doesNotMatch(hint, /No LLM server answered on :9000/);
});

test('an empty scan names the llama.cpp doors it actually probes, including :8086–:8088', () => {
  const hint = llmEmptyHint([]);
  assert.match(hint, /8080/);
  assert.match(hint, /8086/);
  assert.match(hint, /8088/);
  assert.doesNotMatch(hint, /8090/);
  assert.doesNotMatch(hint, /CofiSwarm/i);
});

test('a llama.cpp door with no listed model is still a picker button', () => {
  assert.deepEqual(llmPicks([{
    port: 8087,
    url: 'http://127.0.0.1:8087/v1',
    models: [],
  }]), [{
    url: 'http://127.0.0.1:8087/v1',
    model: '',
    label: 'llama.cpp · :8087',
    preferred: false,
  }]);
});

test('embeddings :8090 is never a picker button, even if a chat id leaked', () => {
  assert.deepEqual(llmPicks([{
    port: 8090,
    url: 'http://127.0.0.1:8090/v1',
    models: [{ id: 'nomic-embed-text-v1.5.f16.gguf' }, { id: 'Qwen2.5-14B' }],
  }]), []);
});

test('an embeddings-only listing on another port is not offered as a writer', () => {
  assert.deepEqual(llmPicks([{
    port: 8092,
    url: 'http://127.0.0.1:8092/v1',
    models: [{ id: 'nomic-embed-text-v1.5.f16.gguf' }],
  }]), []);
});
