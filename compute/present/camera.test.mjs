// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The parts of `cofisample present` that must be right before a person has given a
 * take, because a take is not cheap to repeat and some of these failures are
 * invisible until playback.
 *
 * Nothing here opens a camera — device listings and silencedetect output are
 * both just text, which is the whole reason they were split out to be.
 *
 *   npm test        (node --test compute/present/camera.test.mjs)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDevices, pickDevice, recordArgs, parseSilenceEnds, syncOffset } from './camera.mjs';

// Verbatim from this machine, including the trailing error — listing devices is
// a non-zero exit for ffmpeg, and the parser has to read it anyway.
const LISTING = `[AVFoundation indev @ 0xc41018140] AVFoundation video devices:
[AVFoundation indev @ 0xc41018140] [0] FaceTime HD Camera
[AVFoundation indev @ 0xc41018140] [1] Capture screen 0
[AVFoundation indev @ 0xc41018140] AVFoundation audio devices:
[AVFoundation indev @ 0xc41018140] [0] MacBook Pro Microphone
[in#0 @ 0xc41018000] Error opening input: Input/output error`;

// ── device listing ──────────────────────────────────────────────────────────

test('the device listing parses past ffmpeg log prefixes and its own error', () => {
  const d = parseDevices(LISTING);
  assert.deepEqual(d.video, [
    { index: 0, name: 'FaceTime HD Camera' },
    { index: 1, name: 'Capture screen 0' },
  ]);
  assert.deepEqual(d.audio, [{ index: 0, name: 'MacBook Pro Microphone' }]);
});

test('an empty listing yields empty buckets rather than throwing', () => {
  assert.deepEqual(parseDevices(''), { video: [], audio: [] });
});

// ── choosing a device ───────────────────────────────────────────────────────

test('the default camera skips screen capture — filming the screen is a mirror loop', () => {
  // "Capture screen 0" sits in the same list as the webcam. Picking it would
  // record the video being played back, inside the video being played back.
  const { video } = parseDevices(LISTING);
  assert.equal(pickDevice(video, null, 'video').name, 'FaceTime HD Camera');
});

test('a device can be named by index or by fragment, case-insensitively', () => {
  const { video } = parseDevices(LISTING);
  assert.equal(pickDevice(video, 1, 'video').name, 'Capture screen 0');
  assert.equal(pickDevice(video, 'facetime', 'video').index, 0);
  assert.equal(pickDevice(video, 'screen', 'video').index, 1);
});

test('an unknown device lists the real ones instead of failing bare', () => {
  const { video } = parseDevices(LISTING);
  assert.throws(() => pickDevice(video, 'logitech', 'video'), /FaceTime HD Camera/);
  assert.throws(() => pickDevice(video, 9, 'video'), /FaceTime HD Camera/);
});

test('no devices at all points at the permission settings, not at the hardware', () => {
  // The overwhelmingly likely cause on macOS is TCC, not a missing camera.
  assert.throws(() => pickDevice([], null, 'video'), /Privacy & Security/);
});

// ── the record command ──────────────────────────────────────────────────────

test('camera and mic go into ONE avfoundation input, which is what shares their clock', () => {
  const args = recordArgs({ videoIndex: 0, audioIndex: 1, seconds: 12, outPath: '/t/o.mp4' });
  const i = args.indexOf('-i');
  assert.equal(args[i + 1], '0:1');
  assert.equal(args.filter((a) => a === '-i').length, 1);
});

test('the recording is bounded, so a dead browser cannot fill the disk', () => {
  const args = recordArgs({ videoIndex: 0, audioIndex: 0, seconds: 42.5, outPath: '/t/o.mp4' });
  assert.equal(args[args.indexOf('-t') + 1], '42.500');
});

test('an outPath is required rather than defaulted', () => {
  assert.throws(() => recordArgs({ videoIndex: 0, audioIndex: 0 }), /outPath/);
});

// ── sync ────────────────────────────────────────────────────────────────────

test('silence_end times are pulled out of silencedetect output', () => {
  const err = `[silencedetect @ 0x1] silence_start: 0
[silencedetect @ 0x1] silence_end: 2.14375 | silence_duration: 2.14375
[silencedetect @ 0x1] silence_start: 2.31
[silencedetect @ 0x1] silence_end: 4.902 | silence_duration: 2.592`;
  assert.deepEqual(parseSilenceEnds(err), [2.14375, 4.902]);
});

test('the onset nearest the estimate wins, and reports how far off the guess was', () => {
  // The estimate is where the wall clock thought playback began; the beep is
  // where it actually did.
  const sync = syncOffset([0.4, 2.14, 4.9], 2.0);
  assert.equal(sync.source, 'beep');
  assert.equal(sync.at, 2.14);
  assert.equal(sync.drift, 0.14);
});

test('a cough far from the estimate is not mistaken for the beep', () => {
  // 0.4s and 6.0s are both real onsets; neither is within tolerance of 2.0s.
  const sync = syncOffset([0.4, 6.0], 2.0, 1.5);
  assert.equal(sync.source, 'estimate');
  assert.equal(sync.at, 2.0);
});

test('no onsets at all falls back to the estimate rather than trimming to zero', () => {
  // Trimming to 0 on a silent recording would leave the whole countdown in the
  // take and put every word a few seconds late.
  const sync = syncOffset([], 1.8);
  assert.equal(sync.source, 'estimate');
  assert.equal(sync.at, 1.8);
});

test('a negative estimate clamps to zero — there is no lead-in before the file', () => {
  assert.equal(syncOffset([], -0.5).at, 0);
});
