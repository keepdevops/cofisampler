// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseAppUrl } from './app-url.mjs';

test('an http(s) URL passes through unchanged', () => {
  assert.equal(parseAppUrl('http://localhost:3000'), 'http://localhost:3000');
  assert.equal(parseAppUrl('https://getbootstrap.com/docs/5.3/components/buttons/'),
    'https://getbootstrap.com/docs/5.3/components/buttons/');
  assert.equal(parseAppUrl('  http://127.0.0.1:8080/app?a=b  '), 'http://127.0.0.1:8080/app?a=b');
});

test('a host with no scheme gets http://, not a DNS lookup of "localhost:3000"', () => {
  assert.equal(parseAppUrl('localhost:3000'), 'http://localhost:3000');
  assert.equal(parseAppUrl('127.0.0.1:4180/widgets'), 'http://127.0.0.1:4180/widgets');
  assert.equal(parseAppUrl('example.test/app'), 'http://example.test/app');
});

test('a URL pasted inside another is refused, and the message carries the one meant', () => {
  // The web UI prefills http://localhost:3000; pasting into the middle of it
  // leaves the scheme in front and the port behind. Chromium resolves the host
  // "https" and reports ERR_NAME_NOT_RESOLVED, which names neither half.
  assert.throws(
    () => parseAppUrl('http://https://getbootstrap.com/docs/5.3/components/buttons/:3000'),
    (err) => {
      assert.match(err.message, /two URLs/);
      assert.match(err.message, /https:\/\/getbootstrap\.com\/docs\/5\.3\/components\/buttons\/(?!:3000)/);
      return true;
    },
  );
  assert.throws(() => parseAppUrl('http://http://localhost:3000'), /two URLs/);
});

test('only http(s) reach a driver', () => {
  assert.throws(() => parseAppUrl('file:///etc/passwd'), /http\(s\)/);
  assert.throws(() => parseAppUrl('javascript:alert(1)'), /http\(s\)/);
  assert.throws(() => parseAppUrl('ftp://example.test/x'), /http\(s\)/);
});

test('a value that would become a second flag, or no value at all, is refused', () => {
  assert.throws(() => parseAppUrl('--profile'), /URL/);
  assert.throws(() => parseAppUrl(''), /URL/);
  assert.throws(() => parseAppUrl('   '), /URL/);
  assert.throws(() => parseAppUrl(undefined), /URL/);
});

test('a scheme with no host is refused rather than probed', () => {
  assert.throws(() => parseAppUrl('http://'), /URL/);
  assert.throws(() => parseAppUrl('http:///docs'), /URL/);
});

test('any host and any port, not localhost and not 3000', () => {
  // Nothing here is a special case; they are listed because each one is a
  // shape that a scheme-less or hand-typed URL arrives in.
  const same = [
    'http://localhost:1', 'http://localhost:65535', 'http://192.168.1.7:5173',
    'http://[::1]:4180/', 'https://example.com:9443/a/b?q=1#f',
    'http://my-box.local:31337/app', 'http://user:pw@host:1234/x',
    'HTTP://Example.COM:8080/X', 'http://localhost:3000/#/dash',
  ];
  for (const u of same) assert.equal(parseAppUrl(u), u, u);

  assert.equal(parseAppUrl('[::1]:4180'), 'http://[::1]:4180');
  assert.equal(parseAppUrl('10.0.0.4:9999/app'), 'http://10.0.0.4:9999/app');
});

test('a port on its own means localhost, because a bare number is not a host', () => {
  // `new URL('http://3000')` is the host 0.0.11.184 — a plausible-looking
  // lookup of somewhere nobody meant, which is the failure this file exists
  // to stop. A number is a port; only a port.
  assert.equal(parseAppUrl('3000'), 'http://localhost:3000');
  assert.equal(parseAppUrl(':4180'), 'http://localhost:4180');
  assert.equal(parseAppUrl('8080'), 'http://localhost:8080');
});

test('a port outside the range says so, rather than "wants a URL"', () => {
  assert.throws(() => parseAppUrl('http://host:99999'), /port/);
  assert.throws(() => parseAppUrl('host:70000'), /port/);
});
