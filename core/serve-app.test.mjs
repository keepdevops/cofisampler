/**
 * Booting the application under test.
 *
 * The failure this replaces is a 40-second capture of a connection-refused page,
 * so the tests here are about the two things that make that happen: deciding
 * whether something is already answering, and failing loudly with the app's own
 * output when it never does.
 *
 *   npm test        (node --test core/serve-app.test.mjs)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeServe, waitForUrl, startApp } from './serve-app.mjs';

/** A listening server and its URL, closed by the returned stop(). */
async function listening(handler = (_q, s) => s.end('ok')) {
  const server = createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return { url: `http://127.0.0.1:${port}/`, port, stop: () => new Promise((r) => server.close(r)) };
}

/** A port nothing is listening on. */
async function freePort() {
  const s = await listening();
  await s.stop();
  return s.port;
}

const SPEC = { video: { url: 'http://127.0.0.1:5170/' } };

test('no serve block is not an error — most profiles point at a running app', () => {
  assert.equal(normalizeServe(undefined, SPEC), null);
  assert.equal(normalizeServe(null, SPEC), null);
});

test('a command string becomes argv, and is never handed to a shell', () => {
  const s = normalizeServe({ command: 'python -m flask --app "my app" run' }, SPEC);
  assert.deepEqual(s.argv, ['python', '-m', 'flask', '--app', 'my app', 'run']);
});

test('an argv array passes through untouched', () => {
  const s = normalizeServe({ command: ['python', 'app.py'] }, SPEC);
  assert.deepEqual(s.argv, ['python', 'app.py']);
});

test('the url defaults to the one the video is already pointed at', () => {
  const s = normalizeServe({ command: 'python app.py' }, SPEC);
  assert.equal(s.url, 'http://127.0.0.1:5170/');
  assert.equal(normalizeServe({ command: 'x', url: 'http://localhost:9/' }, SPEC).url,
    'http://localhost:9/');
});

test('a malformed serve block is refused by name, not silently ignored', () => {
  assert.throws(() => normalizeServe({}, SPEC), /serve\.command/);
  assert.throws(() => normalizeServe({ command: '' }, SPEC), /serve\.command/);
  assert.throws(() => normalizeServe({ command: '   ' }, SPEC), /serve\.command/);
  assert.throws(() => normalizeServe({ command: ['python', 7] }, SPEC), /serve\.command/);
  assert.throws(() => normalizeServe({ command: 'x', timeoutMs: 0 }, SPEC), /serve\.timeoutMs/);
  assert.throws(() => normalizeServe({ command: 'x', url: 5 }, SPEC), /serve\.url/);
  // No url anywhere: there is nothing to wait for, which would hang for the
  // whole timeout and then blame the app.
  assert.throws(() => normalizeServe({ command: 'x' }, {}), /serve\.url/);
});

test('waitForUrl accepts any answer at all — a 404 still proves a server is up', async () => {
  const s = await listening((_q, res) => { res.statusCode = 404; res.end('nope'); });
  try {
    assert.equal(await waitForUrl(s.url, { timeoutMs: 3000 }), true);
  } finally { await s.stop(); }
});

test('waitForUrl gives up rather than hanging when nothing ever answers', async () => {
  const port = await freePort();
  const began = Date.now();
  assert.equal(await waitForUrl(`http://127.0.0.1:${port}/`, { timeoutMs: 400 }), false);
  assert.ok(Date.now() - began < 3000, 'it must return near its own timeout');
});

test('an app that is already answering is reused, and nothing is spawned', async () => {
  const s = await listening();
  const marker = join(mkdtempSync(join(tmpdir(), 'cofisample-serve-')), 'spawned');
  try {
    const app = await startApp(
      normalizeServe({ command: ['node', '-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'x')`], url: s.url }, SPEC),
      { log: () => {} });
    assert.equal(app.reused, true);
    assert.equal(existsSync(marker), false, 'a second copy of the app must not be started');
    await app.stop();
    // stop() must not kill a server it did not start.
    assert.equal(await waitForUrl(s.url, { timeoutMs: 1000 }), true);
  } finally { await s.stop(); }
});

test('the app is started, waited for, and stopped again', async () => {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}/`;
  const app = await startApp(normalizeServe({
    command: ['node', '-e', `require('node:http').createServer((q,s)=>s.end('ok')).listen(${port},'127.0.0.1')`],
    url,
  }, SPEC), { log: () => {} });

  assert.equal(app.reused, false);
  assert.equal(await waitForUrl(url, { timeoutMs: 2000 }), true, 'it should be answering by now');
  await app.stop();
  assert.equal(await waitForUrl(url, { timeoutMs: 500 }), false, 'stop() must leave nothing listening');
});

test('a command that dies names itself and quotes what it printed', async () => {
  const port = await freePort();
  await assert.rejects(
    () => startApp(normalizeServe({
      command: ['node', '-e', 'console.error("ModuleNotFoundError: No module named flask"); process.exit(1)'],
      url: `http://127.0.0.1:${port}/`,
      timeoutMs: 4000,
    }, SPEC), { log: () => {} }),
    (err) => {
      assert.match(err.message, /serve/);
      assert.match(err.message, /ModuleNotFoundError/, 'the app own words are the fix');
      return true;
    });
});

test('an app that never answers is killed rather than left running', async () => {
  const port = await freePort();
  await assert.rejects(
    () => startApp(normalizeServe({
      // Alive, but listening on nothing — the hang this whole stage exists to catch.
      command: ['node', '-e', 'setInterval(() => {}, 1000)'],
      url: `http://127.0.0.1:${port}/`,
      timeoutMs: 700,
    }, SPEC), { log: () => {} }),
    /never answered|did not answer/);
});
