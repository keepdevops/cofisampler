// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * matrix-safe speaks its own SSE protocol on /api/generate, not
 * /v1/chat/completions — this stub answers exactly that shape.
 *
 *   node --test compute/llm/matrix-safe.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import * as matrixSafe from './matrix-safe.mjs';

const KEYS = ['COFISAMPLE_MATRIX_SAFE_URL', 'COFISAMPLE_MATRIX_SAFE_AGENT', 'COFISAMPLE_LLM_MODEL'];

function bare(fn) {
  const saved = {};
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  try { return fn(); } finally {
    for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v;
  }
}

test('unavailable without an agent name', () => {
  bare(() => {
    assert.equal(matrixSafe.available({}), false);
    assert.match(matrixSafe.unavailableReason({}), /COFISAMPLE_MATRIX_SAFE_AGENT/);
  });
});

test('available with an agent named by config, or either env var', () => {
  bare(() => {
    assert.equal(matrixSafe.available({ model: 'developer.json' }), true);
    process.env.COFISAMPLE_MATRIX_SAFE_AGENT = 'developer.json';
    assert.equal(matrixSafe.available({}), true);
    delete process.env.COFISAMPLE_MATRIX_SAFE_AGENT;
    process.env.COFISAMPLE_LLM_MODEL = 'developer.json';
    assert.equal(matrixSafe.available({}), true);
  });
});

function sse(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

async function withStub(handler, fn) {
  const s = createServer(handler);
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const port = s.address().port;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((r) => s.close(r));
  }
}

test('token events accumulate into one string, parsed once done fires', async () => {
  await bare(() => withStub((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const parsed = JSON.parse(body);
      assert.equal(parsed.agent, 'developer.json');
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      sse(res, 'ready', { backend: 'llama_cpp_binary' });
      sse(res, 'token', { content: '{"a"' });
      sse(res, 'token', { content: ':1}' });
      sse(res, 'done', { finish_reason: 'stop' });
      res.end();
    });
  }, async (url) => {
    const out = await matrixSafe.complete({
      prompt: 'hi',
      config: { url, model: 'developer.json' },
    });
    assert.deepEqual(out, { a: 1 });
  }));
});

test('an error event throws with matrix-safe\'s own message', async () => {
  await bare(() => withStub((req, res) => {
    req.on('data', () => {});
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      sse(res, 'error', { error: 'backend acquire failed: boom' });
      res.end();
    });
  }, async (url) => {
    await assert.rejects(
      matrixSafe.complete({ prompt: 'hi', config: { url, model: 'developer.json' } }),
      /backend acquire failed: boom/);
  }));
});

test('finish_reason "length" throws naming the fix', async () => {
  await bare(() => withStub((req, res) => {
    req.on('data', () => {});
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      sse(res, 'token', { content: '{}' });
      sse(res, 'done', { finish_reason: 'length' });
      res.end();
    });
  }, async (url) => {
    await assert.rejects(
      matrixSafe.complete({ prompt: 'hi', config: { url, model: 'developer.json' } }),
      /token limit/);
  }));
});

test('a non-200 response is reported with its status and body', async () => {
  await bare(() => withStub((req, res) => {
    req.on('data', () => {});
    req.on('end', () => {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('agent config not found: missing.json');
    });
  }, async (url) => {
    await assert.rejects(
      matrixSafe.complete({ prompt: 'hi', config: { url, model: 'missing.json' } }),
      /HTTP 404/);
  }));
});
