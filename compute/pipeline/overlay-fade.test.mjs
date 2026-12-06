// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Overlay fade is a director look knob. It is authored on pacing, passed in
 * at overlay time, and must not require a recapture — or a 0.35s default
 * silently wins after someone edited beats.json.
 *
 *   node --test compute/pipeline/overlay-fade.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fadeSeconds } from './overlay.mjs';

test('absent fade is the measured default', () => {
  assert.equal(fadeSeconds(undefined), 0.35);
});

test('an authored fade is used as-is', () => {
  assert.equal(fadeSeconds(0.5), 0.5);
  assert.equal(fadeSeconds(0), 0);
});

test('a garbage fade is ignored rather than producing a NaN ffmpeg filter', () => {
  assert.equal(fadeSeconds('nope'), 0.35);
  assert.equal(fadeSeconds(-1), 0.35);
});
