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
 *   available()          boolean, checked at call time
 *   unavailableReason()  a sentence naming the fix, printed when it is not
 *   synthesize({ text, voice, rate, outPath }) → Promise<outPath>
 *
 * Every provider writes mono 48kHz PCM WAV, so the assembly graph in
 * narrate.mjs does not branch on which voice produced a clip.
 */

import * as say from './say.mjs';
import * as cloud from './cloud.mjs';

/** Order matters: 'auto' takes the first available, so cloud outranks say. */
export const PROVIDERS = [cloud, say];

export const PROVIDER_NAMES = PROVIDERS.map((p) => p.name);

/**
 * Pick a provider.
 *
 * @param requested  a provider name, or 'auto'/null to choose by availability.
 * @throws naming the fix — a narrate run that silently fell back from the
 *         cloud voice to `say` would ship a public video in the wrong voice,
 *         which is exactly the kind of quiet substitution to refuse.
 */
export function resolveProvider(requested) {
  const want = requested && requested !== 'auto' ? String(requested) : null;

  if (want) {
    const chosen = PROVIDERS.find((p) => p.name === want);
    if (!chosen) {
      throw new Error(
        `tts: unknown provider "${want}". One of: ${PROVIDER_NAMES.join(', ')}, auto`);
    }
    if (!chosen.available()) {
      throw new Error(`tts: provider "${want}" is not usable here — ${chosen.unavailableReason()}`);
    }
    return chosen;
  }

  const found = PROVIDERS.find((p) => p.available());
  if (found) return found;
  throw new Error(
    'tts: no usable provider.\n' +
    PROVIDERS.map((p) => `  ${p.name}: ${p.unavailableReason()}`).join('\n'));
}

/** The default voice of whichever provider was picked, when none is configured. */
export function defaultVoice(provider) {
  return provider.DEFAULT_VOICE || null;
}
