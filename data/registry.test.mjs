// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The app picker is the registry plus profiles sitting on disk. Connecting a
 * new app must make it selectable without forgetting the ones already there.
 *
 *   node --test data/registry.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { discoverProfiles, mergeAppLists } from './registry.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

/** A throwaway checkout with one or more profiles/<name>/ trees. */
function checkout(names) {
  const root = mkdtempSync(join(tmpdir(), 'cofisample-apps-'));
  for (const name of names) {
    const dir = join(root, 'profiles', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'profile.mjs'), `export default { name: '${name}', beats: './beats.json' };\n`);
    writeFileSync(join(dir, 'beats.json'), JSON.stringify({
      video: { url: `http://localhost/${name}` },
      beats: [{ id: '01-open', action: 'goto', hold: 1 }],
    }));
  }
  return root;
}

test('profiles on disk are found even when the registry has never heard of them', () => {
  const root = checkout(['alpha', 'beta']);
  try {
    const found = discoverProfiles(root);
    assert.deepEqual(found.map((a) => a.name).sort(), ['alpha', 'beta']);
    assert.ok(found.every((a) => a.exists));
    assert.ok(found.every((a) => a.dir.endsWith(join('profiles', a.name)) || a.dir.includes(`/profiles/${a.name}`)));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a folder without profile.mjs is not an app', () => {
  const root = checkout(['real']);
  mkdirSync(join(root, 'profiles', 'notes'), { recursive: true });
  writeFileSync(join(root, 'profiles', 'notes', 'README.md'), 'not a profile');
  try {
    assert.deepEqual(discoverProfiles(root).map((a) => a.name), ['real']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('an empty or missing profiles/ is an empty list, not an error', () => {
  const root = mkdtempSync(join(tmpdir(), 'cofisample-empty-'));
  try {
    assert.deepEqual(discoverProfiles(root), []);
    assert.deepEqual(discoverProfiles(join(root, 'nope')), []);
    assert.deepEqual(discoverProfiles(null), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the picker keeps registered apps and adds a newly connected one from disk', () => {
  // The case the UI has to get right: registry already has "demo", connect
  // writes profiles/newapp, and the dropdown must offer both so either can
  // be the one that is videoed.
  const root = checkout(['newapp']);
  try {
    const registered = [{ name: 'demo', dir: '/tmp/demo', exists: true }];
    const merged = mergeAppLists(registered, discoverProfiles(root));
    assert.deepEqual(merged.map((a) => a.name), ['demo', 'newapp']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a registered app is not listed twice when it also sits in profiles/', () => {
  const root = checkout(['demo']);
  try {
    const dir = discoverProfiles(root)[0].dir;
    const merged = mergeAppLists(
      [{ name: 'demo', dir, exists: true }],
      discoverProfiles(root),
    );
    assert.equal(merged.length, 1);
    assert.equal(merged[0].name, 'demo');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a registered name wins when the same name points at a different directory', () => {
  const root = checkout(['demo']);
  try {
    const merged = mergeAppLists(
      [{ name: 'demo', dir: '/elsewhere/demo', exists: true }],
      discoverProfiles(root),
    );
    assert.equal(merged.length, 1);
    assert.equal(merged[0].dir, '/elsewhere/demo');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('this checkout\'s bundled profiles are discoverable', () => {
  const found = discoverProfiles(ROOT);
  assert.ok(found.some((a) => a.name === 'demo-app'),
    'demo-app lives in profiles/ and the picker must be able to offer it');
});

// ── saving ────────────────────────────────────────────────────────────────────
// REGISTRY_PATH is fixed at import from the home directory, so these run in a
// child whose HOME is a throwaway: never the person's real ~/.cofisample.

import { spawnSync, spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';

const REGISTRY_URL = new URL('./registry.mjs', import.meta.url).href;

/** A home directory plus `n` profile dirs to register. */
function home(n) {
  const root = mkdtempSync(join(tmpdir(), 'cofisample-home-'));
  const dirs = [];
  for (let i = 0; i < n; i++) {
    const d = join(root, 'apps', `a${i}`);
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'profile.mjs'), `export default { name: 'a${i}' };\n`);
    dirs.push(d);
  }
  return { root, dirs };
}

const child = (root, code) => spawnSync(process.execPath,
  ['--input-type=module', '-e', `import * as r from ${JSON.stringify(REGISTRY_URL)}; ${code}`],
  { env: { ...process.env, HOME: root }, encoding: 'utf8' });

test('a registered app is read back, and no temp file is left beside the registry', () => {
  const { root, dirs } = home(1);
  const run = child(root, `r.addApp(${JSON.stringify(dirs[0])});
    console.log(JSON.stringify(r.loadRegistry().apps.map((a) => a.name)));`);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), ['a0']);
  assert.deepEqual(readdirSync(join(root, '.cofisample')), ['registry.json']);
});

test('a reader never sees half a registry while another process saves it', async () => {
  // Torn reads are what emptied the app picker when two tours overlapped. The
  // registry must be big enough that a write takes more than one syscall.
  const { root, dirs } = home(84);
  const seed = child(root, `for (const d of ${JSON.stringify(dirs)}) r.addApp(d);`);
  assert.equal(seed.status, 0, seed.stderr);
  const env = { ...process.env, HOME: root };
  const spin = (body) => spawn(process.execPath, ['--input-type=module', '-e',
    `import * as r from ${JSON.stringify(REGISTRY_URL)};
     const end = Date.now() + 1500; ${body}`], { env });
  const writer = spin(`let n = 0; while (Date.now() < end) r.addApp(${JSON.stringify(dirs)}[n++ % 84]);`);
  const reader = spin(`let torn = 0; while (Date.now() < end) { try { r.loadRegistry(); } catch { torn++; } }
    console.log(torn);`);
  let out = '';
  reader.stdout.on('data', (d) => { out += d; });
  const closed = (p) => new Promise((res) => p.on('close', res));
  await Promise.all([closed(writer), closed(reader)]);
  assert.equal(Number(out.trim()), 0, `${out.trim()} torn reads`);
});
