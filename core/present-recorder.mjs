// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The ffmpeg process that is rolling while the presenter talks.
 *
 * Split out of present.mjs because its lifetime is not the take's: it starts
 * before the browser opens, survives every retry within one session, and has to
 * be stopped in a particular way afterwards. Everything here is about keeping a
 * recording that outlives the thing being recorded.
 */

import { spawn } from 'node:child_process';
import { recordArgs, WARMUP_SECONDS, TAIL_SECONDS } from './camera.mjs';

/**
 * How long to let the camera roll for a whole session.
 *
 * Warm-up + every permitted attempt + a tail, bounded so a browser that dies
 * mid-take cannot leave ffmpeg recording until the disk fills.
 */
export function recorderBudget({ countdown, duration, takes }) {
  return WARMUP_SECONDS + (countdown + duration + TAIL_SECONDS) * takes + 5;
}

/**
 * Start recording, and prove the camera actually opened.
 *
 * The settle wait is the point: a camera that refuses to open fails here, in
 * the first second, rather than after the presenter has given a whole take to a
 * file that was never opened.
 *
 * @param opts { cam, mic, width, height, fps, seconds, outPath, log }
 * @returns { proc, since, done, stderr() }
 */
export async function startRecorder(opts) {
  const spawnFn = opts.spawnFn || spawn;
  const proc = spawnFn('ffmpeg', recordArgs({
    videoIndex: opts.cam.index, audioIndex: opts.mic.index,
    width: opts.width ?? 1280, height: opts.height ?? 720, fps: opts.fps ?? 30,
    seconds: opts.seconds, outPath: opts.outPath,
  }), { stdio: ['ignore', 'ignore', 'pipe'] });

  let err = '';
  proc.stderr.on('data', (b) => { err += b.toString(); });
  const since = Date.now();
  const done = new Promise((resolve) => proc.on('close', resolve));

  await new Promise((r) => setTimeout(r, opts.settleMs ?? 400));
  if (proc.exitCode !== null && proc.exitCode !== 0) {
    throw new Error(
      `present: the camera could not be opened — ${err.trim() || `ffmpeg exited ${proc.exitCode}`}\n` +
      '  On macOS, grant Camera and Microphone access to your terminal in\n' +
      '  System Settings → Privacy & Security, then restart the terminal.');
  }
  return { proc, since, done, stderr: () => err };
}

/**
 * Stop recording and wait for the file to be closed properly.
 *
 * SIGINT rather than kill: ffmpeg finalises the moov atom on it, and a hard
 * kill leaves an mp4 no decoder will open — including the one about to trim it.
 */
export async function stopRecorder(rec) {
  if (rec.proc.exitCode === null) rec.proc.kill('SIGINT');
  await rec.done;
}

/**
 * Keep rolling past the last frame, for the tail AND for the warm-up.
 *
 * TAIL_SECONDS was only ever spent in the budget arithmetic — teardown began
 * the instant `ended` fired — and that alone made a 36.25s cut produce a 34.75s
 * take with its last words missing. But the tail is only half of it:
 * avfoundation does not start delivering frames when ffmpeg is spawned, it
 * starts ~1.5s later (measured: 8.00s of wall clock, 6.59s of file), so the
 * recording is permanently that much shorter than the time it ran. The gap
 * taken at the beginning has to be paid back at the end or the trim asks for
 * more file than exists — which ffmpeg answers by stopping early, silently.
 */
export function overrunMs() {
  return (WARMUP_SECONDS + TAIL_SECONDS) * 1000 + 500;
}
