// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { listenOnFreePort, alsoListenIpv6 } from './listen.mjs';

/** A server holding a port, so the next bind has to deal with it. */
async function hold(port) {
  const s = createServer(() => {});
  s.on('error', () => {});
  await new Promise((r, j) => { s.once('error', j); s.listen(port, '127.0.0.1', r); });
  return s;
}

/**
 * Close whatever is still listening. Called from `finally`: a failed assertion
 * used to skip the closes after it, and the open servers kept this file's
 * process alive, so `npm test` never finished instead of reporting a failure.
 */
const shut = (...servers) => Promise.all(servers.filter((s) => s?.listening)
  .map((s) => new Promise((r) => s.close(r))));

/** Any free port, so these tests never collide with a real cofisample. */
async function freePort() {
  const s = createServer(() => {});
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

test('binds the requested port when it is free', async () => {
  const want = await freePort();
  const s = createServer(() => {});
  try {
    const got = await listenOnFreePort(s, { port: want });
    assert.equal(got, want);
  } finally {
    await shut(s);
  }
});

test('moves past a busy port instead of dying on EADDRINUSE', async () => {
  const want = await freePort();
  const blocker = await hold(want);
  const s = createServer(() => {});
  try {
    const got = await listenOnFreePort(s, { port: want });
    // Upward, not exactly want + 1: test files run in parallel, and another
    // one holding want + 1 for a moment is the very case being handled.
    assert.ok(got > want, `expected a port above ${want}, got ${got}`);
  } finally {
    await shut(s, blocker);
  }
});

test('says so when it moves — a silent move is a URL that is wrong', async () => {
  const want = await freePort();
  const blocker = await hold(want);
  const lines = [];
  const s = createServer(() => {});
  try {
    await listenOnFreePort(s, { port: want, log: (m) => lines.push(m) });
    assert.match(lines.join('\n'), new RegExp(`${want} was busy`));
  } finally {
    await shut(s, blocker);
  }
});

test('an explicitly requested port is never moved off', async () => {
  const want = await freePort();
  const blocker = await hold(want);
  const s = createServer(() => {});
  try {
    await assert.rejects(
      () => listenOnFreePort(s, { port: want, explicit: true }),
      /already in use/);
  } finally {
    await shut(s, blocker);
  }
});

test('gives up with a usable message when the whole span is taken', async () => {
  const want = await freePort();
  const blocker = await hold(want);
  const s = createServer(() => {});
  try {
    await assert.rejects(
      () => listenOnFreePort(s, { port: want, span: 0 }),
      /Pass --port with one that is free/);
  } finally {
    await shut(s, blocker);
  }
});

test('a nonsense port is refused rather than bound', async () => {
  const s = createServer(() => {});
  await assert.rejects(() => listenOnFreePort(s, { port: 'eighty' }), /not a port number/);
  await assert.rejects(() => listenOnFreePort(s, { port: 99999 }), /not a port number/);
});

test('long requests are not cut at Node\'s five-minute default', async () => {
  // Tours, captures and SSE streams exceed 300s. The default requestTimeout
  // then drops the socket, the tab shows a disconnect, and res.on('close')
  // SIGTERMs the child mid-capture.
  const s = createServer(() => {});
  try {
    await listenOnFreePort(s, { port: await freePort() });
    assert.equal(s.requestTimeout, 0);
  } finally {
    await shut(s);
  }
});

test('the same port answers on ::1 so localhost works', async () => {
  const s = createServer((_q, r) => r.end('ok'));
  let v6;
  try {
    const port = await listenOnFreePort(s, { port: await freePort() });
    v6 = await alsoListenIpv6(() => createServer((_q, r) => r.end('ok')), port);
    const res = await fetch(`http://[::1]:${port}/`);
    assert.equal(await res.text(), 'ok');
  } finally {
    v6?.closeAllConnections?.();
    s.closeAllConnections?.();
    await shut(v6, s);
  }
});

test('a taken ::1 is a refusal, not an IPv4-only listen', async () => {
  // localhost resolves to ::1 first. Binding only 127.0.0.1 is the disconnect.
  const port = await freePort();
  const blocker = createServer(() => {});
  await new Promise((r, j) => {
    blocker.once('error', j);
    blocker.listen(port, '::1', r);
  });
  try {
    await assert.rejects(
      () => alsoListenIpv6(() => createServer(() => {}), port),
      /\[::1\]/);
  } finally {
    await new Promise((r) => blocker.close(r));
  }
});
