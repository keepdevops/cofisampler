// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The web UI's HTTP surface: what the browser actually hits.
 *
 *   node --test ui/server/server-web.test.mjs
 */

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './server.mjs';

const server = startServer({ port: 42181, log: () => {} });
const port = await server.ready;
const base = `http://127.0.0.1:${port}`;

after(() => server.close());

test('HTML and JS are not cached — a stale tab is a mixed-module crash', async () => {
  const page = await fetch(`${base}/`);
  assert.match(page.headers.get('cache-control') || '', /no-store/);
  const js = await fetch(`${base}/app.js`);
  assert.match(js.headers.get('cache-control') || '', /no-store/);
});

test('Node will not drop a request that runs longer than five minutes', async () => {
  assert.equal(server.requestTimeout, 0);
});

test('localhost over IPv6 reaches the same UI', async () => {
  const res = await fetch(`http://[::1]:${port}/`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /cofisample/);
});

test('/api/llm reports servers and misses, never a 500', async () => {
  const res = await fetch(`${base}/api/llm`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(Array.isArray(body.servers));
  assert.ok(Array.isArray(body.missed));
  assert.equal(body.error, null);
});

test('/api/help is the same topics as cofisample help', async () => {
  const { topicIds } = await import('../cli/help.mjs');
  const res = await fetch(`${base}/api/help`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.topics.map((t) => t.id), topicIds());
  assert.ok(body.topics[0].title);
  assert.ok(body.topics[0].lines.length);
});

test('the HTML ships an Advanced chat panel', async () => {
  const html = await (await fetch(`${base}/`)).text();
  assert.match(html, /id="agentchat"/);
  assert.match(html, /id="agentsend"/);
});

test('/api/chat without a URL names the fix', async () => {
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.match(body.error, /URL/);
});

test('the HTML ships a tour path map', async () => {
  const html = await (await fetch(`${base}/`)).text();
  assert.match(html, /id="tourmap"/);
});

test('the beat-path mapper is the same file the tests import', async () => {
  const res = await fetch(`${base}/compute/explore/tour-map.mjs`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /export function tourMap/);
});

test('the chat SSE parser is the same file the tests import', async () => {
  const res = await fetch(`${base}/compute/llm/chat-parse.mjs`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /export function parseJsonValues/);
});

test('/api/voices reports every provider, and never omits an unusable one', async () => {
  const res = await fetch(`${base}/api/voices`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(Array.isArray(body.providers));
  const names = body.providers.map((p) => p.name);
  for (const n of ['say', 'local', 'cloud']) assert.ok(names.includes(n), n);
  // An engine that is not installed is reported as unavailable WITH a reason,
  // never omitted: a picker that silently hides an engine looks broken.
  for (const p of body.providers) {
    if (!p.available) assert.ok(p.reason && p.reason.length > 0, `${p.name} needs a reason`);
    assert.ok(Array.isArray(p.voices));
  }
});

test('/api/connect refuses a typed name that cannot be a profile directory', async () => {
  // The DERIVED name is sanitised (`hostname.replace(/[^a-z0-9]+/gi, '-')`); a
  // typed one used to go straight through, and it becomes both a directory and,
  // later, a store filename. So the web path could scaffold `profiles/grok
  // movies/` successfully and only fail 40s into the first tour, leaving a
  // profile that can never build. Refused where the name is accepted instead.
  const res = await fetch(`${base}/api/connect`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'http://127.0.0.1:1/', name: 'grok movies' }),
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.match(body.error || '', /try "grok-movies"/);
});
