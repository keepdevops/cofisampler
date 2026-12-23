// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The manifest is the only channel between the pipeline and every viewer, so the
 * two ways it can silently mislead are tested directly: listing a file that is
 * not there (a <source> that 404s), and getting the preference order wrong (the
 * AV1 cut never being chosen, which is how it went unplayed before).
 *
 *   npm test        (node --test data/manifest.test.mjs)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildManifest, identityManifest, MANIFEST_VERSION } from './manifest.mjs';

const RENDER_SH = fileURLToPath(new URL('../compute/pipeline/render.sh', import.meta.url));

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

/**
 * The situation that actually arises after `build` then `revoice`: dist/
 * ALREADY holds hero.webm and hero.av1.webm from the earlier full render when
 * an mp4-only render (revoice's default) runs. This is deliberately NOT a
 * fixture built by hand — it drives the real compute/pipeline/render.sh with faked
 * ffmpeg/ffprobe binaries (so the test needs no real encoder and stays fast),
 * because the bug this guards against lives in render.sh's file handling, not
 * in buildManifest: an mp4-only render that leaves the old webm/av1 in place
 * makes buildManifest correctly, faithfully describe a dist that is wrong.
 * Before render.sh deleted the stale encodes on --mp4-only, this test failed
 * with sources still naming hero.av1.webm / hero.webm ahead of the freshly
 * rendered hero.mp4 — the exact "log says ✓, player plays the old voice" bug.
 */
function writeFakeFfmpegBin(dir, { slowTail = false } = {}) {
  mkdirSync(dir, { recursive: true });
  // Answers just enough of render.sh's preconditions to get to the encode
  // calls, then treats every other invocation as "write something to the
  // last argument" — real encoders would refuse this input, but nothing here
  // exercises picture quality, only which files render.sh leaves on disk.
  // \`slowTail\` writes the list, pauses, then writes one more line. render.sh
  // used to pipe this into \`grep -q\` under \`set -o pipefail\`: grep exits on
  // its match, the second write meets a closed pipe, ffmpeg dies of SIGPIPE
  // (141) and pipefail reports a present encoder as missing. A single printf
  // only made that rare — 6 in 4,800 runs under load — not impossible, which
  // is why this test was flaky. The pause makes it certain.
  const tail = slowTail ? "sleep 0.3\n  printf ' V..... zz_last               zz_last\\n'" : '';
  writeFileSync(join(dir, 'ffmpeg'), `#!/usr/bin/env bash
if [[ "$*" == *"-encoders"* ]]; then
  printf ' V..... libx264               libx264\\n V..... libvpx-vp9            libvpx-vp9\\n V..... libsvtav1             libsvtav1\\n A..... libopus               libopus\\n'
  ${tail}
  exit 0
fi
if [[ "$*" == *"-version"* ]]; then
  echo "ffmpeg version 6.0 Copyright (c) 2000-2023 the FFmpeg developers"
  exit 0
fi
# negative array indices (\${args[-1]}) are a bash 4+ feature and this repo
# targets bash 3.2 (macOS's default, see render.sh's own note on it) —
# \${@: -1} is the 3.2-compatible way to grab the last positional argument.
last="\${@: -1}"
echo "fake-encode" > "$last"
`);
  writeFileSync(join(dir, 'ffprobe'), `#!/usr/bin/env bash
echo "5.000000"
`);
  chmodSync(join(dir, 'ffmpeg'), 0o755);
  chmodSync(join(dir, 'ffprobe'), 0o755);
}

test('an mp4-only render deletes the stale webm/av1 it did not just produce', () => {
  const root = mkdtempSync(join(tmpdir(), 'cofisample-render-mp4only-'));
  const work = join(root, 'work');
  const dist = join(root, 'dist');
  const fakeBin = join(root, 'fakebin');
  try {
    mkdirSync(work);
    mkdirSync(dist);
    writeFakeFfmpegBin(fakeBin);

    // Minimal pipeline hand-off render.sh requires: a base clip and the two
    // files overlay.mjs writes. Content is irrelevant to the fake encoder.
    writeFileSync(join(work, 'base.webm'), 'base');
    writeFileSync(join(work, 'inputs.txt'), '-i\noverlay.png\n');
    writeFileSync(join(work, 'filters.txt'), '[0:v]copy[vout]\n');

    // The state a dist is ACTUALLY in after `build`: all three encodes present.
    writeFileSync(join(dist, 'hero.mp4'), 'old-mp4-with-old-voice');
    writeFileSync(join(dist, 'hero.webm'), 'stale-webm-with-old-voice');
    writeFileSync(join(dist, 'hero.av1.webm'), 'stale-av1-with-old-voice');

    const fakePath = `${fakeBin}:${process.env.PATH}`;
    const result = spawnSync(
      RENDER_SH,
      ['--work', work, '--dist', dist, '--mp4-only'],
      { cwd: root, env: { ...process.env, PATH: fakePath }, encoding: 'utf8' },
    );
    assert.equal(result.status, 0, `render.sh --mp4-only failed:\n${result.stderr}`);

    // The bug: render.sh used to skip re-encoding webm/av1 under --mp4-only
    // but never removed the ones a prior full build left behind, so they kept
    // outranking the freshly re-voiced hero.mp4 in the manifest.
    assert.equal(existsSync(join(dist, 'hero.webm')), false,
      'stale hero.webm must be removed by an mp4-only render');
    assert.equal(existsSync(join(dist, 'hero.av1.webm')), false,
      'stale hero.av1.webm must be removed by an mp4-only render');
    assert.equal(existsSync(join(dist, 'hero.mp4')), true);

    const m = buildManifest({ work, dist });
    assert.deepEqual(m.sources.map((s) => s.src), ['hero.mp4'],
      'the manifest must not still prefer a stale webm/av1 over the new mp4');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('an ffmpeg that writes its encoder list in pieces is not reported as missing one', () => {
  // The flaky failure above, made certain: "this ffmpeg has no libvpx-vp9
  // encoder" from an ffmpeg that listed it. Production ffmpeg has not been
  // seen to hit it, but nothing in render.sh prevented it, and for AV1 the
  // same race silently skipped the encode instead of failing.
  const root = mkdtempSync(join(tmpdir(), 'cofisample-render-encoders-'));
  const work = join(root, 'work');
  const dist = join(root, 'dist');
  const fakeBin = join(root, 'fakebin');
  try {
    mkdirSync(work);
    mkdirSync(dist);
    writeFakeFfmpegBin(fakeBin, { slowTail: true });
    writeFileSync(join(work, 'base.webm'), 'base');
    writeFileSync(join(work, 'inputs.txt'), '-i\noverlay.png\n');
    writeFileSync(join(work, 'filters.txt'), '[0:v]copy[vout]\n');
    const result = spawnSync(
      RENDER_SH,
      ['--work', work, '--dist', dist, '--mp4-only'],
      { cwd: root, env: { ...process.env, PATH: `${fakeBin}:${process.env.PATH}` }, encoding: 'utf8' },
    );
    assert.equal(result.status, 0, `render.sh failed:\n${result.stderr}`);
    assert.doesNotMatch(result.stderr, /has no/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
