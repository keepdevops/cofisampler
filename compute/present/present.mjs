// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Stage 2.4 of the pipeline, and the only one with a person in it:
 *
 *   cofisample present [--profile DIR] [--camera N] [--mic N] [--take 2]
 *
 * Plays the finished silent cut fullscreen and records you narrating over it,
 * writing the take to a date-stamped file next to the profile's presenter.source
 * (and copying it to that source so overlay still finds the latest).
 *
 * Why narrate to the FINISHED cut rather than during capture: the demo drives
 * itself at fixed hold times you cannot slow down, so narrating live means
 * matching a script blind, and `degap` then re-times the picture out from under
 * the voice. Talking over the rendered video instead means you see exactly what
 * a viewer sees, the timeline is already fixed, and a bad take costs one retry
 * rather than a whole re-capture.
 *
 * The order that follows from that:
 *
 *   capture → degap → overlay → render      the silent cut
 *   present                                 record yourself narrating it
 *   narrate → overlay → render              fold the voice and the pip back in
 *
 * The second overlay/render is what composites the pip and muxes the audio; the
 * first exists only to give you something to talk to.
 *
 * This file is the order of those steps and nothing else. The steps themselves:
 * present-devices (which camera, and does it work), present-recorder (the ffmpeg
 * that rolls through the whole session), present-take (the page the presenter
 * performs to), present-trim (aligning the result), present-report (saying what
 * came out).
 */

import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { probeDuration } from '../pipeline/audio.mjs';
import { resolveDevices, preflightGate } from './present-devices.mjs';
import { recorderBudget, startRecorder, stopRecorder, overrunMs } from './present-recorder.mjs';
import { launchPresenterBrowser, runTake } from './present-take.mjs';
import { findBeep, trimTake } from './present-trim.mjs';
import { takeEstimate, takeReport, writeTakeReport, summarise } from './present-report.mjs';

/** Refuse early on the things that make a take pointless before anyone performs. */
function checkInputs(video, out) {
  if (!video) throw new Error('present: no video to narrate to');
  if (!out) throw new Error('present: no output path given');
  if (!existsSync(video)) {
    throw new Error(
      `present: ${video} does not exist — there is nothing to narrate to yet.\n` +
      '  Build the silent cut first:  cofisample build --no-presenter');
  }
}

/**
 * Record a narration take against the finished cut.
 *
 * @param opts { video, out, camera, mic, width, height, fps, countdown, takes,
 *        check, framePath, checkReport, report, prompter, log }
 * @returns { out, duration, sync, attempts, check }
 */
export async function runPresent(opts = {}) {
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const { video, out } = opts;
  checkInputs(video, out);

  const { cam, mic } = resolveDevices(opts.camera, opts.mic);
  const duration = probeDuration(video);
  log(`▸ camera: [${cam.index}] ${cam.name}`);
  log(`▸ mic:    [${mic.index}] ${mic.name}`);
  log(`▸ video:  ${video} (${duration.toFixed(1)}s)`);

  mkdirSync(dirname(out), { recursive: true });

  const check = await preflightGate(cam, mic, {
    check: opts.check,
    framePath: opts.framePath || `${out}.preflight.jpg`,
    reportPath: opts.checkReport,
    width: opts.width, height: opts.height, fps: opts.fps,
    log,
  });

  const rawPath = `${out}.raw.mp4`;
  const countdown = Number(opts.countdown ?? 3);
  // How many runs at it one recording session allows. R on the page starts over
  // without tearing down ffmpeg, so every attempt lands in the same raw file and
  // the trim keeps the LAST one.
  const takes = Math.max(1, Number(opts.takes ?? 3));
  const budget = recorderBudget({ countdown, duration, takes });

  log('');
  log(`▸ starting the camera — ${countdown}s countdown, then talk over the video.`);
  log(`  R starts the take over (${takes - 1} retr${takes === 2 ? 'y' : 'ies'} available).`);
  log('  Esc abandons it entirely. Nothing is written until a take finishes.');

  const rec = await startRecorder({
    cam, mic,
    width: opts.width, height: opts.height, fps: opts.fps,
    seconds: budget, outPath: rawPath,
  });

  const pagePath = `${out}.present.html`;
  const browser = await launchPresenterBrowser();
  let take;
  try {
    const page = await browser.newPage({ viewport: null });
    take = await runTake({
      page, video, pagePath, countdown, takes,
      prompter: opts.prompter,
      guardMs: (budget + 10) * 1000,
      log,
    });
    if (!take.aborted) await new Promise((r) => setTimeout(r, overrunMs()));
  } finally {
    await browser.close().catch(() => {});
    rmSync(pagePath, { force: true });
    await stopRecorder(rec);
  }

  if (take.aborted) {
    rmSync(rawPath, { force: true });
    throw new Error(`present: take abandoned (${take.aborted}) — nothing written`);
  }
  if (!existsSync(rawPath)) {
    throw new Error(`present: the camera wrote nothing to ${rawPath}. ${rec.stderr().trim()}`);
  }

  const sync = findBeep(rawPath, takeEstimate(take.startedAt, rec.since), log);

  // Keep the previous take rather than overwriting it: a retry that turns out
  // worse than the take it replaced should be recoverable.
  if (existsSync(out)) renameSync(out, `${out}.prev`);
  trimTake(rawPath, out, sync.at, duration, log);
  rmSync(rawPath, { force: true });

  const got = probeDuration(out);
  const attempts = take.attempts;
  if (opts.report) {
    writeTakeReport(opts.report, takeReport({
      out, duration: got, attempts, sync, cam, mic, check, at: Date.now(),
    }), log);
  }
  summarise({ out, got, wanted: duration, sync, attempts, log });
  return { out, duration: got, sync, attempts, check };
}
