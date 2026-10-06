/**
 * Stamping is what makes a re-render non-destructive: every run leaves its
 * outputs behind under a timestamp, and the live `hero.*` names point at the
 * newest one. The parts worth testing are the name mapping (a double extension
 * is easy to get wrong), the manifest rewrite, and that the live names really
 * do follow the newest run.
 *
 *   npm test        (node --test core/stamp.test.mjs)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, lstatSync, readlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stampName, stampManifest, stampRun, freshOutput } from './stamp.mjs';

const STAMP = '20260901-044500';

test('a stamped name keeps the whole extension, double ones included', () => {
  assert.equal(stampName('hero.mp4', STAMP), `hero-${STAMP}.mp4`);
  // hero.av1.webm is the trap: splitting on the first dot gives hero-<s>.av1.webm
  // only by accident, and on the last gives "hero.av1-<s>.webm", which the
  // player's codec sniffing no longer recognises.
  assert.equal(stampName('hero.av1.webm', STAMP), `hero-${STAMP}.av1.webm`);
  assert.equal(stampName('poster.jpg', STAMP), `poster-${STAMP}.jpg`);
  assert.equal(stampName('chapters.json', STAMP), `chapters-${STAMP}.json`);
});

test('a name that is not one of this stage own outputs is left alone', () => {
  assert.equal(stampName('logo.svg', STAMP), 'logo.svg');
  assert.equal(stampName('', STAMP), '');
});

test('the manifest points at the stamped files and records which run it was', () => {
  const out = stampManifest({
    sources: [{ src: 'hero.av1.webm' }, { src: 'hero.mp4' }],
    poster: 'poster.jpg',
    captions: [{ src: 'hero.vtt' }],
    chapters: 'chapters.json',
  }, STAMP);
  assert.deepEqual(out.sources.map((s) => s.src),
    [`hero-${STAMP}.av1.webm`, `hero-${STAMP}.mp4`]);
  assert.equal(out.poster, `poster-${STAMP}.jpg`);
  assert.equal(out.captions[0].src, `hero-${STAMP}.vtt`);
  assert.equal(out.chapters, `chapters-${STAMP}.json`);
  assert.equal(out.run, STAMP);
});

test('a manifest without captions or chapters is not given empty ones', () => {
  const out = stampManifest({ sources: [{ src: 'hero.mp4' }] }, STAMP);
  assert.equal('captions' in out, false);
  assert.equal('chapters' in out, false);
});

/** A dist directory holding one render's worth of files. */
function dist(files) {
  const root = mkdtempSync(join(tmpdir(), 'cofisample-stamp-'));
  const d = join(root, 'dist');
  mkdirSync(d, { recursive: true });
  for (const [name, body] of Object.entries(files)) writeFileSync(join(d, name), body);
  return d;
}

test('every output is stamped, archived, and the live name follows the newest run', () => {
  const d = dist({
    'hero.mp4': 'MP4', 'poster.jpg': 'JPG',
    'manifest.json': JSON.stringify({ sources: [{ src: 'hero.mp4' }], poster: 'poster.jpg' }),
  });
  const r = stampRun({ dist: d, stamp: STAMP, log: () => {} });

  assert.equal(r.stamp, STAMP);
  assert.equal(readFileSync(join(d, `hero-${STAMP}.mp4`), 'utf8'), 'MP4');
  assert.ok(lstatSync(join(d, 'hero.mp4')).isSymbolicLink(), 'hero.mp4 must point at the run');
  assert.equal(readlinkSync(join(d, 'hero.mp4')), `hero-${STAMP}.mp4`);
  assert.equal(readFileSync(join(d, '..', 'archive', STAMP, `hero-${STAMP}.mp4`), 'utf8'), 'MP4');

  const m = JSON.parse(readFileSync(join(d, 'manifest.json'), 'utf8'));
  assert.equal(m.sources[0].src, `hero-${STAMP}.mp4`);
  assert.equal(m.run, STAMP);
});

test('an output this render did not produce is skipped, not faked', () => {
  const d = dist({ 'hero.mp4': 'MP4' });          // no av1, no poster, no manifest
  stampRun({ dist: d, stamp: STAMP, log: () => {} });
  assert.equal(existsSync(join(d, `hero-${STAMP}.av1.webm`)), false);
  assert.equal(existsSync(join(d, 'hero.av1.webm')), false);
});

test('a second run re-points the live name, and leaves the first run\'s files alone', () => {
  const d = dist({ 'hero.mp4': 'FIRST' });
  stampRun({ dist: d, stamp: STAMP, log: () => {} });
  // What a real render does next, now: drop the link, then write. Writing
  // through it is what put a later run's video inside hero-<earlier>.mp4.
  freshOutput(join(d, 'hero.mp4'));
  writeFileSync(join(d, 'hero.mp4'), 'SECOND');
  const later = '20260901-050000';
  stampRun({ dist: d, stamp: later, log: () => {} });

  assert.equal(readlinkSync(join(d, 'hero.mp4')), `hero-${later}.mp4`);
  assert.equal(readFileSync(join(d, `hero-${later}.mp4`), 'utf8'), 'SECOND');
  assert.equal(readFileSync(join(d, `hero-${STAMP}.mp4`), 'utf8'), 'FIRST',
    'the first run\'s stamped file in dist/ must still be the first run');
  assert.equal(readFileSync(join(d, '..', 'archive', STAMP, `hero-${STAMP}.mp4`), 'utf8'),
    'FIRST', 'the first run must survive in the archive');
});

test('freshOutput removes a leftover link and never a real file', () => {
  const d = dist({ 'hero.mp4': 'FIRST' });
  stampRun({ dist: d, stamp: STAMP, log: () => {} });
  assert.ok(lstatSync(join(d, 'hero.mp4')).isSymbolicLink());
  freshOutput(join(d, 'hero.mp4'));
  assert.equal(existsSync(join(d, 'hero.mp4')), false, 'the link is gone');
  assert.equal(readFileSync(join(d, `hero-${STAMP}.mp4`), 'utf8'), 'FIRST', 'its target is not');

  // A real file at the live name is this run's own output, written earlier in
  // the same build. Removing it would lose work.
  writeFileSync(join(d, 'hero.vtt'), 'REAL');
  freshOutput(join(d, 'hero.vtt'));
  assert.equal(readFileSync(join(d, 'hero.vtt'), 'utf8'), 'REAL');

  freshOutput(join(d, 'nothing-here.srt'));   // absent is fine
});
