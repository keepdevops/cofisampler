// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Which camera and which microphone a take uses, and whether they work.
 *
 * Split out of present.mjs because two different commands need the answer —
 * `cofisample present` and `cofisample present --check`, plus the web UI's device
 * pickers — and a second resolution path is how a check comes to pass on a
 * different device than the one that records.
 */

import { spawnSync } from 'node:child_process';
import { parseDevices, pickDevice } from './camera.mjs';
import { runCheck } from '../pipeline/preflight.mjs';

/**
 * ffmpeg -list_devices with no timeout blocked the web process: Advanced's
 * camera pickers call this on `/api/devices`, Node is single-threaded, and
 * AVFoundation waiting on a permission prompt never returns. SIGKILL because
 * ffmpeg ignores SIGTERM on this probe (same lesson as the native screen shot).
 */
export const LIST_DEVICES_MS = 5000;

/** List what this machine can record from. */
export function listDevices({ spawn = spawnSync } = {}) {
  const r = spawn('ffmpeg',
    ['-hide_banner', '-f', 'avfoundation', '-list_devices', 'true', '-i', ''],
    { encoding: 'utf8', timeout: LIST_DEVICES_MS, killSignal: 'SIGKILL' });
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

/** How long to wait for AVFoundation to let go of a device between processes. */
export const RELEASE_MS = 700;

/**
 * The pre-flight gate: sample the devices, and decide whether a take may start.
 *
 * A muted or unclaimed microphone exits zero and records perfect silence, so
 * without this the first sign of it is a finished take with no voice on it.
 * Only 'silent' stops the take — a quiet or hot level is a judgement the
 * presenter can act on, a dead input cannot be talked around.
 *
 * @param opts { framePath, reportPath, width, height, fps, log, check }
 * @returns the check report, or null when skipped
 */
export async function preflightGate(cam, mic, opts = {}) {
  const log = opts.log || (() => {});
  if (opts.check === false) return null;

  log('');
  log('▸ checking the camera and microphone…');
  const report = (opts.runCheckFn || runCheck)(cam, mic, {
    framePath: opts.framePath,
    reportPath: opts.reportPath || null,
    width: opts.width ?? 1280, height: opts.height ?? 720, fps: opts.fps ?? 30,
    log,
  });
  if (report.verdict.level === 'silent') {
    throw new Error(
      `present: ${report.verdict.message}\n` +
      '  Nothing was recorded. Fix the input and try again, or record anyway\n' +
      '  with:  cofisample present --no-check');
  }
  if (report.verdict.level !== 'ok') log(`  ⚠ ${report.verdict.message}`);

  // AVFoundation does not release a device the instant the process using it
  // exits, and the recorder opening it a moment too early fails with "could not
  // lock device for configuration" — the check would then be the thing that
  // broke the take it exists to protect.
  await new Promise((r) => setTimeout(r, opts.releaseMs ?? RELEASE_MS));
  return report;
}
