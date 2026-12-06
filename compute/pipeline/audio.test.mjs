// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Levelling one clip before the mix.
 *
 * loudnorm runs on the MIXED track (see mixGraph), so it sets the programme
 * level and cannot bring two engines level with each other — the arithmetic
 * that can is here, and it is pure so it needs no ffmpeg to assert.
 *
 *   node --test compute/pipeline/audio.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gainFor, levelFor, parseIntegratedLufs } from './audio.mjs';

test('a quiet clip is brought up to the target', () => {
  // Kokoro measured 5.7 dB under say on the same lines. Without this, how
  // loud a speaker is depends on which engine their role was cast from.
  assert.equal(gainFor(-21.7, -16), 5.7);
});

test('a loud clip is brought down', () => {
  assert.equal(gainFor(-12, -16), -4);
});

test('a clip already at the target is left alone', () => {
  assert.equal(gainFor(-16, -16), 0);
});

test('silence is not amplified by 54 dB', () => {
  // ebur128 reports -70 LUFS (or -inf) for a clip with nothing in it. The
  // honest gain is enormous and the honest result is amplified room noise,
  // so the clamp is the answer rather than the arithmetic.
  assert.equal(gainFor(-70, -16), 12);
  assert.equal(gainFor(-Infinity, -16), 0);
  assert.equal(gainFor(null, -16), 0);
});

test('the integrated loudness is read from ffmpeg\'s summary', () => {
  // ebur128 prints a running I: for every window and once more in the
  // Summary. The LAST one is the integrated figure for the whole clip;
  // taking the first reads a fraction of a second of it.
  const stderr = [
    '[Parsed_ebur128_0 @ 0x1] t: 0.4 M: -22.1 S: -120.7 I: -30.0 LUFS',
    '[Parsed_ebur128_0 @ 0x1] t: 1.4 M: -19.8 S: -21.0 I: -21.7 LUFS',
    '[Parsed_ebur128_0 @ 0x1] Summary:',
    '  Integrated loudness:',
    '    I:         -21.7 LUFS',
    '    Threshold: -31.9 LUFS',
  ].join('\n');
  assert.equal(parseIntegratedLufs(stderr), -21.7);
});

test('unreadable ffmpeg output is null, never a guessed level', () => {
  assert.equal(parseIntegratedLufs(''), null);
  assert.equal(parseIntegratedLufs('ffmpeg: no such file'), null);
});

test('an ordinary correction is not reported as clamped', () => {
  assert.deepEqual(levelFor(-21.7, -16), { gain: 5.7, clamped: false });
});

test('a clip needing more than the clamp allows is reported as clamped', () => {
  // -41.8 LUFS wants +25.8 dB; the clamp caps it at +12, and that shortfall
  // is exactly what a listener would notice and nothing today would explain.
  assert.deepEqual(levelFor(-41.8, -16), { gain: 12, clamped: true });
});

test('an unmeasurable clip is not clamped — nothing was attempted', () => {
  assert.deepEqual(levelFor(null, -16), { gain: 0, clamped: false });
});
