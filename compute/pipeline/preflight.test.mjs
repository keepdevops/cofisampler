// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The pre-flight check, tested without a camera.
 *
 * The failure this guards is specific: a muted input measures -91 dB and exits
 * zero, so nothing downstream can tell it apart from a good take until someone
 * plays the video back. The threshold that separates it from a quiet room is
 * therefore the whole point of the file, and is pinned here in both directions.
 *
 *   node --test compute/pipeline/preflight.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  frameArgs, levelArgs, parseVolume, verdict, meter, SILENT_DB, QUIET_DB,
} from './preflight.mjs';

// ── reading the sampled clip ────────────────────────────────────────────────
// The clip itself is recorded by camera.mjs's recordArgs — the same command the
// take uses, which is the point: what gets checked is what gets recorded. These
// two read it back.

test('the frame is taken from the END of the clip, where the exposure has settled', () => {
  const args = frameArgs('/tmp/c.mp4', '/tmp/f.jpg');
  // -sseof seeks from the end. Seeking from the start would hand back one of
  // avfoundation's opening frames, which are routinely black.
  assert.equal(args.includes('-sseof'), true);
  assert.equal(args[args.indexOf('-frames:v') + 1], '1');
  assert.equal(args.at(-1), '/tmp/f.jpg');
});

test('extracting a frame refuses without both paths', () => {
  assert.throws(() => frameArgs('/tmp/c.mp4'), /framePath/);
  assert.throws(() => frameArgs(null, '/tmp/f.jpg'), /clipPath/);
});

test('the level is measured off the clip, decoding to nothing', () => {
  const args = levelArgs('/tmp/c.mp4');
  assert.equal(args.includes('volumedetect'), true);
  assert.equal(args.at(-1), '-');
  assert.throws(() => levelArgs(), /clipPath/);
});

// ── reading the level ───────────────────────────────────────────────────────

// Verbatim volumedetect output, prefixes and all.
const HEARD = `[Parsed_volumedetect_0 @ 0x600003a0c000] n_samples: 120000
[Parsed_volumedetect_0 @ 0x600003a0c000] mean_volume: -27.4 dB
[Parsed_volumedetect_0 @ 0x600003a0c000] max_volume: -8.1 dB`;

const MUTED = `[Parsed_volumedetect_0 @ 0x600003a0c000] mean_volume: -91.0 dB
[Parsed_volumedetect_0 @ 0x600003a0c000] max_volume: -91.0 dB`;

test('the measured level parses out of ffmpeg stderr', () => {
  assert.deepEqual(parseVolume(HEARD), { mean: -27.4, max: -8.1 });
});

test('output with no volumedetect lines reads as unmeasured, not as zero', () => {
  assert.deepEqual(parseVolume('ffmpeg exploded'), { mean: null, max: null });
});

// ── the verdict ─────────────────────────────────────────────────────────────

test('a muted input is called silent — this is the take-losing failure', () => {
  const v = verdict(parseVolume(MUTED));
  assert.equal(v.level, 'silent');
  assert.match(v.message, /muted|nothing/);
});

test('a normal speaking level passes without comment', () => {
  assert.equal(verdict(parseVolume(HEARD)).level, 'ok');
});

test('a quiet room is a warning, never a refusal — only a dead input stops a take', () => {
  assert.equal(verdict({ max: QUIET_DB + 1 }).level, 'ok');
  assert.equal(verdict({ max: QUIET_DB - 1 }).level, 'quiet');
  // The boundary itself: at SILENT_DB there is nothing arriving.
  assert.equal(verdict({ max: SILENT_DB }).level, 'silent');
  assert.equal(verdict({ max: SILENT_DB + 0.1 }).level, 'quiet');
});

test('a level near full scale warns about clipping', () => {
  assert.equal(verdict({ max: -0.2 }).level, 'hot');
});

test('an unmeasurable level is reported as unknown rather than assumed fine', () => {
  const v = verdict({ max: null, mean: null });
  assert.equal(v.level, 'unknown');
});

// ── the meter ───────────────────────────────────────────────────────────────

test('the meter spans silence to full scale and clamps outside it', () => {
  assert.equal(meter(0, 4), '[████]');
  assert.equal(meter(SILENT_DB, 4), '[····]');
  assert.equal(meter(-200, 4), '[····]');
  assert.equal(meter(null, 4), '[????]');
});
