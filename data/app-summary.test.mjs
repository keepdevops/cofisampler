// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { summariseApp, currentPreset, PRESET_LENGTHS } from './app-summary.mjs';

/** A throwaway profile directory. */
function profile(spec, { manifest, video } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'cofisample-summary-'));
  writeFileSync(join(dir, 'profile.mjs'), "export default { name:'x', beats:'./beats.json' };");
  writeFileSync(join(dir, 'beats.json'), JSON.stringify(spec));
  if (manifest || video) {
    mkdirSync(join(dir, 'dist'), { recursive: true });
    if (manifest) writeFileSync(join(dir, 'dist', 'manifest.json'), JSON.stringify(manifest));
    if (video) writeFileSync(join(dir, 'dist', 'hero.mp4'), 'not really a video');
  }
  return dir;
}

const spec = {
  pacing: { settle: 0.45, typeDelay: 45 },
  beats: [
    { id: '01-open', chapter: 'Ledgerly', action: 'hold', hold: 3 },
    { id: '10-see', chapter: 'Invoices', action: 'hover', hold: 3 },
    { id: '20-see', chapter: 'Projects', action: 'hover', hold: 3 },
    { id: '99-outro', chapter: 'Ledgerly', action: 'hold', hold: 3 },
  ],
};

test('an app reports its length and how many screens it shows', () => {
  const dir = profile(spec);
  try {
    const s = summariseApp(dir);
    assert.equal(s.beats, 4);
    assert.ok(s.seconds > 0);
    assert.match(s.length, /^\d+:\d\d$/);
    // The title and outro cards are the product's name, not places in the app.
    assert.equal(s.screens, 2);
    assert.deepEqual(s.chapters, ['Ledgerly', 'Invoices', 'Projects', 'Ledgerly']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a rendered video is reported alongside the estimate', () => {
  const dir = profile(spec, { manifest: { duration: 41.2 }, video: true });
  try {
    const s = summariseApp(dir);
    assert.equal(s.renderedLength, '0:41');
    assert.equal(s.hasVideo, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a zero-duration manifest is not a render', () => {
  const dir = profile(spec, { manifest: { duration: 0 } });
  try {
    // "rendered: 0:00" reads as a video that exists and is empty. It is neither.
    assert.equal(summariseApp(dir).rendered, null);
    assert.equal(summariseApp(dir).renderedLength, null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a manifest can outlive the files it names', () => {
  const dir = profile(spec, { manifest: { duration: 30 } });
  try {
    assert.equal(summariseApp(dir).hasVideo, false, 'no hero.mp4 means nothing to preview');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a broken or missing profile is a row, not an exception', () => {
  assert.equal(summariseApp('/nope/not/here').error, 'directory is missing');
  const dir = mkdtempSync(join(tmpdir(), 'cofisample-empty-'));
  try {
    assert.match(summariseApp(dir).error, /no readable beats\.json/);
    assert.equal(summariseApp(dir).beats, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.equal(summariseApp(null).error, 'directory is missing');
});

test('an app already at a preset length is recognised', () => {
  assert.equal(currentPreset(60), '1:00');
  assert.equal(currentPreset(61), '1:00', 'within tolerance — a re-cut lands close, not exact');
  assert.equal(currentPreset(75), null);
  assert.equal(currentPreset(null), null);
});

test('the offered lengths are few and are real video shapes', () => {
  assert.ok(PRESET_LENGTHS.length <= 4, 'a picker with eleven options is one nobody reads');
  for (const p of PRESET_LENGTHS) assert.match(p.label, /^\d+:\d\d$/);
});

test('a measurement is only trusted for the beats it measured', () => {
  // Re-fitting rewrites beats.json and leaves the old timeline behind. Reporting
  // its duration would say "1:22" about a video that is now thirty seconds long.
  const dir = profile(spec);
  try {
    const idsNow = spec.beats.map((b) => ({ id: b.id, start: 0, end: 1 }));
    mkdirSync(join(dir, 'work'), { recursive: true });

    writeFileSync(join(dir, 'work', 'timeline.json'),
      JSON.stringify({ duration: 99, beats: idsNow }));
    assert.equal(summariseApp(dir).measured, 99, 'a matching timeline is used');
    assert.equal(summariseApp(dir).estimated, false);

    // …now the beats change underneath it
    writeFileSync(join(dir, 'work', 'timeline.json'),
      JSON.stringify({ duration: 99, beats: [{ id: 'gone', start: 0, end: 1 }] }));
    assert.equal(summariseApp(dir).measured, null, 'a stale timeline is refused');
    assert.equal(summariseApp(dir).estimated, true, 'and it falls back to the estimate');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a render is stale on the same terms as a capture', () => {
  const dir = profile(spec, { manifest: { duration: 88 }, video: true });
  try {
    mkdirSync(join(dir, 'work'), { recursive: true });
    writeFileSync(join(dir, 'work', 'timeline.json'),
      JSON.stringify({ duration: 88, beats: [{ id: 'not-these', start: 0, end: 1 }] }));
    assert.equal(summariseApp(dir).rendered, null,
      'a video made from different beats is not this video');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
