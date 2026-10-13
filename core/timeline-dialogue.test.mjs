// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { syncTimelineDialogue } from './timeline-dialogue.mjs';

const beats = [
  { id: 'a', action: 'hold', chapter: 'Home', caption: 'New A', narration: 'Now A.' },
  { id: 'b', action: 'click', caption: 'New B' },
  { id: 'c', action: 'hold', caption: 'Quiet', narration: false },
];

function work(timeline, raw) {
  const dir = mkdtempSync(join(tmpdir(), 'tld-'));
  writeFileSync(join(dir, 'timeline.json'), JSON.stringify(timeline));
  if (raw) writeFileSync(join(dir, 'timeline.raw.json'), JSON.stringify(raw));
  return dir;
}

const recorded = () => ({
  run: 'r1', degapped: true,
  beats: [
    { id: 'a', start: 0, end: 3, chapter: 'Old', caption: 'Old A', box: { x: 1 } },
    { id: 'b', start: 3, end: 6, caption: 'Old B', narration: 'Old spoken B.' },
    { id: 'c', start: 6, end: 9, caption: 'Old C', narration: 'Old spoken C.' },
  ],
});

test('dialogue fields are projected into the timeline; timing and boxes are not touched', () => {
  const dir = work(recorded());
  try {
    syncTimelineDialogue(dir, beats);
    const t = JSON.parse(readFileSync(join(dir, 'timeline.json'), 'utf8'));
    assert.deepEqual(t.beats[0], { id: 'a', start: 0, end: 3, chapter: 'Home', caption: 'New A', narration: 'Now A.', box: { x: 1 } });
    assert.equal(t.run, 'r1');
    assert.equal(t.degapped, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('absent narration clears the recorded one; false stays false', () => {
  const dir = work(recorded());
  try {
    syncTimelineDialogue(dir, beats);
    const t = JSON.parse(readFileSync(join(dir, 'timeline.json'), 'utf8'));
    assert.equal('narration' in t.beats[1], false);
    assert.equal(t.beats[2].narration, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('timeline.raw.json is synced too, so a re-degap keeps the new dialogue', () => {
  const dir = work(recorded(), { ...recorded(), degapped: undefined });
  try {
    const out = syncTimelineDialogue(dir, beats);
    const raw = JSON.parse(readFileSync(join(dir, 'timeline.raw.json'), 'utf8'));
    assert.equal(raw.beats[1].caption, 'New B');
    assert.deepEqual(out.files.map((f) => f.split('/').pop()), ['timeline.json', 'timeline.raw.json']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a beat missing from the timeline refuses before anything is written', () => {
  const dir = work(recorded());
  const before = readFileSync(join(dir, 'timeline.json'), 'utf8');
  try {
    assert.throws(() => syncTimelineDialogue(dir, [...beats, { id: 'z', caption: 'Z' }]),
      /z not in .*timeline\.json.*re-run capture/);
    assert.equal(readFileSync(join(dir, 'timeline.json'), 'utf8'), before);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('no timeline.raw.json is fine; none is created', () => {
  const dir = work(recorded());
  try {
    syncTimelineDialogue(dir, beats);
    assert.equal(existsSync(join(dir, 'timeline.raw.json')), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
