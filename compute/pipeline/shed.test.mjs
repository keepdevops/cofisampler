// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Overwriting a script must drop the last video: work/ and dist/ belong to the
 * previous beats.json, and leaving them in place is how the preview player
 * shows the old cut after a walk that wrote a new one.
 *
 *   node --test compute/pipeline/shed.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { shedCut } from './shed.mjs';

function withProfile() {
  const dir = mkdtempSync(join(tmpdir(), 'cofisample-shed-'));
  writeFileSync(join(dir, 'beats.json'), '{"beats":[]}');
  writeFileSync(join(dir, 'profile.mjs'), 'export default { name: "x" }\n');
  mkdirSync(join(dir, 'work'));
  writeFileSync(join(dir, 'work', 'base.webm'), 'old');
  mkdirSync(join(dir, 'dist'));
  writeFileSync(join(dir, 'dist', 'hero.mp4'), 'old');
  return dir;
}

test('shedCut removes work/ and dist/ and leaves the script', () => {
  const dir = withProfile();
  try {
    const out = shedCut(dir);
    assert.deepEqual(out.removed.sort(), ['dist', 'work']);
    assert.equal(existsSync(join(dir, 'work')), false);
    assert.equal(existsSync(join(dir, 'dist')), false);
    assert.equal(existsSync(join(dir, 'beats.json')), true);
    assert.equal(existsSync(join(dir, 'profile.mjs')), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('shedCut is a no-op when there is no last cut', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cofisample-shed-empty-'));
  try {
    assert.deepEqual(shedCut(dir).removed, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('shedCut names the directory when none was given', () => {
  assert.throws(() => shedCut(''), /profile directory/);
  assert.throws(() => shedCut(), /profile directory/);
});
