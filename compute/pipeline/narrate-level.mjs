// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Levelling one clip before the mix — kept apart from narrate.mjs because
 * measuring, gaining and reporting an under-levelled line has become its own
 * concern with its own vocabulary.
 *
 * Engines disagree about level by several dB — the comment on LOUDNORM in
 * compute/pipeline/audio.mjs records Kokoro at 5.7 dB under macOS `say` on the same
 * lines — and loudnorm on the MIXED track (mixGraph) cannot correct that: it
 * moves the whole programme together, so it sets the finished level but can
 * never bring two engines level with EACH OTHER. A run that mixes voices
 * therefore levels each line first, before the mix.
 *
 * A single-voice run is not levelling anything — there is only ever one
 * engine's level in the finished mix, and loudnorm alone already handles it
 * the way it always has. isLevellingRun is that gate, and it is what keeps
 * an existing single-voice video byte-identical: no measureLoudness
 * subprocess, gain 0, unchanged ffmpeg argv, unchanged cache filename.
 */

import { measureLoudness, levelFor } from './audio.mjs';
import { isMixed } from '../writing/cast.mjs';

/** Whether this run's cast crosses more than one {provider, voice} — see above. */
export function isLevellingRun(speakers) {
  return isMixed(speakers);
}

/**
 * Measure and gain one clip, or skip both when the run is not levelling.
 *
 * Bundles measureLoudness + levelFor into one question so the fitting loop
 * in narrate.mjs does not have to know the gate applies to the MEASUREMENT
 * too, not just the gain — measuring a single-voice clip would cost an extra
 * ffmpeg pass for a number nothing then uses.
 *
 * @returns { gain, clamped, measured }  measured is null when not levelling
 *          or when ffmpeg could not read the clip (see measureLoudness).
 */
export function levelClip(rawPath, levelling) {
  const measured = levelling ? measureLoudness(rawPath) : null;
  const { gain, clamped } = levelFor(measured);
  return { gain, clamped, measured };
}

/**
 * A clip more than 12 dB under target still ships under-corrected — the
 * clamp in levelFor protects against amplifying room noise, but that means
 * the fix stopped short, and nothing else would say so short of listening to
 * the finished mix. Reported per beat, the same as an overrunning line.
 *
 * @param entries [{ id, measured }]
 */
export function reportUnderLevel(entries, log) {
  for (const u of entries) {
    log(`  ⚠ ${String(u.id).padEnd(12)} measured ${u.measured.toFixed(1)} LUFS — still under ` +
        `-16 LUFS after the +12 dB clamp; re-record the line or use a different voice`);
  }
}
