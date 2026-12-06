// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The recorder's lifetime, tested without a camera.
 *
 * Two things here are load-bearing and invisible: the budget, which is the only
 * thing standing between a browser that dies mid-take and an ffmpeg filling the
 * disk; and SIGINT, without which the mp4 has no moov atom and nothing — not even
 * the trim about to run — can open it.
 *
 *   node --test compute/present/present-recorder.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { WARMUP_SECONDS, TAIL_SECONDS } from './camera.mjs';
import { recorderBudget, startRecorder, stopRecorder, overrunMs } from './present-recorder.mjs';

const CAM = { index: 0, name: 'FaceTime HD Camera' };
const MIC = { index: 1, name: 'MacBook Pro Microphone' };

/** A stand-in for a spawned ffmpeg. Alive until it is told otherwise. */
function fakeFfmpeg({ exitCode = null, stderr = '' } = {}) {
  const proc = new EventEmitter();
  proc.stderr = new EventEmitter();
  proc.exitCode = exitCode;
  proc.signals = [];
  proc.kill = (sig) => { proc.signals.push(sig); proc.exitCode = 255; proc.emit('close', 255); };
  // Deliver the stderr on the next tick, as a real pipe would.
  if (stderr) setImmediate(() => proc.stderr.emit('data', Buffer.from(stderr)));
  return proc;
}

function spawning(proc) {
  const calls = [];
  return {
    calls,
    fn: (cmd, args, opts) => { calls.push({ cmd, args, opts }); return proc; },
  };
}

// ── how long to roll ────────────────────────────────────────────────────────

test('the budget covers the warm-up, every permitted attempt, and a tail', () => {
  const b = recorderBudget({ countdown: 3, duration: 30, takes: 3 });
  assert.equal(b, WARMUP_SECONDS + (3 + 30 + TAIL_SECONDS) * 3 + 5);
});

test('more retries buy more recording — a take that runs out of budget is truncated', () => {
  const three = recorderBudget({ countdown: 3, duration: 30, takes: 3 });
  const five = recorderBudget({ countdown: 3, duration: 30, takes: 5 });
  assert.equal(five > three, true);
  // Each extra attempt is worth a whole run at the video, not a fixed pad.
  assert.equal(five - three, (3 + 30 + TAIL_SECONDS) * 2);
});

test('the budget is bounded — a dead browser cannot record until the disk fills', () => {
  assert.equal(Number.isFinite(recorderBudget({ countdown: 3, duration: 30, takes: 3 })), true);
});

test('the overrun pays back the warm-up as well as the tail', () => {
  // avfoundation delivers no frames for ~1.5s after spawn, so the recording is
  // permanently that much shorter than the time it ran. Waiting only the tail
  // leaves the trim asking for more file than exists.
  assert.equal(overrunMs(), (WARMUP_SECONDS + TAIL_SECONDS) * 1000 + 500);
  assert.equal(overrunMs() > TAIL_SECONDS * 1000, true);
});

// ── starting ────────────────────────────────────────────────────────────────

test('the camera and mic go to ffmpeg, writing to the raw path', async () => {
  const s = spawning(fakeFfmpeg());
  const rec = await startRecorder({
    cam: CAM, mic: MIC, seconds: 60, outPath: '/p/me.mp4.raw.mp4',
    spawnFn: s.fn, settleMs: 0,
  });
  assert.equal(s.calls[0].cmd, 'ffmpeg');
  assert.equal(s.calls[0].args.at(-1), '/p/me.mp4.raw.mp4');
  // stdout is discarded but stderr must be piped — it is the only account of
  // why a camera refused to open.
  assert.deepEqual(s.calls[0].opts.stdio, ['ignore', 'ignore', 'pipe']);
  assert.equal(typeof rec.since, 'number');
});

test('a camera that refuses to open fails in the first second, not after a take', async () => {
  const proc = fakeFfmpeg({ exitCode: 1, stderr: 'could not lock device for configuration' });
  await assert.rejects(
    startRecorder({
      cam: CAM, mic: MIC, seconds: 60, outPath: '/p/raw.mp4',
      spawnFn: spawning(proc).fn, settleMs: 5,
    }),
    // The message has to point at Privacy & Security: this is nearly always a
    // permissions problem, and ffmpeg's own wording does not say so.
    /Privacy & Security/);
});

test('a refusal with no stderr still reports the exit code rather than an empty reason', async () => {
  const proc = fakeFfmpeg({ exitCode: 69 });
  await assert.rejects(
    startRecorder({
      cam: CAM, mic: MIC, seconds: 60, outPath: '/p/raw.mp4',
      spawnFn: spawning(proc).fn, settleMs: 5,
    }),
    /ffmpeg exited 69/);
});

test('a clean exit during the settle wait is not a failure — a bounded run may end', async () => {
  const proc = fakeFfmpeg({ exitCode: 0 });
  const rec = await startRecorder({
    cam: CAM, mic: MIC, seconds: 60, outPath: '/p/raw.mp4',
    spawnFn: spawning(proc).fn, settleMs: 0,
  });
  assert.equal(rec.proc.exitCode, 0);
});

test('stderr is kept, so "the camera wrote nothing" can say why', async () => {
  const proc = fakeFfmpeg({ stderr: 'Input/output error' });
  const rec = await startRecorder({
    cam: CAM, mic: MIC, seconds: 60, outPath: '/p/raw.mp4',
    spawnFn: spawning(proc).fn, settleMs: 5,
  });
  assert.match(rec.stderr(), /Input\/output error/);
});

// ── stopping ────────────────────────────────────────────────────────────────

test('stopping interrupts rather than kills — a hard kill leaves an unopenable mp4', async () => {
  const proc = fakeFfmpeg();
  const rec = await startRecorder({
    cam: CAM, mic: MIC, seconds: 60, outPath: '/p/raw.mp4',
    spawnFn: spawning(proc).fn, settleMs: 0,
  });
  await stopRecorder(rec);
  assert.deepEqual(proc.signals, ['SIGINT']);
});

test('stopping waits for the process to close, so the trim never reads a half-written file', async () => {
  const proc = fakeFfmpeg();
  proc.kill = () => { setTimeout(() => { proc.exitCode = 255; proc.emit('close', 255); }, 20); };
  const rec = await startRecorder({
    cam: CAM, mic: MIC, seconds: 60, outPath: '/p/raw.mp4',
    spawnFn: spawning(proc).fn, settleMs: 0,
  });
  await stopRecorder(rec);
  assert.equal(proc.exitCode, 255);
});

test('a recorder that already ended is not signalled again', async () => {
  const proc = fakeFfmpeg({ exitCode: 0 });
  const rec = await startRecorder({
    cam: CAM, mic: MIC, seconds: 60, outPath: '/p/raw.mp4',
    spawnFn: spawning(proc).fn, settleMs: 0,
  });
  setImmediate(() => proc.emit('close', 0));
  await stopRecorder(rec);
  assert.deepEqual(proc.signals, []);
});
