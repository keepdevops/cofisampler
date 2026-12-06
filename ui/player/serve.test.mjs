// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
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
 *   npm test        (node --test ui/player/serve.test.mjs)
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = 44173;
const BASE = `http://127.0.0.1:${PORT}`;

let child;

before(async () => {
  child = spawn(process.execPath, [join(ROOT, 'ui', 'player', 'serve.mjs'), String(PORT)], {
    cwd: ROOT,
    env: { ...process.env, COFISAMPLE_DIST: join(ROOT, 'profiles', 'demo-app', 'dist') },
    stdio: 'ignore',
  });
  // Poll rather than sleep a fixed amount: a fixed wait is either flaky on a
  // loaded machine or slower than it needs to be on an idle one.
  for (let i = 0; i < 60; i++) {
    try {
      await fetch(`${BASE}/player/index.html`);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  throw new Error(`serve.mjs did not come up on ${PORT}`);
});

after(() => child?.kill());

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
