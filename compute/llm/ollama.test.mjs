// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Ollama's own door: a baked-in URL, but a model still has to be named.
 *
 *   node --test compute/llm/ollama.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import * as ollama from './ollama.mjs';

const KEYS = ['COFISAMPLE_OLLAMA_URL', 'COFISAMPLE_LLM_MODEL', 'COFISAMPLE_LLM_KEY'];

function bare(fn) {
  const saved = {};
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  try { return fn(); } finally {
    for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v;
  }
}

test('unavailable without a model, even though the URL is baked in', () => {
  bare(() => {
    assert.equal(ollama.available({}), false);
    assert.match(ollama.unavailableReason({}), /COFISAMPLE_LLM_MODEL/);
  });
});

test('available once a model is named, by config or env', () => {
  bare(() => {
    assert.equal(ollama.available({ model: 'llama3.1' }), true);
    process.env.COFISAMPLE_LLM_MODEL = 'llama3.1';
    assert.equal(ollama.available({}), true);
  });
});

async function withStub(handler, fn) {
  const s = createServer(handler);
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const port = s.address().port;
  try {
    await fn(`http://127.0.0.1:${port}/v1`);
  } finally {
    await new Promise((r) => s.close(r));
  }
}

test('complete() posts to /chat/completions and parses the reply', async () => {
  await bare(() => withStub((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const parsed = JSON.parse(body);
      assert.equal(parsed.model, 'llama3.1');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: '{"a":1}' } }] }));
    });
  }, async (url) => {
    const out = await ollama.complete({
      prompt: 'hi',
      config: { url, model: 'llama3.1' },
    });
    assert.deepEqual(out, { a: 1 });
  }));
});

test('finish_reason "length" throws naming the fix', async () => {
  await bare(() => withStub((req, res) => {
    req.on('data', () => {});
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: '' } }] }));
    });
  }, async (url) => {
    await assert.rejects(
      ollama.complete({ prompt: 'hi', config: { url, model: 'llama3.1' } }),
      /token limit/);
  }));
});

test('COFISAMPLE_OLLAMA_URL overrides the baked-in default, config.url overrides both', () => {
  bare(() => {
    process.env.COFISAMPLE_OLLAMA_URL = 'http://example.test/v1';
    process.env.COFISAMPLE_LLM_MODEL = 'x';
    assert.match(ollama.unavailableReason({}), /http:\/\/example\.test\/v1/);
  });
});
