// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Interactive chat against an OpenAI-compatible /chat/completions.
 *
 * complete() is JSON-for-tours. This is text-for-a-person, with SSE when the
 * server streams and a single reply when it does not.
 *
 *   node --test compute/llm/chat.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chat, chatConfig, parseJsonValues, deltaText } from './chat.mjs';

function listen(handler) {
  const s = createServer(handler);
  return new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(s)));
}

test('chatConfig refuses a URL without a model, naming the fix', () => {
  assert.throws(() => chatConfig({ url: 'http://127.0.0.1:8080/v1' }), /model/);
  assert.throws(() => chatConfig({ model: 'qwen' }), /URL/);
});

test('a non-stream reply is the assistant text', async () => {
  const s = await listen((req, res) => {
    assert.equal(req.url, '/v1/chat/completions');
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      assert.equal(body.stream, false);
      assert.equal(body.model, 'qwen');
      assert.equal(body.messages[0].role, 'user');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{ message: { content: 'hello from the model' } }],
      }));
    });
  });
  try {
    const port = s.address().port;
    const out = await chat({
      url: `http://127.0.0.1:${port}/v1`,
      model: 'qwen',
      messages: [{ role: 'user', content: 'hi' }],
    });
    assert.equal(out.text, 'hello from the model');
    assert.equal(out.model, 'qwen');
    assert.equal(out.streamed, false);
  } finally {
    await new Promise((r) => s.close(r));
  }
});

test('parseJsonValues recovers objects after a leading null (V8 position 4)', () => {
  // llama.cpp / some proxies concatenate `null` (role delta) onto the next
  // object with no separator. JSON.parse throws:
  //   Unexpected non-whitespace character after JSON at position 4
  const values = parseJsonValues('null{"choices":[{"delta":{"content":"Hi"}}]}');
  assert.equal(deltaText(values[0]), '');
  assert.equal(deltaText(values[1]), 'Hi');
});

test('parseJsonValues reads NDJSON and concatenated objects', () => {
  const values = parseJsonValues(
    '{"choices":[{"delta":{"content":"Walk"}}]}\n{"choices":[{"delta":{"content":" me"}}]}',
  );
  assert.equal(values.map(deltaText).join(''), 'Walk me');
  assert.equal(
    parseJsonValues('{"choices":[{"delta":{"content":"A"}}]}{"choices":[{"delta":{"content":"B"}}]}')
      .map(deltaText).join(''),
    'AB',
  );
});

test('a streaming reply concatenates delta content', async () => {
  const s = await listen((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      assert.equal(body.stream, true);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"choices":[{"delta":{"content":"hel"}}]}\n\n');
      res.write('data: {"choices":[{"delta":{"content":"lo"}}]}\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  try {
    const port = s.address().port;
    const deltas = [];
    const out = await chat({
      url: `http://127.0.0.1:${port}/v1`,
      model: 'qwen',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      onDelta: (t) => deltas.push(t),
    });
    assert.equal(out.text, 'hello');
    assert.deepEqual(deltas, ['hel', 'lo']);
    assert.equal(out.streamed, true);
  } finally {
    await new Promise((r) => s.close(r));
  }
});

test('llama.cpp CRLF SSE and a glued data:null chunk still stream text', async () => {
  const s = await listen((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      // Real llama.cpp uses \r\n; a first role-delta is often `"content":null`,
      // and two writes can glue as `data: nulldata: {...}`.
      res.write('data: {"choices":[{"delta":{"role":"assistant","content":null}}]}\r\n\r\n');
      res.write('data: null');
      res.write('data: {"choices":[{"delta":{"content":"Walk"}}]}\r\n\r\n');
      res.write('data: {"choices":[{"delta":{"content":" me"}}]}\r\n\r\n');
      res.write('data: [DONE]\r\n\r\n');
      res.end();
    });
  });
  try {
    const port = s.address().port;
    const out = await chat({
      url: `http://127.0.0.1:${port}/v1`,
      model: 'qwen',
      messages: [{ role: 'user', content: 'walk me through the application' }],
      stream: true,
    });
    assert.equal(out.text, 'Walk me');
  } finally {
    await new Promise((r) => s.close(r));
  }
});

test('JSONL without data: prefixes is a reply, not a JSON.parse crash', async () => {
  const s = await listen((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      '{"choices":[{"delta":{"content":null}}]}\n'
      + '{"choices":[{"message":{"content":"okay"}}]}\n',
    );
  });
  try {
    const port = s.address().port;
    const out = await chat({
      url: `http://127.0.0.1:${port}/v1`,
      model: 'qwen',
      messages: [{ role: 'user', content: 'hi' }],
      stream: false,
    });
    assert.equal(out.text, 'okay');
  } finally {
    await new Promise((r) => s.close(r));
  }
});

test('a server that rejects stream=true is retried without streaming', async () => {
  let n = 0;
  const s = await listen((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      n += 1;
      const body = JSON.parse(raw);
      if (body.stream) {
        res.writeHead(400, { 'content-type': 'text/plain' });
        res.end('stream not supported');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{ message: { content: 'fallback' } }],
      }));
    });
  });
  try {
    const port = s.address().port;
    const out = await chat({
      url: `http://127.0.0.1:${port}/v1`,
      model: 'qwen',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
    });
    assert.equal(n, 2);
    assert.equal(out.text, 'fallback');
    assert.equal(out.streamed, false);
  } finally {
    await new Promise((r) => s.close(r));
  }
});

test('an HTTP error from the engine names the status, not a blank failure', async () => {
  const s = await listen((_req, res) => {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('no such model');
  });
  try {
    const port = s.address().port;
    await assert.rejects(
      () => chat({
        url: `http://127.0.0.1:${port}/v1`,
        model: 'missing',
        messages: [{ role: 'user', content: 'hi' }],
      }),
      /HTTP 404.*no such model/,
    );
  } finally {
    await new Promise((r) => s.close(r));
  }
});
