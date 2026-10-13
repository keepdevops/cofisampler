// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The provider registry — the seam that keeps the voice a swap, not a rewrite.
 *
 * narrate.mjs never names a vendor. It asks for a provider and calls
 * synthesize(); everything vendor-shaped lives behind this contract, exactly as
 * everything app-shaped lives behind core/profile.mjs. That is what makes the
 * intended workflow cheap: draft the whole video with the free offline voice,
 * then re-render the public cut with a good one by setting an env var.
 *
 * A provider module exports:
 *   name                 identifier used by --provider
 *   available(config)          boolean, checked at call time
 *   unavailableReason(config)  a sentence naming the fix, printed when it is not
 *   synthesize({ text, voice, rate, outPath, config }) → Promise<outPath>
 *   synthesizeBatch(jobs, opts)  OPTIONAL — every line in one process
 *
 * `config` is the profile's narration block, passed rather than held as module
 * state so availability is a question about a given configuration, not about
 * whichever one was set last.
 *
 * synthesizeBatch exists for engines that pay a large fixed startup cost —
 * Kokoro builds a ~300MB ONNX graph per process, so one process per caption
 * would pay it per caption. Providers without it are driven line by line.
 *
 * Every provider writes mono 48kHz PCM WAV, so the assembly graph in
 * narrate.mjs does not branch on which voice produced a clip.
 */

import * as say from './say.mjs';
import * as cloud from './cloud.mjs';
import * as local from './local.mjs';

/**
 * Order matters: 'auto' takes the first available.
 *
 * cloud first because setting an API key is an explicit request for that voice;
 * then local, the best free option when it is actually set up; then say, which
 * is always there and needs nothing.
 */
export const PROVIDERS = [cloud, local, say];

export const PROVIDER_NAMES = PROVIDERS.map((p) => p.name);

/**
 * Pick a provider.
 *
 * @param requested  a provider name, or 'auto'/null to choose by availability.
 * @param config     the profile's narration block; `local` reads its command
 *                   and model paths from here, the others ignore it.
 * @throws naming the fix — a narrate run that silently fell back from the
 *         cloud voice to `say` would ship a public video in the wrong voice,
 *         which is exactly the kind of quiet substitution to refuse.
 */
export function resolveProvider(requested, config = {}) {
  const want = requested && requested !== 'auto' ? String(requested) : null;

  if (want) {
    const chosen = PROVIDERS.find((p) => p.name === want);
    if (!chosen) {
      throw new Error(
        `tts: unknown provider "${want}". One of: ${PROVIDER_NAMES.join(', ')}, auto`);
    }
    if (!chosen.available(config)) {
      throw new Error(
        `tts: provider "${want}" is not usable here — ${chosen.unavailableReason(config)}`);
    }
    return chosen;
  }

  const found = PROVIDERS.find((p) => p.available(config));
  if (found) return found;
  throw new Error(
    'tts: no usable provider.\n' +
    PROVIDERS.map((p) => `  ${p.name}: ${p.unavailableReason(config)}`).join('\n'));
}

/** The default voice of whichever provider was picked, when none is configured. */
export function defaultVoice(provider) {
  return provider.DEFAULT_VOICE || null;
}

/**
 * What a provider can be asked to speak as, or [] when it cannot say.
 *
 * Optional on the provider contract on purpose: an engine driven by a
 * configured command template genuinely does not know its own roster, and an
 * empty list means "name one yourself", never "this engine has no voices".
 */
export function voicesFor(provider, config = {}) {
  if (typeof provider?.voices !== 'function') return [];
  try {
    return provider.voices(config) || [];
  } catch (err) {
    // Listing is a convenience; a provider that cannot enumerate must not stop
    // a run that would have synthesised perfectly well.
    console.error(`tts: could not list ${provider.name} voices — ${err.message}`);
    return [];
  }
}

/**
 * Every provider with its availability, default voice and roster — one call, so
 * a UI offering a choice does not have to know the provider list exists.
 */
export function voiceReport(config = {}) {
  return PROVIDERS.map((p) => {
    const usable = p.available(config);
    return {
      name: p.name,
      available: usable,
      reason: usable ? null : p.unavailableReason(config),
      defaultVoice: p.DEFAULT_VOICE || null,
      voices: usable ? voicesFor(p, config) : [],
    };
  });
}
