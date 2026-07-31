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
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { resolveExecutable } from './browser.mjs';
import { probeDuration } from './audio.mjs';
import {
  parseDevices, pickDevice, recordArgs, parseSilenceEnds, syncOffset,
  BEEP_SECONDS, WARMUP_SECONDS, TAIL_SECONDS,
} from './camera.mjs';
import { presentHtml } from './present-page.mjs';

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

/** Find the sync beep in the raw take, so the trim lands on the video's t=0. */
function findBeep(rawPath, estimate, log) {
  const r = spawnSync('ffmpeg', [
    '-hide_banner', '-nostats', '-i', rawPath,
    // -30dB is well under a beep played through laptop speakers and well over
    // room tone; 80ms so a shorter click cannot masquerade as the beep.
    '-af', 'silencedetect=noise=-30dB:d=0.08',
    '-f', 'null', '-',
  ], { encoding: 'utf8' });
  const sync = syncOffset(parseSilenceEnds(r.stderr || ''), estimate);
  if (sync.source === 'beep') {
    log(`  sync: found the beep at ${sync.at.toFixed(3)}s ` +
        `(${sync.drift >= 0 ? '+' : ''}${sync.drift.toFixed(3)}s off the estimate)`);
  } else {
    // Loud, because a take aligned by estimate can be a fraction of a second
    // out, and that is a thing to know BEFORE building captions from it.
    log('  ⚠ sync: could not hear the beep — falling back to the wall clock.');
    log('      The take may be up to ~0.5s out. Check your speakers are on and');
    log('      not muted, then re-run: herocap present');
  }
  return sync;
}

/** Trim the raw take so its t=0 is the video's t=0, and cap it at the video's length. */
function trimTake(rawPath, outPath, at, duration, log) {
  const args = ['-hide_banner', '-loglevel', 'error', '-y'];
  // -ss before -i seeks by keyframe and is fast, but would round the cut to the
  // nearest keyframe — which is exactly the precision the beep just bought. So
  // it goes after, and the whole take is decoded.
  args.push('-i', rawPath, '-ss', at.toFixed(3), '-t', duration.toFixed(3));
  args.push(
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '1',
    '-movflags', '+faststart',
    outPath);
  const r = spawnSync('ffmpeg', args, { encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`present: could not trim the take — ${(r.stderr || '').trim()}`);
  }
  log(`  trimmed ${at.toFixed(3)}s of lead-in`);
  return outPath;
}

/**
 * Record a narration take against the finished cut.
 *
 * @param opts { video, out, camera, mic, width, height, fps, countdown, log }
 * @returns { out, duration, sync }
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

  const devices = listDevices();
  const cam = pickDevice(devices.video, opts.camera, 'video');
  const mic = pickDevice(devices.audio, opts.mic, 'audio');
  const duration = probeDuration(video);
  log(`▸ camera: [${cam.index}] ${cam.name}`);
  log(`▸ mic:    [${mic.index}] ${mic.name}`);
  log(`▸ video:  ${video} (${duration.toFixed(1)}s)`);

  mkdirSync(dirname(out), { recursive: true });
  const rawPath = `${out}.raw.mp4`;
  const countdown = Number(opts.countdown ?? 3);
  // Warm-up + countdown + the whole video + a tail, bounded so a browser that
  // dies mid-take cannot leave ffmpeg recording until the disk fills.
  const budget = WARMUP_SECONDS + countdown + duration + TAIL_SECONDS + 5;

  log('');
  log(`▸ starting the camera — ${countdown}s countdown, then talk over the video.`);
  log('  Esc abandons the take. Nothing is written until it finishes.');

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
      '--hide-scrollbars',
      '--disable-extensions',
      '--disable-features=TranslateUI,MediaRouter',
    ],
  });

  let startedAt = null;
  let aborted = null;
  try {
    const page = await browser.newPage({ viewport: null });
    const finished = new Promise((resolve) => {
      page.exposeBinding('herocapStarted', (_s, at) => { startedAt = at; });
      page.exposeBinding('herocapEnded', (_s, at) => resolve({ endedAt: at }));
      page.exposeBinding('herocapAbort', (_s, why) => { aborted = why; resolve({}); });
    });
    // Wait for the countdown+video, plus slack, then give up rather than hang a
    // terminal forever on a page that silently stopped.
    const guard = new Promise((resolve) =>
      setTimeout(() => resolve({ timeout: true }), (budget + 10) * 1000));

    await page.setContent(
      presentHtml(pathToFileURL(video).href, { countdown, beepSeconds: BEEP_SECONDS }),
      { waitUntil: 'load' });

    const result = await Promise.race([finished, guard]);
    if (result.timeout) aborted = aborted || 'the page stopped responding';
  } finally {
    await browser.close().catch(() => {});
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
  log('');
  log(`✓ ${out} — ${got.toFixed(2)}s, aligned by ${sync.source}`);
  log('  next:  herocap narrate && herocap overlay && herocap render');
  return { out, duration: got, sync };
}
