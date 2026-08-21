/**
 * What a local OpenAI-compatible server looks like when we ask /v1/models.
 *
 *   node --test core/llm/discover.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { parseModels, isChatModel, pickStrongChatModel, discoverLlms, LLM_PORTS, llmScanPorts } from './discover.mjs';

test('OpenAI { data: [{ id }] } and llama.cpp { models: [{ name }] } both parse', () => {
  assert.deepEqual(parseModels({ data: [{ id: 'llama3.1' }, { id: 'qwen' }] }),
    [{ id: 'llama3.1' }, { id: 'qwen' }]);
  assert.deepEqual(parseModels({
    models: [{ name: '/models/Qwen.gguf' }, { model: 'gemma' }],
  }), [{ id: '/models/Qwen.gguf' }, { id: 'gemma' }]);
});

test('an embeddings model is not offered as a writer', () => {
  assert.equal(isChatModel('nomic-embed-text-v1.5.f16.gguf'), false);
  assert.equal(isChatModel('/Users/Shared/llama/models/large/Qwen2.5-14B-Instruct-Q4_K_M.gguf'), true);
});

test('pickStrongChatModel takes the largest instruct chat model, not embed or tiny', () => {
  assert.equal(pickStrongChatModel([
    'nomic-embed-text',
    'llama-3.2-1b-instruct',
    'Qwen2.5-14B-Instruct-Q4_K_M.gguf',
    'Qwen2.5-7B.gguf',
    'mmproj-Qwen2.5-VL.gguf',
  ]), 'Qwen2.5-14B-Instruct-Q4_K_M.gguf');
});

test('pickStrongChatModel prefers instruct over a same-size base checkpoint', () => {
  assert.equal(pickStrongChatModel(['Llama-3.1-8B', 'Llama-3.1-8B-Instruct']),
    'Llama-3.1-8B-Instruct');
});

test('pickStrongChatModel falls back to the only chat id when nothing is large', () => {
  assert.equal(pickStrongChatModel(['phi-2', 'text-embedding-3-small']), 'phi-2');
});

test('pickStrongChatModel returns null when the list has no chat models', () => {
  assert.equal(pickStrongChatModel(['nomic-embed-text', 'mmproj-f16']), null);
});

test('a live /v1/models is a server; a closed port is named, not omitted', async () => {
  const s = createServer((req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'qwen2.5' }] }));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const port = s.address().port;
  const ghost = createServer();
  await new Promise((r) => ghost.listen(0, '127.0.0.1', r));
  const closed = ghost.address().port;
  await new Promise((r) => ghost.close(r));
  try {
    const out = await discoverLlms({ ports: [port, closed], timeoutMs: 200 });
    assert.deepEqual(out.servers, [{
      port,
      url: `http://127.0.0.1:${port}/v1`,
      models: [{ id: 'qwen2.5' }],
      preferred: 'qwen2.5',
    }]);
    assert.equal(out.missed.length, 1);
    assert.equal(out.missed[0].port, closed);
    assert.match(out.missed[0].error, /no answer|ECONNREFUSED|fetch/i);
  } finally {
    await new Promise((r) => s.close(r));
  }
});

test('the default scan is llama.cpp :8080 then :9000–:9090', () => {
  assert.deepEqual(llmScanPorts().slice(0, 3), [8080, 8081, 9000]);
  assert.equal(LLM_PORTS[0], 9000);
  assert.equal(LLM_PORTS.at(-1), 9090);
  assert.equal(LLM_PORTS.includes(8765), false);
  assert.equal(LLM_PORTS.includes(11434), false);
});

test('a /api/agents listener is named as matrix-safe, not a generic HTTP 404', async () => {
  const s = createServer((req, res) => {
    if (req.url === '/api/agents') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        agents: [{ file: 'developer.json', name: 'Developer' }],
      }));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const port = s.address().port;
  try {
    const out = await discoverLlms({ ports: [port], timeoutMs: 400 });
    assert.equal(out.servers.length, 0);
    assert.equal(out.missed[0].port, port);
    assert.match(out.missed[0].error, /matrix-safe/);
    assert.match(out.missed[0].error, /llama-server/i);
  } finally {
    await new Promise((r) => s.close(r));
  }
});
