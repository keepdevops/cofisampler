/**
 * The preview server's routing, tested for one specific failure it produced:
 * visiting "/" served player/index.html directly, so the browser resolved the
 * page's relative asset URLs (player.js, audio.js, player.css) against "/" and
 * got a 404 for every one. The result was not an obvious error — it was a shell
 * with the placeholder title, 0:00/0:00 and dead controls, which reads as "the
 * video is broken" rather than "the scripts did not load".
 *
 * Spawns the real server rather than unit-testing a route table, because the
 * bug lived in the interaction between the route and the page's relative URLs.
 *
 *   npm test        (node --test core/serve.test.mjs)
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let BASE;
let child;

/**
 * A port this test held a moment ago, never a fixed one. 44173 used to be
 * hard-coded, so a server orphaned by an interrupted run kept it, and the next
 * run's readiness poll talked to that one — or, if it accepted and never
 * answered, waited on it forever. Not 0: serve.mjs reads 0 as "no port given"
 * and falls back to 4173, the real preview's.
 */
async function freePort() {
  const s = createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

before(async () => {
  const port = await freePort();
  child = spawn(process.execPath, [join(ROOT, 'player', 'serve.mjs'), String(port)], {
    cwd: ROOT,
    env: { ...process.env, COFISAMPLE_DIST: join(ROOT, 'profiles', 'demo-app', 'dist') },
    // Piped, not ignored: an EADDRINUSE or a crash on startup was invisible,
    // and the only symptom was a poll that never got an answer.
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let said = '';
  child.stdout.on('data', (d) => { said += d; });
  child.stderr.on('data', (d) => { said += d; });

  // Wait for the server to SAY where it is listening, rather than polling a
  // port and hoping the thing that answers is ours. Bounded, and an early exit
  // fails at once with the server's own words.
  const bound = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`serve.mjs did not report a port within 10s:\n${said}`)), 10_000);
    child.stdout.on('data', () => {
      const m = /localhost:(\d+)\//.exec(said);
      if (m) { clearTimeout(timer); resolve(Number(m[1])); }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`serve.mjs exited ${code} before listening:\n${said}`));
    });
  });
  BASE = `http://127.0.0.1:${bound}`;
});

after(() => child?.kill());
// after() does not run if the runner cancels this file; the server must not
// outlive it either way.
process.once('exit', () => child?.kill());

test('/ redirects rather than serving the page, so relative assets resolve', async () => {
  const res = await fetch(`${BASE}/`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/player/index.html');
});

test('/player and /player/ redirect the same way', async () => {
  for (const path of ['/player', '/player/']) {
    const res = await fetch(`${BASE}${path}`, { redirect: 'manual' });
    assert.equal(res.status, 302, `${path} should redirect`);
    assert.equal(res.headers.get('location'), '/player/index.html');
  }
});

test('the query string survives the redirect, so ?manifest= still works', async () => {
  const res = await fetch(`${BASE}/?manifest=https://example.com/m.json`, { redirect: 'manual' });
  assert.equal(res.headers.get('location'),
    '/player/index.html?manifest=https://example.com/m.json');
});

test('following the redirect yields a page whose every script is reachable', async () => {
  const res = await fetch(`${BASE}/`);
  assert.equal(res.status, 200);
  const html = await res.text();

  // The assets the page names, resolved the way a browser would from the URL it
  // was finally served at (/player/index.html) — this is the exact step that
  // used to 404.
  // Relative references only: the page also carries an inline data: favicon and
  // may carry absolute URLs, neither of which the server is asked for.
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1])
    .filter((u) => !/^[a-z][a-z0-9+.-]*:/i.test(u) && !u.startsWith('//') && !u.startsWith('/'));
  // Asserted generically rather than by naming individual files: the point is
  // that whatever the page references resolves, not which scripts exist today.
  assert.ok(refs.includes('player.js'), 'the page should reference its script');
  assert.ok(refs.length >= 3, `expected several local assets, got ${refs.join(', ')}`);

  for (const ref of refs) {
    const asset = await fetch(`${BASE}/player/${ref}`);
    assert.equal(asset.status, 200, `/player/${ref} should be served, got ${asset.status}`);
  }
});

test('subtitle sidecars are served as text/vtt, or a <track> is refused', async () => {
  const res = await fetch(`${BASE}/dist/hero.vtt`);
  if (res.status === 404) return;   // dist not built in this checkout
  assert.match(res.headers.get('content-type'), /text\/vtt/);
});

test('a traversal attempt cannot escape the served roots', async () => {
  const res = await fetch(`${BASE}/../../etc/passwd`, { redirect: 'manual' });
  assert.ok(res.status === 404 || res.status === 301 || res.status === 302,
    `expected a refusal, got ${res.status}`);
});
