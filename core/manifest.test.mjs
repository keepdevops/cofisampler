/**
 * The manifest is the only channel between the pipeline and every viewer, so the
 * two ways it can silently mislead are tested directly: listing a file that is
 * not there (a <source> that 404s), and getting the preference order wrong (the
 * AV1 cut never being chosen, which is how it went unplayed before).
 *
 *   npm test        (node --test core/manifest.test.mjs)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildManifest, identityManifest, MANIFEST_VERSION } from './manifest.mjs';

/** A work+dist pair holding exactly the named dist files. */
function fixture(files, identity = null) {
  const root = mkdtempSync(join(tmpdir(), 'cofisample-manifest-'));
  const work = join(root, 'work');
  const dist = join(root, 'dist');
  mkdirSync(work);
  mkdirSync(dist);
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dist, name), body);
  if (identity) writeFileSync(join(work, 'manifest.json'), JSON.stringify(identity));
  return { root, work, dist };
}

const ALL = {
  'hero.mp4': 'mp4-bytes',
  'hero.webm': 'webm',
  'hero.av1.webm': 'av1',
  'poster.jpg': 'jpg',
};

test('sources are ordered smallest-codec first, with real byte sizes', () => {
  const f = fixture(ALL);
  try {
    const m = buildManifest(f);
    assert.deepEqual(m.sources.map((s) => s.src),
      ['hero.av1.webm', 'hero.webm', 'hero.mp4']);
    assert.match(m.sources[0].type, /av01/);
    assert.equal(m.sources[2].bytes, 'mp4-bytes'.length);
    assert.equal(m.cofisample, MANIFEST_VERSION);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('an encode that was not produced is omitted, not listed', () => {
  // The common case: an ffmpeg without libsvtav1. Listing hero.av1.webm anyway
  // would give the player a source that 404s.
  const { 'hero.av1.webm': _av1, ...noAv1 } = ALL;
  const f = fixture(noAv1);
  try {
    const m = buildManifest(f);
    assert.deepEqual(m.sources.map((s) => s.src), ['hero.webm', 'hero.mp4']);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('a mp4-only render is described without inventing the cuts it skipped', () => {
  // render --mp4-only never produces hero.webm or hero.av1.webm; the manifest
  // must not claim them just because a full render usually leaves them behind.
  const f = fixture({ 'hero.mp4': 'x' });
  try {
    const m = buildManifest(f);
    const files = m.sources.map((s) => s.src);
    assert.deepEqual(files, ['hero.mp4']);
    assert.equal(files.includes('hero.webm'), false);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('poster is only claimed when the file exists', () => {
  const f = fixture({ 'hero.mp4': 'x' });
  try {
    assert.equal('poster' in buildManifest(f), false);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('a dist with no playable encode throws instead of emitting empty sources', () => {
  const f = fixture({ 'poster.jpg': 'x' });
  try {
    assert.throws(() => buildManifest(f), /cofisample render/);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('paths stay bare filenames, so a dist can be copied anywhere', () => {
  const f = fixture(ALL);
  try {
    const m = buildManifest(f);
    for (const s of m.sources) assert.equal(s.src.includes('/'), false, s.src);
    assert.equal(m.poster, 'poster.jpg');
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('identity from work/manifest.json rides through to the viewer', () => {
  const f = fixture(ALL, identityManifest({
    title: 'my-app',
    tagline: 'a tour',
    duration: 12.5,
    theme: { 'color-primary': '#4c8dff', 'color-accent': '#37d5a8', 'color-bg-base': '#000' },
    chapters: [{ title: 'Intro', start: 0, end: 4 }],
  }));
  try {
    const m = buildManifest(f);
    assert.equal(m.title, 'my-app');
    assert.equal(m.tagline, 'a tour');
    assert.equal(m.duration, 12.5);
    assert.equal(m.chapters.length, 1);
    // Only the two brand accents cross over: the player keeps its own neutrals.
    assert.deepEqual(Object.keys(m.theme).sort(), ['color-accent', 'color-primary']);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('a dist rendered with a cleaned work/ still yields a playable manifest', () => {
  const f = fixture(ALL);
  try {
    const m = buildManifest(f);
    assert.equal(m.title, null);
    assert.deepEqual(m.chapters, []);
    assert.equal(m.sources.length, 3);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('a corrupt work/manifest.json fails loudly rather than losing the chapters', () => {
  const f = fixture(ALL);
  writeFileSync(join(f.work, 'manifest.json'), '{ not json');
  try {
    assert.throws(() => buildManifest(f), /cofisample overlay/);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});
