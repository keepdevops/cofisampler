/**
 * Stage 2.4 of the pipeline, and the only one with a person in it:
 *
 *   herocap present [--profile DIR] [--camera N] [--mic N] [--take 2]
 *
 * Plays the finished silent cut fullscreen and records you narrating over it,
 * writing the take to the profile's presenter.source.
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
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { resolveExecutable } from './browser.mjs';
import { probeDuration } from './audio.mjs';
import {
  parseDevices, pickDevice, recordArgs,
  BEEP_SECONDS, WARMUP_SECONDS, TAIL_SECONDS,
} from './camera.mjs';
import { findBeep, trimTake } from './present-trim.mjs';
import { presentHtml } from './present-page.mjs';
import { runCheck } from './preflight.mjs';

/**
 * Resolve the pair of devices a take will use.
 *
 * One function, so the pre-flight check and the recording cannot disagree about
 * which camera "the camera" is — a check that passes on a different device than
 * the one that records is worse than no check.
 */
export function resolveDevices(camera, mic) {
  const devices = listDevices();
  return {
    cam: pickDevice(devices.video, camera, 'video'),
    mic: pickDevice(devices.audio, mic, 'audio'),
  };
}

/** List what this machine can record from. */
export function listDevices() {
  const r = spawnSync('ffmpeg',
    ['-hide_banner', '-f', 'avfoundation', '-list_devices', 'true', '-i', ''],
    { encoding: 'utf8' });
  // Listing devices IS a non-zero exit for ffmpeg — it has no input to open. A
  // status check here would report every healthy machine as broken.
  const devices = parseDevices(r.stderr || '');
  if (devices.video.length === 0 && devices.audio.length === 0) {
    throw new Error(
      'camera: ffmpeg found no capture devices.\n' +
      '  On macOS this is usually a permissions problem rather than a missing\n' +
      '  camera: open System Settings → Privacy & Security → Camera (and\n' +
      '  Microphone) and enable your terminal, then restart it.');
  }
  return devices;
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
  const video = opts.video;
  const out = opts.out;
  if (!video) throw new Error('present: no video to narrate to');
  if (!out) throw new Error('present: no output path given');
  if (!existsSync(video)) {
    throw new Error(
      `present: ${video} does not exist — there is nothing to narrate to yet.\n` +
      '  Build the silent cut first:  herocap build --no-presenter');
  }

  const { cam, mic } = resolveDevices(opts.camera, opts.mic);
  const duration = probeDuration(video);
  log(`▸ camera: [${cam.index}] ${cam.name}`);
  log(`▸ mic:    [${mic.index}] ${mic.name}`);
  log(`▸ video:  ${video} (${duration.toFixed(1)}s)`);

  mkdirSync(dirname(out), { recursive: true });

  // The pre-flight check, before anything is asked of the presenter. A muted or
  // unclaimed microphone exits zero and records perfect silence, so without this
  // the first sign of it is a finished take with no voice on it. Skippable with
  // --no-check for a machine that has already proved itself.
  let check = null;
  if (opts.check !== false) {
    log('');
    log('▸ checking the camera and microphone…');
    check = runCheck(cam, mic, {
      framePath: opts.framePath || `${out}.preflight.jpg`,
      reportPath: opts.checkReport || null,
      width: opts.width ?? 1280, height: opts.height ?? 720, fps: opts.fps ?? 30,
      log,
    });
    // Only 'silent' stops the take. A quiet or hot level is a judgement the
    // presenter can act on; a dead input cannot be talked around.
    if (check.verdict.level === 'silent') {
      throw new Error(
        `present: ${check.verdict.message}\n` +
        '  Nothing was recorded. Fix the input and try again, or record anyway\n' +
        '  with:  herocap present --no-check');
    }
    if (check.verdict.level !== 'ok') log(`  ⚠ ${check.verdict.message}`);
    // AVFoundation does not release a device the instant the process using it
    // exits, and the recorder opening it a moment too early fails with "could
    // not lock device for configuration" — the check would then be the thing
    // that broke the take it exists to protect.
    await new Promise((r) => setTimeout(r, 700));
  }
  const rawPath = `${out}.raw.mp4`;
  const countdown = Number(opts.countdown ?? 3);
  // How many runs at it one recording session allows. R on the page starts over
  // without tearing down ffmpeg, so every attempt lands in the same raw file and
  // the trim keeps the LAST one — see the note on `estimate` below.
  const takes = Math.max(1, Number(opts.takes ?? 3));
  // Warm-up + every permitted attempt + a tail, bounded so a browser that dies
  // mid-take cannot leave ffmpeg recording until the disk fills.
  const budget = WARMUP_SECONDS + (countdown + duration + TAIL_SECONDS) * takes + 5;

  log('');
  log(`▸ starting the camera — ${countdown}s countdown, then talk over the video.`);
  log(`  R starts the take over (${takes - 1} retr${takes === 2 ? 'y' : 'ies'} available).`);
  log('  Esc abandons it entirely. Nothing is written until a take finishes.');

  const ff = spawn('ffmpeg', recordArgs({
    videoIndex: cam.index, audioIndex: mic.index,
    width: opts.width ?? 1280, height: opts.height ?? 720, fps: opts.fps ?? 30,
    seconds: budget, outPath: rawPath,
  }), { stdio: ['ignore', 'ignore', 'pipe'] });

  let ffErr = '';
  ff.stderr.on('data', (b) => { ffErr += b.toString(); });
  const recordingSince = Date.now();
  const ffDone = new Promise((resolve) => ff.on('close', resolve));
  // A camera that refuses to open fails here, in the first second, rather than
  // after the presenter has given a whole take to a file that was never opened.
  await new Promise((r) => setTimeout(r, 400));
  if (ff.exitCode !== null && ff.exitCode !== 0) {
    throw new Error(
      `present: the camera could not be opened — ${ffErr.trim() || `ffmpeg exited ${ff.exitCode}`}\n` +
      '  On macOS, grant Camera and Microphone access to your terminal in\n' +
      '  System Settings → Privacy & Security, then restart the terminal.');
  }

  const exe = resolveExecutable();
  const browser = await chromium.launch({
    executablePath: exe.path,
    headless: false,
    args: [
      '--start-fullscreen',
      '--autoplay-policy=no-user-gesture-required',
      // The page is a file:// document and the cut it plays is a file:// video.
      // Without this Chromium refuses the video as a cross-origin local resource
      // and the take aborts with "the video could not be decoded".
      '--allow-file-access-from-files',
      '--hide-scrollbars',
      '--disable-extensions',
      '--disable-features=TranslateUI,MediaRouter',
    ],
  });

  let startedAt = null;
  let aborted = null;
  let attempts = 0;
  const pagePath = `${out}.present.html`;
  try {
    const page = await browser.newPage({ viewport: null });
    const finished = new Promise((resolve) => {
      // Called once per attempt. The LAST value is the one that counts: a
      // restart leaves the abandoned take earlier in the same raw file, and
      // syncOffset looks for the beep nearest this estimate, so overwriting is
      // exactly what makes the trim land on the take that was kept.
      page.exposeBinding('herocapStarted', (_s, at) => { startedAt = at; attempts++; });
      page.exposeBinding('herocapEnded', (_s, at) => resolve({ endedAt: at }));
      page.exposeBinding('herocapAbort', (_s, why) => { aborted = why; resolve({}); });
      page.exposeBinding('herocapRestart', (_s, n) => log(`  ↻ take ${n} — starting over`));
    });
    // Wait for every permitted attempt, plus slack, then give up rather than
    // hang a terminal forever on a page that silently stopped.
    const guard = new Promise((resolve) =>
      setTimeout(() => resolve({ timeout: true }), (budget + 10) * 1000));

    // Written to disk and navigated to, rather than handed to setContent.
    // setContent leaves the page on about:blank, and Chromium will not let an
    // about:blank document load a file:// video — the take then aborts with
    // "the video could not be decoded" before anyone has said a word.
    writeFileSync(pagePath, presentHtml(pathToFileURL(video).href, {
      countdown, beepSeconds: BEEP_SECONDS, takes, prompter: opts.prompter,
    }));
    await page.goto(pathToFileURL(pagePath).href, { waitUntil: 'load' });

    const result = await Promise.race([finished, guard]);
    if (result.timeout) aborted = aborted || 'the page stopped responding';

    // Keep rolling past the last frame, for the tail AND for the warm-up.
    //
    // TAIL_SECONDS was only ever spent in the budget arithmetic — teardown began
    // the instant `ended` fired — and that alone made a 36.25s cut produce a
    // 34.75s take with its last words missing. But the tail is only half of it:
    // avfoundation does not start delivering frames when ffmpeg is spawned, it
    // starts ~1.5s later (measured: 8.00s of wall clock, 6.59s of file), so the
    // recording is permanently that much shorter than the time it ran. The gap
    // taken at the beginning has to be paid back at the end or the trim asks for
    // more file than exists — which ffmpeg answers by stopping early, silently.
    if (!aborted) {
      await new Promise((r) => setTimeout(r, (WARMUP_SECONDS + TAIL_SECONDS) * 1000 + 500));
    }
  } finally {
    await browser.close().catch(() => {});
    rmSync(pagePath, { force: true });
    // SIGINT rather than kill: ffmpeg finalises the moov atom on it, and a hard
    // kill leaves an mp4 no decoder will open — including the one about to trim it.
    if (ff.exitCode === null) ff.kill('SIGINT');
    await ffDone;
  }

  if (aborted) {
    rmSync(rawPath, { force: true });
    throw new Error(`present: take abandoned (${aborted}) — nothing written`);
  }
  if (!existsSync(rawPath)) {
    throw new Error(`present: the camera wrote nothing to ${rawPath}. ${ffErr.trim()}`);
  }

  // Where playback began, as a fraction of the recording — refined by the beep.
  const estimate = Math.max(0, (startedAt - recordingSince) / 1000);
  const sync = findBeep(rawPath, estimate, log);

  // Keep the previous take rather than overwriting it: a retry that turns out
  // worse than the take it replaced should be recoverable.
  if (existsSync(out)) renameSync(out, `${out}.prev`);
  trimTake(rawPath, out, sync.at, duration, log);
  rmSync(rawPath, { force: true });

  const got = probeDuration(out);
  const result = { out, duration: got, sync, attempts, check };

  // Write down what this take is, because none of it survives in the file. That
  // it was aligned by the wall clock rather than the beep — the difference
  // between captions on the word and captions half a second late — is invisible
  // in an mp4, and the log that said so scrolls away.
  if (opts.report) {
    try {
      writeFileSync(opts.report, `${JSON.stringify({
        at: Date.now(),
        out,
        duration: got,
        attempts,
        sync,
        camera: { index: cam.index, name: cam.name },
        mic: { index: mic.index, name: mic.name },
        check: check && { level: check.level, verdict: check.verdict },
      }, null, 2)}\n`);
    } catch (err) {
      log(`  ⚠ could not write ${opts.report}: ${err.message}`);
    }
  }

  log('');
  log(`✓ ${out} — ${got.toFixed(2)}s, aligned by ${sync.source}`
      + (attempts > 1 ? ` (take ${attempts})` : ''));
  // A trim that asks for more than the recording holds is not an error to
  // ffmpeg — it just stops early, and the take comes out short with the last
  // words missing. Silent until it is played back, so it is said here.
  if (duration - got > 0.25) {
    log(`  ⚠ the take is ${(duration - got).toFixed(2)}s shorter than the video — `
        + 'the recording ended before the cut did, so its last words are missing.');
  }
  if (sync.source !== 'beep') {
    log('  ⚠ this take is aligned by the wall clock and may be ~0.5s out.');
  }
  log('  next:  herocap narrate && herocap overlay && herocap render');
  return result;
}
