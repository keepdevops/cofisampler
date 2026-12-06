// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Advanced / doctor startup copy must follow beats.json's live URL.
 *
 *   node --test data/profile-startup.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { alignStartup, loadProfile } from './profile.mjs';
import { scaffoldFor } from '../compute/driver/index.mjs';

test('a stale :7788 wait-line is rewritten to the beats.json widgets URL', () => {
  const steps = alignStartup(
    [
      'start aigui with the cofisample bridge enabled:  COFISAMPLE_BRIDGE_PORT=7788 /x/aigui',
      'wait for http://127.0.0.1:7788/widgets to answer',
    ],
    {
      video: { url: 'http://127.0.0.1:8765/widgets' },
      driver: { name: 'imgui', port: 8765 },
    },
  );
  assert.match(steps.join('\n'), /8765/);
  assert.doesNotMatch(steps.join('\n'), /7788/);
});

test('HEROCAP_BRIDGE_PORT in a hand-written step tracks the same port', () => {
  const steps = alignStartup(
    ['HEROCAP_BRIDGE_PORT=7788 /Users/caribou/aigui/build/aigui'],
    { video: { url: 'http://localhost:8765/widgets' }, driver: { port: 8765 } },
  );
  assert.equal(steps[0], 'HEROCAP_BRIDGE_PORT=8765 /Users/caribou/aigui/build/aigui');
});

test('imgui scaffold takes the port from the URL when driver.port is absent', () => {
  const steps = scaffoldFor('imgui').startupSteps(
    { name: 'imgui' },
    'aigui',
    'http://127.0.0.1:8765/widgets',
  );
  assert.match(steps.join('\n'), /8765/);
  assert.doesNotMatch(steps.join('\n'), /7788/);
});

/* ── kind ─────────────────────────────────────────────────────────────────── */

/** Write a loadable profile directory and hand back its path. */
function profileDir(fields) {
  const dir = mkdtempSync(join(tmpdir(), 'cofisample-kind-'));
  writeFileSync(join(dir, 'beats.json'), JSON.stringify({
    video: { url: 'http://127.0.0.1:3000' },
    beats: [{ id: 'open', action: 'goto' }],
  }));
  writeFileSync(join(dir, 'profile.mjs'),
    `export default ${JSON.stringify({ name: 'x', beats: './beats.json', ...fields })};\n`);
  return dir;
}

test('kind defaults to own-app and rejects an unknown value', async () => {
  // Default rather than required, because every profile written before
  // third-party mode existed has no kind and must keep loading unchanged.
  const dir = profileDir({});
  try {
    assert.equal((await loadProfile(dir)).kind, 'own-app');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const bad = profileDir({ kind: 'someone-elses' });
  try {
    await assert.rejects(() => loadProfile(bad), /kind.*own-app.*third-party/i);
  } finally {
    rmSync(bad, { recursive: true, force: true });
  }
});

test('kind: third-party survives the load', async () => {
  const dir = profileDir({ kind: 'third-party' });
  try {
    assert.equal((await loadProfile(dir)).kind, 'third-party');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
