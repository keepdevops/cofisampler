/**
 * What a local OpenAI-compatible server looks like when we ask /v1/models.
 *
 *   node --test core/llm/discover.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { parseModels, isChatModel, discoverLlms, LLM_PORTS, parsePortSpec } from './discover.mjs';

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
  // A port we HELD and then released, never `port + 1`. The next ephemeral port
  // is exactly what the OS hands the next listener, so probing it reaches into
  // whatever test file is running beside this one — which is how a stray GET
  // for /v1/models ended up at another suite's stub and failed it.
  const spare = createServer();
  await new Promise((r) => spare.listen(0, '127.0.0.1', r));
  const closed = spare.address().port;
  await new Promise((r) => spare.close(r));
  try {
    const out = await discoverLlms({ ports: [port, closed], timeoutMs: 200 });
    assert.deepEqual(out.servers, [{
      port,
      url: `http://127.0.0.1:${port}/v1`,
      models: [{ id: 'qwen2.5' }],
    }]);
    assert.equal(out.missed.length, 1);
    assert.equal(out.missed[0].port, closed);
    assert.match(out.missed[0].error, /no answer|ECONNREFUSED|fetch/i);
  } finally {
    await new Promise((r) => s.close(r));
  }
});

test('the scan includes llama.cpp :8080 and :8086–:8088, not embeddings :8090', () => {
  assert.equal(LLM_PORTS.includes(8080), true);
  assert.equal(LLM_PORTS.includes(8086), true);
  assert.equal(LLM_PORTS.includes(8087), true);
  assert.equal(LLM_PORTS.includes(8088), true);
  assert.equal(LLM_PORTS.includes(8090), false);
  assert.equal(LLM_PORTS[0], 8080);
  assert.equal(LLM_PORTS.at(-1), 9090);
  assert.equal(LLM_PORTS.includes(9000), true);
  assert.equal(LLM_PORTS.includes(8765), false);
  assert.equal(LLM_PORTS.includes(8092), false);
});

test('the scan includes Ollama, LM Studio and vLLM on their stock ports', () => {
  // Each speaks GET /v1/models; scanned by default so a picker on a machine
  // running one of them is not empty until COFISAMPLE_LLM_PORTS is set.
  for (const port of [11434, 1234, 8000]) {
    assert.equal(LLM_PORTS.includes(port), true, `:${port} should be scanned`);
  }
  // After llama.cpp's own doors, so its picks still come first.
  assert.ok(LLM_PORTS.indexOf(8088) < LLM_PORTS.indexOf(11434));
});

test('COFISAMPLE_LLM_PORTS parses ports and lo-hi ranges', () => {
  assert.deepEqual(parsePortSpec('8080-8082,11434'), [8080, 8081, 8082, 11434]);
  assert.deepEqual(parsePortSpec(' 9001 , 9003 '), [9001, 9003]);
});

test('COFISAMPLE_LLM_PORTS names the fix instead of silently falling back', () => {
  assert.throws(() => parsePortSpec('8080-abc'), /not a port or a lo-hi range/);
  assert.throws(() => parsePortSpec('9010-9000'), /start after its end/);
  assert.throws(() => parsePortSpec('  '), /names no ports/);
});

test('discoverLlms uses COFISAMPLE_LLM_PORTS over the default band when set', async () => {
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
  const prev = process.env.COFISAMPLE_LLM_PORTS;
  process.env.COFISAMPLE_LLM_PORTS = String(port);
  try {
    const out = await discoverLlms({ timeoutMs: 200 });
    assert.equal(out.servers.length, 1);
    assert.equal(out.servers[0].port, port);
  } finally {
    if (prev === undefined) delete process.env.COFISAMPLE_LLM_PORTS;
    else process.env.COFISAMPLE_LLM_PORTS = prev;
    await new Promise((r) => s.close(r));
  }
});

test('llama.cpp GET /health with status ok is a chat door even without /v1/models', async () => {
  const s = createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const port = s.address().port;
  try {
    const out = await discoverLlms({ ports: [port], timeoutMs: 400 });
    assert.equal(out.servers.length, 1);
    assert.equal(out.servers[0].port, port);
    assert.equal(out.servers[0].url, `http://127.0.0.1:${port}/v1`);
    assert.deepEqual(out.servers[0].models, []);
  } finally {
    await new Promise((r) => s.close(r));
  }
});

test('GET /v1/chat/completions that is not 404 is a chat door', async () => {
  const s = createServer((req, res) => {
    if (req.url === '/v1/chat/completions') {
      res.writeHead(405, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'POST only' } }));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const port = s.address().port;
  try {
    const out = await discoverLlms({ ports: [port], timeoutMs: 400 });
    assert.equal(out.servers.length, 1);
    assert.equal(out.servers[0].port, port);
  } finally {
    await new Promise((r) => s.close(r));
  }
});

test('an embeddings-only /v1/models is a miss, even when /health is ok', async () => {
  const s = createServer((req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'nomic-embed-text-v1.5.f16.gguf' }] }));
      return;
    }
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const port = s.address().port;
  try {
    const out = await discoverLlms({ ports: [port], timeoutMs: 400 });
    assert.equal(out.servers.length, 0);
    assert.match(out.missed[0].error, /no chat models/);
  } finally {
    await new Promise((r) => s.close(r));
  }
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
