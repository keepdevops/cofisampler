// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Choosing a driver from what a URL actually answers with.
 *
 * A bridge port looks like any other localhost URL. Opening it in Chromium
 * films the JSON dump and reports success — that is the silent failure
 * tour-command.test.mjs exists to pin at the tour seam. This is the same
 * rule at the Connect / Look-at-it seam, where there is no --driver flag.
 *
 *   node --test compute/driver/probe-target.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  isBridgePayload, probeKindFromPeek, peekBridge, probeTarget, driverFromConnect,
  scaffoldDriver,
} from './probe-target.mjs';

const FIXTURE = JSON.parse(readFileSync(new URL('./imgui-bridge.fixture.json', import.meta.url)));

test('a recorded aigui /widgets body is the imgui bridge', () => {
  assert.equal(isBridgePayload(FIXTURE), true);
  assert.equal(probeKindFromPeek(FIXTURE), 'imgui');
});

test('HTML, a random JSON object, or a failed fetch is the browser', () => {
  assert.equal(probeKindFromPeek(null), 'browser');
  assert.equal(probeKindFromPeek({ title: 'Home', buttons: [] }), 'browser');
  assert.equal(isBridgePayload({ window: { w: 10 }, items: [] }), false, 'window needs h too');
  assert.equal(isBridgePayload({ window: { w: 10, h: 10 } }), false, 'items must be an array');
});

test('peeking a bridge URL returns the payload, not a thrown fetch', async () => {
  const fetchFn = async () => ({ ok: true, json: async () => FIXTURE });
  const peeked = await peekBridge('http://127.0.0.1:8765/widgets', { fetchFn });
  assert.equal(peeked.window.w, 1400);
});

test('peeking a web page that is not JSON is null — Chromium still has a job', async () => {
  const fetchFn = async () => ({
    ok: true,
    json: async () => { throw new Error('Unexpected token <'); },
  });
  assert.equal(await peekBridge('http://localhost:3000', { fetchFn }), null);
});

test('Look at it uses the imgui probe when the URL answers as a bridge', async () => {
  const fetchFn = async () => ({ ok: true, json: async () => FIXTURE });
  const found = await probeTarget('http://127.0.0.1:8765/widgets', {
    fetchFn,
    probeImgui: async (url) => ({ url, buttons: [{ text: 'Run' }] }),
    probeBrowser: async () => { throw new Error('must not open Chromium on a bridge'); },
  });
  assert.equal(found.driver, 'imgui');
  assert.equal(found.buttons[0].text, 'Run');
});

test('Look at it still opens Chromium when the URL is a web page', async () => {
  const fetchFn = async () => ({
    ok: true,
    json: async () => { throw new Error('not json'); },
  });
  const found = await probeTarget('http://localhost:3000', {
    fetchFn,
    probeImgui: async () => { throw new Error('must not use imgui on a web page'); },
    probeBrowser: async (url) => ({ url, driver: 'cdp', buttons: [{ text: 'Login' }] }),
  });
  assert.equal(found.driver, 'cdp');
  assert.equal(found.buttons[0].text, 'Login');
});

test('--driver cdp is honoured even when the URL answers as a bridge', async () => {
  // Same rule as walkKindFor: someone pointing Chromium at the JSON on purpose
  // is debugging the bridge, and second-guessing them makes that impossible.
  const found = await probeTarget('http://127.0.0.1:8765/widgets', {
    driver: 'cdp',
    fetchFn: async () => { throw new Error('must not peek when the driver is named'); },
    probeImgui: async () => { throw new Error('must not use imgui'); },
    probeBrowser: async (url) => ({ url, driver: 'cdp' }),
  });
  assert.equal(found.driver, 'cdp');
});

test('Connect tours through imgui when Look at it already saw the bridge', () => {
  assert.equal(driverFromConnect({ probe: { driver: 'imgui' } }), 'imgui');
  assert.equal(driverFromConnect({ url: 'http://localhost:3000' }), undefined);
  assert.equal(driverFromConnect({ driver: 'cdp', probe: { driver: 'imgui' } }), 'cdp');
});

test('a bridge URL writes an imgui driver block with that port', () => {
  assert.deepEqual(
    scaffoldDriver('imgui', 'http://127.0.0.1:8765/widgets'),
    { name: 'imgui', port: 8765 });
  assert.equal(scaffoldDriver('cdp', 'http://localhost:3000'), undefined);
});
