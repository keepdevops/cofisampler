// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What a finished take is, said out loud and written down.
 *
 * Split out of present.mjs because none of it survives in the file. That a take
 * was aligned by the wall clock rather than the beep — the difference between
 * captions on the word and captions half a second late — is invisible in an mp4,
 * and the log that said so scrolls away.
 */

import { writeFileSync } from 'node:fs';

/** Where playback began, as an offset into the recording — refined later by the beep. */
export function takeEstimate(startedAt, recordingSince) {
  return Math.max(0, (startedAt - recordingSince) / 1000);
}

/** The record of a take, as JSON-able data. */
export function takeReport({ out, duration, attempts, sync, cam, mic, check, at }) {
  return {
    at,
    out,
    duration,
    attempts,
    sync,
    camera: { index: cam.index, name: cam.name },
    mic: { index: mic.index, name: mic.name },
    check: check && { level: check.level, verdict: check.verdict },
  };
}

/**
 * Write the record beside the take.
 *
 * A report that cannot be written does not fail the take — the take is on disk
 * and usable; the note about it is not worth throwing away a performance for.
 * It is logged rather than swallowed, so a panel reading a stale report has
 * something in the log that explains why.
 */
export function writeTakeReport(path, data, log = () => {}) {
  try {
    writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
    return true;
  } catch (err) {
    log(`  ⚠ could not write ${path}: ${err.message}`);
    return false;
  }
}

/**
 * Say how the take came out, including the two ways it can be quietly wrong.
 *
 * @param opts { out, got, wanted, sync, attempts, log }
 */
export function summarise({ out, got, wanted, sync, attempts, log = () => {} }) {
  log('');
  log(`✓ ${out} — ${got.toFixed(2)}s, aligned by ${sync.source}`
      + (attempts > 1 ? ` (take ${attempts})` : ''));
  // A trim that asks for more than the recording holds is not an error to
  // ffmpeg — it just stops early, and the take comes out short with the last
  // words missing. Silent until it is played back, so it is said here.
  if (wanted - got > 0.25) {
    log(`  ⚠ the take is ${(wanted - got).toFixed(2)}s shorter than the video — `
        + 'the recording ended before the cut did, so its last words are missing.');
  }
  if (sync.source !== 'beep') {
    log('  ⚠ this take is aligned by the wall clock and may be ~0.5s out.');
  }
  log('  next:  cofisample narrate && cofisample overlay && cofisample render');
}
