// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Aligning a raw take to the video it was given against, and cutting it to fit.
 *
 * Split out of present.mjs because it is a distinct job with a distinct failure:
 * everything here happens after the presenter has walked away, and getting it
 * wrong produces a file that plays perfectly and is half a second out of step
 * with every caption built from it.
 *
 * The arithmetic itself lives in camera.mjs (syncOffset, parseSilenceEnds) and is
 * tested without a camera; this is the ffmpeg around it.
 */

import { spawnSync } from 'node:child_process';
import { parseSilenceEnds, syncOffset } from './camera.mjs';

/** Find the sync beep in the raw take, so the trim lands on the video's t=0. */
export function findBeep(rawPath, estimate, log) {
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
    log('      not muted, then re-run: cofisample present');
  }
  return sync;
}

/** Trim the raw take so its t=0 is the video's t=0, and cap it at the video's length. */
export function trimTake(rawPath, outPath, at, duration, log) {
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

