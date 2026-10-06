/**
 * A llama-server this tool (or a human) started: always "available", since
 * the door is baked in rather than something to check for.
 *
 *   node --test core/llm/llama-server.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import * as llamaServer from './llama-server.mjs';

const KEYS = ['COFISAMPLE_LLAMA_URL', 'COFISAMPLE_LLM_MODEL', 'COFISAMPLE_LLM_KEY'];

function bare(fn) {
  const saved = {};
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  try { return fn(); } finally {
    for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v;
  }
}

test('always available — a baked-in default, checked with nothing configured', () => {
  bare(() => {
    assert.equal(llamaServer.available(), true);
  });
});

test('default door is 127.0.0.1 — up llama binds that, not ::1 via localhost', () => {
  bare(() => {
    assert.match(llamaServer.DEFAULT_URL, /^http:\/\/127\.0\.0\.1:\d+\/v1$/);
  });
});

async function withStub(handler, fn) {
  // Only this suite's own POST reaches the handler. Anything else — a port scan
  // from a test file running in parallel, a stray probe — gets a 404 instead of
  // being parsed as a chat request, which used to throw on an empty body and
  // fail this test for something happening in another file.
  const s = createServer((req, res) => {
    if (req.method !== 'POST') { res.writeHead(404).end(); return; }
    handler(req, res);
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const port = s.address().port;
  try {
    await fn(`http://127.0.0.1:${port}/v1`);
  } finally {
    await new Promise((r) => s.close(r));
  }
}

test('a request with no model configured omits the "model" key entirely', async () => {
  await bare(() => withStub((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const parsed = JSON.parse(body);
      assert.equal('model' in parsed, false);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: '{"a":1}' } }] }));
    });
  }, async (url) => {
    const out = await llamaServer.complete({ prompt: 'hi', config: { url } });
    assert.deepEqual(out, { a: 1 });
  }));
});

test('a request with a model configured sends it', async () => {
  await bare(() => withStub((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const parsed = JSON.parse(body);
      assert.equal(parsed.model, '/models/qwen.gguf');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: '{"a":2}' } }] }));
    });
  }, async (url) => {
    const out = await llamaServer.complete({
      prompt: 'hi',
      config: { url, model: '/models/qwen.gguf' },
    });
    assert.deepEqual(out, { a: 2 });
  }));
});

test('COFISAMPLE_LLAMA_URL is used when config.url is absent', async () => {
  await bare(() => withStub((req, res) => {
    req.on('data', () => {});
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: '{"a":3}' } }] }));
    });
  }, async (url) => {
    process.env.COFISAMPLE_LLAMA_URL = url;
    const out = await llamaServer.complete({ prompt: 'hi' });
    assert.deepEqual(out, { a: 3 });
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
      llamaServer.complete({ prompt: 'hi', config: { url } }),
      /token limit/);
  }));
});
