// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * POST /api/chat: in-process proxy to the user's OpenAI-compatible URL.
 * Never spawn — argv allowlists are the wrong layer for a chat turn.
 *
 *   node --test compute/llm/chat-route.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { handleChat } from './chat-route.mjs';

function listen(handler) {
  const s = createServer(handler);
  return new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(s)));
}

test('handleChat 400s when url or model is missing', async () => {
  const res = jsonRes();
  await handleChat({ json: sendJson, res, body: { messages: [{ role: 'user', content: 'x' }] } });
  assert.equal(res._code, 400);
  assert.match(res._body.error, /URL/);
});

test('handleChat returns JSON when stream is false', async () => {
  const engine = await listen((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'pong' } }] }));
  });
  try {
    const url = `http://127.0.0.1:${engine.address().port}/v1`;
    const res = jsonRes();
    await handleChat({
      json: sendJson,
      res,
      body: {
        url,
        model: 'qwen',
        messages: [{ role: 'user', content: 'ping' }],
        stream: false,
      },
    });
    assert.equal(res._code, 200);
    assert.equal(res._body.text, 'pong');
  } finally {
    await new Promise((r) => engine.close(r));
  }
});

test('handleChat streams SSE deltas when stream is true', async () => {
  const engine = await listen((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n');
    res.write('data: [DONE]\n\n');
    res.end();
  });
  try {
    const url = `http://127.0.0.1:${engine.address().port}/v1`;
    const chunks = [];
    const res = {
      headersSent: false,
      writeHead(code, headers) {
        this.code = code;
        this.headers = headers;
        this.headersSent = true;
      },
      write(s) { chunks.push(String(s)); },
      end(s) { if (s) chunks.push(String(s)); this.ended = true; },
    };
    await handleChat({
      json: sendJson,
      res,
      body: {
        url,
        model: 'qwen',
        messages: [{ role: 'user', content: 'ping' }],
        stream: true,
      },
    });
    assert.equal(res.code, 200);
    assert.match(res.headers['content-type'], /event-stream/);
    const raw = chunks.join('');
    assert.match(raw, /event: delta/);
    assert.match(raw, /"text":"ok"/);
    assert.match(raw, /event: done/);
  } finally {
    await new Promise((r) => engine.close(r));
  }
});

function sendJson(res, code, body) {
  res._code = code;
  res._body = body;
  res.headersSent = true;
  res.end();
}

function jsonRes() {
  return {
    headersSent: false,
    _code: 0,
    _body: null,
    end() { this._ended = true; },
  };
}
