// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The check that runs before the camera rolls: is this the right camera, and is
 * the microphone actually hearing anything?
 *
 * Why this exists. `pickDevice` resolves a device from a flag and hands it to
 * ffmpeg, and `runPresent` only notices a problem if ffmpeg exits non-zero. A
 * microphone that is muted, plugged into the wrong input, or claimed by another
 * application exits zero and records a perfectly valid file of silence — which
 * you discover after giving a whole take to it. Framing is the same story with a
 * different ending: nothing in the pipeline knows you are half out of frame.
 *
 * So this samples the real devices, through the real backend, before the take:
 * a couple of seconds of avfoundation, the LAST frame written to disk, and the
 * measured level of what the mic heard. Same code path as the recording, so a
 * pass here means the recording path works — which a getUserMedia self-view in
 * the browser could not promise, since Chromium carries its own macOS camera
 * grant separate from the terminal's.
 *
 * The argv, the parsing and the verdict are pure and tested without a camera —
 * they are the parts that go wrong in ways you only find out later. runCheck at
 * the foot of the file is the thin driver that spawns ffmpeg around them.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { recordArgs } from '../present/camera.mjs';

/** How long to sample. Long enough for the camera to warm up and for you to speak. */
export const SAMPLE_SECONDS = 2.5;

/**
 * Below this peak, the input is not quiet — it is not connected.
 *
 * A muted or unplugged avfoundation input measures exactly -91.0 dB (digital
 * silence). Room tone through a laptop mic sits well above -60, so this
 * threshold separates "nothing is arriving" from "nobody spoke during the
 * sample", and only the first is worth refusing to record over.
 */
export const SILENT_DB = -60;

/** Below this peak there is signal, but a take at this level will be thin. */
export const QUIET_DB = -30;

/** Above this peak, the loudest moments are close enough to 0 dBFS to clip. */
export const HOT_DB = -1.5;

/**
 * The last frame of a recorded clip, as a JPEG.
 *
 * The LAST frame, not the first: avfoundation's opening frames are routinely
 * black or mid-exposure, and a black square is a useless answer to "am I in
 * frame?". -sseof seeks from the end, so this holds however long the clip is.
 * q:v 4 keeps it small enough to inline into a JSON response.
 */
export function frameArgs(clipPath, framePath) {
  if (!clipPath || !framePath) {
    throw new Error('preflight: frameArgs needs a clipPath and a framePath');
  }
  return [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-sseof', '-0.5', '-i', clipPath,
    '-frames:v', '1', '-q:v', '4', framePath,
  ];
}

/** What volumedetect makes of a recorded clip's audio track. */
export function levelArgs(clipPath) {
  if (!clipPath) throw new Error('preflight: levelArgs needs a clipPath');
  return ['-hide_banner', '-nostats', '-i', clipPath, '-af', 'volumedetect', '-f', 'null', '-'];
}

/**
 * The measured level, from volumedetect's stderr.
 *
 * Returns nulls rather than throwing when the lines are absent: an ffmpeg that
 * produced no audio filter output is itself the finding, and the caller's
 * verdict says so in words. Throwing here would replace a usable warning with a
 * stack trace.
 */
export function parseVolume(stderr) {
  const num = (label) => {
    const m = new RegExp(`${label}:\\s*(-?[0-9.]+) dB`).exec(String(stderr));
    return m && Number.isFinite(Number(m[1])) ? Number(m[1]) : null;
  };
  return { mean: num('mean_volume'), max: num('max_volume') };
}

/**
 * Turn a measurement into a decision.
 *
 * `ok` is the only level that proceeds without comment. `silent` is the one that
 * must stop a take: everything else is a judgement call the presenter can
 * overrule by talking louder, but a dead input cannot be overruled at all.
 *
 * @returns { level: 'silent'|'quiet'|'hot'|'ok'|'unknown', message }
 */
export function verdict(level) {
  const max = level?.max;
  if (max == null) {
    return {
      level: 'unknown',
      message: 'the microphone level could not be measured — recording anyway, '
        + 'but listen back before you build on this take',
    };
  }
  if (max <= SILENT_DB) {
    return {
      level: 'silent',
      message: `the microphone heard nothing (peak ${max.toFixed(1)} dB). It is muted, `
        + 'claimed by another application, or the wrong input is selected. '
        + 'Check System Settings → Sound → Input, then run the check again.',
    };
  }
  if (max < QUIET_DB) {
    return {
      level: 'quiet',
      message: `the microphone is very quiet (peak ${max.toFixed(1)} dB) — `
        + 'move closer or raise the input volume, or the narration will sit under the music',
    };
  }
  if (max > HOT_DB) {
    return {
      level: 'hot',
      message: `the microphone is close to clipping (peak ${max.toFixed(1)} dB) — `
        + 'back off or lower the input volume',
    };
  }
  return { level: 'ok', message: `microphone peak ${max.toFixed(1)} dB` };
}

/**
 * A level as a bar, for a terminal that has no pixels to show a meter in.
 *
 * Scaled from SILENT_DB to 0, because the useful range of a recording level is
 * the top 60 dB — a linear map of the full float range would leave every real
 * measurement pinned to the right-hand end.
 */
