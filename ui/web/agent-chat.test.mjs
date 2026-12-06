// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 *   node --test web/agent-chat.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAgentFrame, chatPayload, withSystem, AGENT_SYSTEM, consumeAgentSse, readChatHttpBody, usingLine } from './agent-chat.js';

test('parseAgentFrame skips a leading null glued onto the data object', () => {
  assert.deepEqual(
    parseAgentFrame('event: delta\ndata: null{"text":"hi"}'),
    { event: 'delta', data: { text: 'hi' } },
  );
});

test('consumeAgentSse reads CRLF frames and concatenates deltas', () => {
  const out = consumeAgentSse(
    'event: delta\r\ndata: {"text":"Walk"}\r\n\r\n'
    + 'event: delta\r\ndata: {"text":" me"}\r\n\r\n'
    + 'event: done\r\ndata: {"text":"Walk me","model":"qwen"}\r\n\r\n',
  );
  assert.equal(out.reply, 'Walk me');
  assert.equal(out.error, null);
});

test('consumeAgentSse does not JSON.parse the whole SSE body as one value', () => {
  const sse = 'event: delta\ndata: {"text":"hi"}\n\nevent: done\ndata: {"text":"hi","model":"qwen"}\n\n';
  assert.throws(() => JSON.parse(sse), /non-whitespace character after JSON|Unexpected token/);
  assert.equal(consumeAgentSse(sse).reply, 'hi');
});

test('readChatHttpBody accepts SSE even when someone would have called JSON.parse', () => {
  const sse = 'event: delta\ndata: {"text":"hi"}\n\nevent: done\ndata: {"text":"hi","model":"qwen"}\n\n';
  assert.equal(readChatHttpBody(sse).reply, 'hi');
  assert.equal(readChatHttpBody('{"text":"pong","model":"qwen"}').reply, 'pong');
});

test('parseAgentFrame reads delta and done the way /api/chat writes them', () => {
  assert.deepEqual(parseAgentFrame('event: delta\ndata: {"text":"hi"}'), {
    event: 'delta',
    data: { text: 'hi' },
  });
  assert.deepEqual(parseAgentFrame('event: done\ndata: {"text":"hi","model":"qwen"}'), {
    event: 'done',
    data: { text: 'hi', model: 'qwen' },
  });
});

test('chatPayload refuses a half-filled LLM config', () => {
  assert.throws(() => chatPayload({ url: '', model: 'qwen', messages: [] }), /URL and model/);
  assert.deepEqual(chatPayload({
    url: ' http://127.0.0.1:8080/v1 ',
    model: ' qwen ',
    messages: [{ role: 'user', content: 'hi' }],
  }), {
    url: 'http://127.0.0.1:8080/v1',
    model: 'qwen',
    messages: [{ role: 'user', content: 'hi' }],
    stream: true,
  });
});

test('withSystem prefixes the agent role without mutating history', () => {
  const history = [{ role: 'user', content: 'hi' }];
  const msgs = withSystem(history);
  assert.equal(msgs[0].content, AGENT_SYSTEM);
  assert.equal(history.length, 1);
});

test('the using line is the Model field, not a guessed stronger name', () => {
  assert.equal(
    usingLine({ url: 'http://127.0.0.1:8080/v1', model: 'MyLocal.Q8_0.gguf' }),
    'using MyLocal.Q8_0.gguf at http://127.0.0.1:8080/v1',
  );
});
