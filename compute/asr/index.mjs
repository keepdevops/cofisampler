// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The transcription registry — the same seam compute/tts/index.mjs is, pointing the
 * other way.
 *
 * When the presenter is the narration, the authored beat text stops being a
 * truthful record of what was said: a person talking to a script still
 * paraphrases, backtracks and adds a sentence. Burning that mismatch into the
 * caption sidecars would make the accessibility artifact the least accurate
 * thing in the export, so the sidecars come from the audio instead.
 *
 * A provider module exports:
 *   name                       identifier used by --asr
 *   available(config)          boolean, checked at call time
 *   unavailableReason(config)  a sentence naming the fix
 *   transcribe({ audioPath, language, config }) → Promise<[{ start, end, text }]>
 *   describe(config)           what ran, for narration.json's provenance
 *
 * Times are SECONDS on the finished video's clock. That holds because the
 * presenter track is laid at t=0 by compute/present/presenter-audio.mjs, so the transcript's
 * own timeline and the video's are the same one.
 */

import * as local from './local.mjs';
import * as cloud from './cloud.mjs';

/**
 * Order matters: 'auto' takes the first available.
 *
 * local first, unlike the TTS registry — the input here is a recording of the
 * user's own voice, and uploading it should be something asked for rather than
 * something that happens because a key was set for an unrelated reason.
 */
export const PROVIDERS = [local, cloud];

export const PROVIDER_NAMES = PROVIDERS.map((p) => p.name);

/**
 * Pick a transcriber.
 *
 * @param requested a provider name, 'auto'/null to choose by availability, or
 *                  'none' to skip transcription entirely.
 * @param config    the profile's narration.asr block.
 * @returns the provider, or null when transcription was declined.
 */
export function resolveProvider(requested, config = {}) {
  const want = requested && requested !== 'auto' ? String(requested) : null;
  if (want === 'none') return null;

  if (want) {
    const chosen = PROVIDERS.find((p) => p.name === want);
    if (!chosen) {
      throw new Error(
        `asr: unknown transcriber "${want}". One of: ${PROVIDER_NAMES.join(', ')}, auto, none`);
    }
    if (!chosen.available(config)) {
      throw new Error(
        `asr: transcriber "${want}" is not usable here — ${chosen.unavailableReason(config)}`);
    }
    return chosen;
  }
  return PROVIDERS.find((p) => p.available(config)) || null;
}

/** Why nothing is available, for the caller that has to explain a fallback. */
export function noProviderReason(config = {}) {
  return PROVIDERS.map((p) => `  ${p.name}: ${p.unavailableReason(config)}`).join('\n');
}