export function meter(db, width = 20) {
  if (db == null || !Number.isFinite(db)) return `[${'?'.repeat(width)}]`;
  const ratio = Math.max(0, Math.min(1, (db - SILENT_DB) / (0 - SILENT_DB)));
  const filled = Math.round(ratio * width);
  return `[${'█'.repeat(filled)}${'·'.repeat(width - filled)}]`;
}

// ── the driver ──────────────────────────────────────────────────────────────
// Everything above is pure and covered by preflight.test.mjs. Below is the part
// that needs a camera, kept thin for that reason: it spawns, hands the output to
// the parsers, and writes down what they said.

/**
 * Sample the devices and report what came back.
 *
 * Devices arrive already resolved rather than being looked up here — present.mjs
 * owns `listDevices`/`pickDevice`, and a second resolution path could pick a
 * different camera than the one about to record, which is precisely the class of
 * surprise this check exists to remove.
 *
 * Never throws on a bad level: the verdict IS the result. Only a failure to run
 * the sample at all is an exception, because then there is nothing to report.
 *
 * @param cam   { index, name } from pickDevice
 * @param mic   { index, name } from pickDevice
 * @param opts  { framePath, reportPath, width, height, fps, seconds, log }
 * @returns { camera, mic, level, verdict, frame, seconds, at }
 */
export function runCheck(cam, mic, opts = {}) {
  const log = opts.log || (() => {});
  const framePath = opts.framePath;
  const seconds = Number(opts.seconds ?? SAMPLE_SECONDS);
  const clipPath = `${framePath}.clip.mp4`;

  // Record a clip with the SAME command the take itself uses, then read the clip.
  //
  // The tempting shape — one ffmpeg reading the device and writing both a JPEG
  // and a level in one pass — does not terminate: with two outputs on an
  // avfoundation input, ffmpeg reaches the -t limit and then sits there holding
  // the camera. Measured at 18s and climbing for a 2.5s sample. Reading a file
  // afterwards is a few hundred milliseconds, always ends, and has the better
  // property besides: what gets checked is exactly what gets recorded.
  const cap = spawnSync('ffmpeg', recordArgs({
    videoIndex: cam.index, audioIndex: mic.index,
    width: opts.width ?? 1280, height: opts.height ?? 720, fps: opts.fps ?? 30,
    seconds, outPath: clipPath,
  }), {
    encoding: 'utf8',
    // A device that never delivers — held by another application, or waiting
    // behind a permission prompt — would otherwise block forever, and a check
    // that hangs is worse than one that never ran.
    timeout: Math.round((seconds + 15) * 1000),
    killSignal: 'SIGKILL',
  });

  if (cap.error?.code === 'ETIMEDOUT') {
    throw new Error(
      'preflight: the camera never delivered a frame.\n' +
      '  Another application is usually holding it — close anything with a video\n' +
      '  call open — or macOS is waiting on a permission prompt for this terminal\n' +
      '  (System Settings → Privacy & Security → Camera).');
  }
  // A device that will not open must fail here rather than being reported as a
  // level of null — "could not measure" and "could not open the device" call for
  // completely different things from the person reading it.
  if (cap.status !== 0 || !existsSync(clipPath)) {
    throw new Error(
      `preflight: the camera or microphone could not be opened — ${(cap.stderr || '').trim()}\n` +
      '  On macOS, grant Camera and Microphone access to your terminal in\n' +
      '  System Settings → Privacy & Security, then restart the terminal.');
  }

  const frame = spawnSync('ffmpeg', frameArgs(clipPath, framePath), { encoding: 'utf8' });
  if (frame.status !== 0) {
    // Not fatal: the level is the half that can refuse a take, and losing the
    // picture should not cost you the reading.
    log(`  ⚠ could not extract a frame — ${(frame.stderr || '').trim()}`);
  }
  const vol = spawnSync('ffmpeg', levelArgs(clipPath), { encoding: 'utf8' });
  rmSync(clipPath, { force: true });

  const level = parseVolume(vol.stderr || '');
  const report = {
    at: Date.now(),
    camera: { index: cam.index, name: cam.name },
    mic: { index: mic.index, name: mic.name },
    level,
    verdict: verdict(level),
    // Relative: the report is read by a web UI that resolves paths against the
    // profile, and an absolute path from this machine means nothing there.
    frame: existsSync(framePath) ? basename(framePath) : null,
    seconds,
  };

  log(`  camera: [${cam.index}] ${cam.name}`);
  log(`  mic:    [${mic.index}] ${mic.name}`);
  log(`  level:  ${meter(level.max)} ${report.verdict.message}`);
  if (!report.frame) {
    log('  ⚠ no frame was captured — the camera opened but delivered nothing');
  } else {
    log(`  frame:  ${framePath}`);
  }

  if (opts.reportPath) {
    try {
      writeFileSync(opts.reportPath, `${JSON.stringify(report, null, 2)}\n`);
    } catch (err) {
      // Not fatal — the check has already told the terminal what it found — but
      // the web UI reads this file, so silence here is a panel that shows a
      // stale result with no hint that it is stale.
      log(`  ⚠ could not write ${opts.reportPath}: ${err.message}`);
    }
  }
  return report;
}
