/**
 * Kokoro's voice list is the entry names of its .npz voices file.
 *
 *   node --test core/tts/zip-names.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipNames } from './zip-names.mjs';

/** A stored (uncompressed) zip of empty files — just enough structure to read. */
function zipOf(names) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const n of names) {
    const name = Buffer.from(n);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name);
    centrals.push(central, name);
    offset += 30 + name.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(names.length, 8);
  eocd.writeUInt16LE(names.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

test('the entry names come back in archive order', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'zipnames-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const p = join(dir, 'voices.bin');
  writeFileSync(p, zipOf(['af_heart.npy', 'bm_george.npy']));
  assert.deepEqual(zipNames(p), ['af_heart.npy', 'bm_george.npy']);
});

test('not a zip, or not there, is null rather than an empty list', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'zipnames-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const p = join(dir, 'junk.bin');
  writeFileSync(p, 'not a zip at all');
  assert.equal(zipNames(p), null);
  assert.equal(zipNames(join(dir, 'missing.bin')), null);
});

