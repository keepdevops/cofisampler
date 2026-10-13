// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  hashLine, loadGenerated, saveGenerated, markAllGenerated, recordGenerated,
  keepHandEdits, GENERATED_FILE,
} from './generated.mjs';

const before = [
  { id: 'a', caption: 'Old A', narration: 'Said A.' },
  { id: 'b', caption: 'Hand typed B' },
];
const after = [
  { id: 'a', caption: 'New A', narration: 'Now A.' },
  { id: 'b', caption: 'New B', narration: 'Fresh B.' },
];

test('hashLine is stable, short, and tells false from "false"', () => {
  assert.equal(hashLine('x'), hashLine('x'));
  assert.match(hashLine('x'), /^[0-9a-f]{12}$/);
  assert.notEqual(hashLine(false), hashLine('false'));
});

test('no sidecar: every defined line is kept as hand-edited', () => {
  const out = keepHandEdits(before, after, null);
  assert.equal(out.beats[0].caption, 'Old A');
  assert.equal(out.beats[1].caption, 'Hand typed B');
  assert.deepEqual(out.kept.sort(), ['a caption', 'a narration', 'b caption']);
});

test('absent prior field is writable — nothing human is lost', () => {
  const out = keepHandEdits(before, after, null);
  assert.equal(out.beats[1].narration, 'Fresh B.');
});

test('a line whose hash matches the sidecar is rewritten; a mismatch is kept', () => {
  const gen = { a: { caption: hashLine('Old A'), narration: hashLine('something else') } };
  const out = keepHandEdits(before, after, gen);
  assert.equal(out.beats[0].caption, 'New A');
  assert.equal(out.beats[0].narration, 'Said A.');
});

test('--overwrite rewrites everything; --overwrite-beats only those ids', () => {
  assert.equal(keepHandEdits(before, after, null, { overwrite: true }).kept.length, 0);
  const some = keepHandEdits(before, after, null, { overwriteBeats: ['b'] });
  assert.equal(some.beats[1].caption, 'New B');
  assert.equal(some.beats[0].caption, 'Old A');
});

test('recordGenerated hashes only what changed, keeping prior entries', () => {
  const prev = { b: { chapter: 'h1' } };
  const rec = recordGenerated(prev, before, after);
  assert.equal(rec.a.caption.at(-1), hashLine('New A'));
  assert.equal(rec.b.chapter, 'h1');
  assert.equal(rec.b.caption.at(-1), hashLine('New B'));
});

test('markAllGenerated covers every defined guarded field', () => {
  const m = markAllGenerated([{ id: 'x', caption: 'C', narration: false }]);
  assert.deepEqual(m, { x: { caption: hashLine('C'), narration: hashLine(false) } });
});

test('save → load round-trips; absent file is null; corrupt file throws naming the fix', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gen-'));
  try {
    assert.equal(loadGenerated(dir), null);
    saveGenerated(dir, { a: { caption: hashLine('A') } });
    assert.deepEqual(loadGenerated(dir), { a: { caption: hashLine('A') } });
    writeFileSync(join(dir, GENERATED_FILE), '{nope');
    assert.throws(() => loadGenerated(dir), /delete .*dialogue\.generated\.json.*--overwrite/);
    writeFileSync(join(dir, GENERATED_FILE), JSON.stringify({ a: { caption: 7 } }));
    assert.throws(() => loadGenerated(dir), /a\.caption/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a line a writer wrote earlier is still the writer\'s after an undo', () => {
  // run 1 replaced "Tour line" with "Take line"; undo restored "Tour line".
  const after1 = recordGenerated(markAllGenerated([{ id: 'a', caption: 'Tour line' }]),
    [{ id: 'a', caption: 'Tour line' }], [{ id: 'a', caption: 'Take line' }]);
  const undone = [{ id: 'a', caption: 'Tour line' }];
  const out = keepHandEdits(undone, [{ id: 'a', caption: 'Take line' }], after1);
  assert.equal(out.beats[0].caption, 'Take line');
  assert.deepEqual(out.kept, []);
});

test('a true hand edit is still protected with history', () => {
  const gen = recordGenerated(markAllGenerated([{ id: 'a', caption: 'Tour line' }]),
    [{ id: 'a', caption: 'Tour line' }], [{ id: 'a', caption: 'Take line' }]);
  const out = keepHandEdits([{ id: 'a', caption: 'Typed by a person' }], [{ id: 'a', caption: 'New' }], gen);
  assert.equal(out.beats[0].caption, 'Typed by a person');
});

test('an old single-hash sidecar still loads and still matches', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gen-old-'));
  try {
    writeFileSync(join(dir, GENERATED_FILE), JSON.stringify({ a: { caption: hashLine('Old') } }));
    const gen = loadGenerated(dir);
    const out = keepHandEdits([{ id: 'a', caption: 'Old' }], [{ id: 'a', caption: 'New' }], gen);
    assert.equal(out.beats[0].caption, 'New');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
