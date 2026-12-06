// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The gate between "the devices exist" and "a take may start".
 *
 * The asymmetry it enforces is the whole point: a dead microphone stops the
 * take, because a silent recording is unrecoverable and looks like a success;
 * everything else — quiet, hot, unmeasurable — is a judgement the presenter can
 * make with the number in front of them, and refusing to record over it would
 * cost more takes than it saved.
 *
 *   node --test compute/present/present-devices.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preflightGate, RELEASE_MS, listDevices, LIST_DEVICES_MS } from './present-devices.mjs';

const CAM = { index: 0, name: 'FaceTime HD Camera' };
const MIC = { index: 1, name: 'MacBook Pro Microphone' };

/** A pre-flight that reports whatever verdict the test is about. */
function checking(level, message = `level is ${level}`, extra = {}) {
  const calls = [];
  const fn = (cam, mic, opts) => {
    calls.push({ cam, mic, opts });
    return { level: -20, framePath: opts.framePath, verdict: { level, message }, ...extra };
  };
  return { calls, fn };
}

async function gate(check, opts = {}) {
  const lines = [];
  const report = await preflightGate(CAM, MIC, {
    framePath: '/w/preflight.jpg', reportPath: '/w/preflight.json',
    runCheckFn: check.fn, releaseMs: 0, log: (m) => lines.push(m), ...opts,
  });
  return { report, out: lines.join('\n') };
}

// ── the refusal ─────────────────────────────────────────────────────────────

test('a dead microphone refuses the take — this is the take-losing failure', async () => {
  const check = checking('silent', 'the microphone heard nothing (-91.0 dB)');
  await assert.rejects(gate(check), /heard nothing/);
});

test('the refusal says nothing was recorded, and how to record anyway', async () => {
  // Without this the presenter cannot tell a refusal from a crash, and has no
  // way past it on a machine whose meter is simply wrong.
  await assert.rejects(gate(checking('silent', 'no signal')), (err) => {
    assert.match(err.message, /Nothing was recorded/);
    assert.match(err.message, /--no-check/);
    return true;
  });
});

// ── carrying on ─────────────────────────────────────────────────────────────

test('a quiet room warns and carries on — only a dead input stops a take', async () => {
  const { report, out } = await gate(checking('quiet', 'the level is low (-47.0 dB)'));
  assert.match(out, /⚠ the level is low/);
  assert.equal(report.verdict.level, 'quiet');
});

test('a clipping input warns and carries on', async () => {
  const { out } = await gate(checking('hot', 'the level is close to clipping'));
  assert.match(out, /⚠ .*clipping/);
});

test('an unmeasurable level does not stop a take it cannot prove is bad', async () => {
  const { report } = await gate(checking('unknown', 'the level could not be measured'));
  assert.equal(report.verdict.level, 'unknown');
});

test('a good level passes without comment', async () => {
  const { out } = await gate(checking('ok', 'fine'));
  assert.equal(/⚠/.test(out), false);
  assert.match(out, /checking the camera and microphone/);
});

// ── what the check is asked to do ───────────────────────────────────────────

test('the check samples the devices the take will use, not a second resolution of them', async () => {
  const check = checking('ok');
  await gate(check);
  // A check that passes on a different camera than the one that records is
  // worse than no check at all.
  assert.equal(check.calls[0].cam, CAM);
  assert.equal(check.calls[0].mic, MIC);
});

test('the frame and the report go where the web panel reads them', async () => {
  const check = checking('ok');
  await gate(check);
  assert.equal(check.calls[0].opts.framePath, '/w/preflight.jpg');
  assert.equal(check.calls[0].opts.reportPath, '/w/preflight.json');
});

test('the sampled size defaults to the size the take records at', async () => {
  const check = checking('ok');
  await gate(check);
  assert.deepEqual(
    [check.calls[0].opts.width, check.calls[0].opts.height, check.calls[0].opts.fps],
    [1280, 720, 30]);
});

test('a requested camera size is sampled at that size too', async () => {
  const check = checking('ok');
  await gate(check, { width: 1920, height: 1080, fps: 24 });
  assert.deepEqual(
    [check.calls[0].opts.width, check.calls[0].opts.height, check.calls[0].opts.fps],
    [1920, 1080, 24]);
});

// ── skipping ────────────────────────────────────────────────────────────────

test('--no-check skips it entirely and reports no check, rather than one that passed', async () => {
  const check = checking('silent');
  const { report, out } = await gate(check, { check: false });
  assert.equal(report, null);
  assert.equal(check.calls.length, 0);
  assert.equal(out, '');
});

test('listing cameras cannot hang the web UI waiting on AVFoundation', () => {
  let opts;
  const spawn = (_bin, _args, o) => {
    opts = o;
    return { status: 1, stderr: '' };
  };
  assert.throws(() => listDevices({ spawn }), /no capture devices/);
  assert.equal(opts.timeout, LIST_DEVICES_MS);
  assert.equal(opts.killSignal, 'SIGKILL');
});

test('the device is given time to be released before the recorder opens it', async () => {
  // AVFoundation does not let go the instant the checking process exits, and a
  // recorder opening a moment too early dies with "could not lock device for
  // configuration" — the check breaking the take it exists to protect.
  assert.equal(RELEASE_MS >= 500, true);
});
