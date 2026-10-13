// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * A saved walk is what --from-map re-cuts films from. It is external input —
 * hand-editable, possibly old — so every way it can be wrong is refused by name.
 *
 *   node --test core/walk-file.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveWalk, loadWalk, WALK_VERSION } from './walk-file.mjs';

const dir = () => mkdtempSync(join(tmpdir(), 'walk-'));
const WALK = {
  screens: [{ name: 'Home', kind: 'home', url: 'http://app.test/', probe: {}, digest: {} }],
  skipped: ['Delete — refused'], tail: [], lessons: [], help: null,
};
const META = { app: 'demo', url: 'http://app.test/', driver: 'cdp', kind: 'own-app', exploredAt: '2026-10-04T00:00:00.000Z' };

test('a walk saved is the walk loaded', () => {
  const p = join(dir(), 'demo.map.json');
  saveWalk(p, WALK, META);
  const doc = loadWalk(p);
  assert.equal(doc.version, WALK_VERSION);
  assert.equal(doc.app, 'demo');
  assert.equal(doc.kind, 'own-app');
  assert.deepEqual(doc.walk.screens, WALK.screens);
  assert.deepEqual(doc.walk.skipped, WALK.skipped);
});

test('a missing file names how to make one', () => {
  assert.throws(() => loadWalk(join(dir(), 'nope.map.json')), /no file at .*nope\.map\.json — run tour --films first/);
});

test('a corrupt file is refused by name, not read as empty', () => {
  const p = join(dir(), 'bad.map.json');
  writeFileSync(p, '{ not json');
  assert.throws(() => loadWalk(p), /bad\.map\.json is not valid JSON/);
});

test('a walk from another version is refused, naming the fix', () => {
  const p = join(dir(), 'old.map.json');
  writeFileSync(p, JSON.stringify({ version: 99, walk: WALK }));
  assert.throws(() => loadWalk(p), /version 99; this cofisample reads version 1 — walk again with tour --films/);
});

test('a walk with no screens is refused', () => {
  const p = join(dir(), 'empty.map.json');
  writeFileSync(p, JSON.stringify({ version: 1, app: 'demo', driver: 'cdp', kind: 'own-app', walk: { screens: [] } }));
  assert.throws(() => loadWalk(p), /holds no screens/);
});

test('a screen without a name is refused — films aim and chapter by name', () => {
  const p = join(dir(), 'noname.map.json');
  writeFileSync(p, JSON.stringify({ version: 1, app: 'demo', driver: 'cdp', kind: 'own-app', walk: { screens: [{ probe: {} }] } }));
  assert.throws(() => loadWalk(p), /screen 0 has no name/);
});

test('a walk made with one driver is not cut as another', () => {
  const p = join(dir(), 'demo.map.json');
  saveWalk(p, WALK, META);
  assert.throws(() => loadWalk(p, { driver: 'ax' }), /walked with the cdp driver, not ax/);
  assert.equal(loadWalk(p, { driver: 'auto' }).app, 'demo');
  assert.equal(loadWalk(p, { driver: 'cdp' }).app, 'demo');
});
