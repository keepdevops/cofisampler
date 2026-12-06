// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The one decision in the presenter audio path that is not ffmpeg plumbing:
 * what to do when the take and the video are different lengths.
 *
 * It matters because the two failure modes are asymmetric. A short take pads
 * with silence and nobody notices. A long one gets cut off mid-sentence, and
 * render.sh's staleness guard will not catch it — the track is exactly the right
 * length by then. So the trim has to be reported here or not at all.
 *
 *   npm test        (node --test compute/present/presenter-audio.test.mjs)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitPresenterAudio, OVERRUN_TOLERANCE } from './presenter-audio.mjs';

test('a take shorter than the video is padded', () => {
  const fit = fitPresenterAudio(40, 60);
  assert.equal(fit.action, 'pad');
  assert.equal(fit.overrun, -20);
});

test('a take longer than the video is trimmed, and says by how much', () => {
  const fit = fitPresenterAudio(64.5, 60);
  assert.equal(fit.action, 'trim');
  // The number is the whole point: the fix is "add 4.5s of hold time", and the
  // person cannot act on "it was too long".
  assert.equal(fit.overrun, 4.5);
});

test('a difference under the tolerance is neither, so encoder rounding is not a warning', () => {
  assert.equal(fitPresenterAudio(60, 60).action, 'exact');
  assert.equal(fitPresenterAudio(60 + OVERRUN_TOLERANCE / 2, 60).action, 'exact');
  assert.equal(fitPresenterAudio(60 - OVERRUN_TOLERANCE / 2, 60).action, 'exact');
});

test('the tolerance is a boundary, not a rounding — just past it warns', () => {
  assert.equal(fitPresenterAudio(60 + OVERRUN_TOLERANCE * 2, 60).action, 'trim');
});

test('a zero-length take or base is refused by name rather than divided by', () => {
  assert.throws(() => fitPresenterAudio(0, 60), /take has no duration/);
  assert.throws(() => fitPresenterAudio(60, 0), /base video has no duration/);
});
