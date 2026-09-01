/**
 * Advanced / doctor startup copy must follow beats.json's live URL.
 *
 *   node --test core/profile-startup.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { alignStartup, loadProfile } from './profile.mjs';
import { scaffoldFor } from './driver/index.mjs';
import { normalizeServe } from './serve-app.mjs';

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

// ── serve: the executable half of startup ───────────────────────────────────
//
// `startup` is prose a human follows; `serve` is a command cofisample runs. A
// typo in it must fail at load, naming the field, not 40s into a recording.

test('a profile serve block is validated at load and resolved against the profile', () => {
  const spec = { video: { url: 'http://127.0.0.1:5050/' } };
  const ok = normalizeServe({ command: 'python app.py', cwd: '.' }, spec);
  assert.deepEqual(ok.argv, ['python', 'app.py']);
  assert.equal(ok.url, 'http://127.0.0.1:5050/');
  assert.equal(ok.reuse, true);

  assert.throws(() => normalizeServe({ command: [] }, spec), /serve\.command/);
  assert.throws(() => normalizeServe('python app.py', spec), /"serve" must be an object/);
});

test('loadProfile refuses a malformed serve block, naming the field', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cofisample-profile-'));
  writeFileSync(join(dir, 'beats.json'), JSON.stringify({
    video: { width: 1600, height: 900, fps: 30, url: 'http://127.0.0.1:5050/' },
    beats: [{ id: 'a', action: 'hold', hold: 1 }],
  }));
  const profile = (serve) => `export default {
    name: 'temp', beats: './beats.json', serve: ${serve},
  };\n`;

  writeFileSync(join(dir, 'profile.mjs'), profile('{ command: 7 }'));
  await assert.rejects(() => loadProfile(join(dir, 'profile.mjs')), /serve\.command/);

  // A good one loads, tokenised, with cwd resolved against the profile — a
  // relative cwd means "beside the profile", never "wherever cofisample was run".
  writeFileSync(join(dir, 'profile.mjs'), profile("{ command: 'python app.py', cwd: '.' }"));
  const p = await loadProfile(join(dir, 'profile.mjs'));
  assert.deepEqual(p.serve.argv, ['python', 'app.py']);
  assert.equal(p.serve.url, 'http://127.0.0.1:5050/');
  assert.equal(p.serve.cwd, dir);

  // No serve block is the common case and must stay null, not a stub object.
  writeFileSync(join(dir, 'profile.mjs'), "export default { name: 'temp', beats: './beats.json' };\n");
  assert.equal((await loadProfile(join(dir, 'profile.mjs'))).serve, null);
});
