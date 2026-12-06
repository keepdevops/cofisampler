// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Which voice a profile actually speaks in — one answer, for every door.
 *
 * A voice can be chosen in three places, and all three are legitimate:
 *
 *   --provider/--voice        this run, typed just now
 *   .cofisample-voice         this machine, picked in the wizard, not committed
 *   profile.mjs narration     this app, committed, what a clone of the repo gets
 *
 * What is not legitimate is two ANSWERS. The wizard honoured its override file
 * and `cofisample build --profile P` never read it, so the same profile spoke
 * differently depending on which door you came through, and nothing said so —
 * the shell was the only thing that knew the override existed. That is the
 * shape of every silent mismatch this pipeline already guards against, and the
 * fix is the same one: one reader, and it reports what it used.
 *
 * The precedence is deliberately the loudness of the act. Typing a flag is the
 * loudest thing you can do and wins outright; picking in the wizard is a
 * decision about this machine and beats the file; the profile is the standing
 * answer that survives a clone.
 *
 * Pure — no filesystem — so `source` can be asserted from plain values. The
 * caller reads the file; see `overrideFrom` in cli.mjs.
 */

/** Where the wizard keeps its pick, relative to the profile directory. */
export const OVERRIDE_FILE = '.cofisample-voice';

/** What stays intelligible, matching compute/tts's own bounds. */
const RATE_MIN = 60;
const RATE_MAX = 400;

/**
 * A name that can safely become argv.
 *
 * Permissive about content and absolute about the first character: `say` ships
 * "Grandma (English (UK))", so brackets and spaces are ordinary, while a
 * leading `-` would arrive at the CLI as a flag. Same rule the browser
 * allowlist enforces in ui/server/server-run.mjs, for the same reason.
 */
const okName = (v) => typeof v === 'string'
  && v.length > 0 && v.length <= 64
  && !v.startsWith('-')
  && /^[\p{L}\p{N}][\p{L}\p{N} ()._+-]*$/u.test(v);

/**
 * Read the wizard's file, or null.
 *
 * Refused WHOLE rather than field by field: half-applying an override ships a
 * video in a voice nobody chose, which is worse than ignoring the file and
 * saying so. Written in the shape scripts/cofisample-voice.sh writes.
 */
export function parseVoiceOverride(text) {
  const out = {};
  for (const line of String(text || '').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (key === 'provider' || key === 'voice') {
      if (!okName(value)) return null;
      out[key] = value;
    } else if (key === 'rate') {
      const n = Number(value);
      if (!Number.isInteger(n) || n < RATE_MIN || n > RATE_MAX) return null;
      out.rate = n;
    }
  }
  return Object.keys(out).length ? out : null;
}

/**
 * The voice this run will use, and where each part of it came from.
 *
 * `source` exists so `doctor` can print it. "Which voice is this profile going
 * to speak in, and why" was unanswerable without reading a shell script, and
 * the answer differed by entry point.
 *
 * @param opts { narration, override, flags }
 * @returns { provider, voice, rate, source }
 */
export function resolveVoice({ narration = {}, override = null, flags = {} } = {}) {
  const from = [];
  const pick = (key, flagValue) => {
    if (flagValue !== undefined && flagValue !== null && flagValue !== '') {
      if (!from.includes('the --provider/--voice flag')) from.push('the --provider/--voice flag');
      return flagValue;
    }
    if (override && override[key] !== undefined) {
      if (!from.includes(OVERRIDE_FILE)) from.push(OVERRIDE_FILE);
      return override[key];
    }
    if (!from.includes("the profile's narration block")) from.push("the profile's narration block");
    return narration[key];
  };

  const provider = pick('provider', flags.provider);
  const voice = pick('voice', flags.voice);
  const rate = pick('rate', flags.rate);
  // Whether the voice is merely the profile's standing answer, rather than
  // something chosen for this run. It matters because a voice name means
  // nothing outside the engine it belongs to: when the PROVIDER has been
  // overridden and the voice has not, passing the profile's voice on would
  // hand the new engine a name from the old one. narrate resolves that case
  // from `config` itself, where the chosen provider is known — so the caller
  // must be able to tell the two apart.
  const voiceFromProfile = flags.voice === undefined || flags.voice === null || flags.voice === ''
    ? !(override && override.voice !== undefined)
    : false;
  // The mirror, and it exists for one case voiceFromProfile cannot express on
  // its own: "the provider changed but the voice did not". Without it, that is
  // indistinguishable from "nothing changed at all", and the two want opposite
  // things written to the profile — see voiceToSave.
  const providerFromProfile = flags.provider === undefined || flags.provider === null || flags.provider === ''
    ? !(override && override.provider !== undefined)
    : false;
  return { provider, voice, rate, voiceFromProfile, providerFromProfile, source: from.join(' + ') };
}

/**
 * What `revoice --save` should hand to `setNarrationVoice`.
 *
 * Pulled out of cli.mjs so the decision is unit-testable without a real
 * render: `--save` must persist the voice that was ACTUALLY just used —
 * `chosen`, from resolveVoice() above — never the raw `--provider`/`--voice`
 * flags. Those are undefined on a sidecar-only `--save` (nothing typed this
 * run), which `setNarrationVoice` reads as "nothing to write" while the CLI
 * still logged success; and a lone `--voice` flag paired with `chosen.voice`
 * that came from the OLD provider would write a voice name next to an engine
 * it does not belong to. Same voiceFromProfile guard resolveVoice's other
 * callers use: a voice that is only the profile's own standing answer is not
 * something this run "chose" and writing it back is a no-op, not a fact.
 *
 * @param chosen  the object resolveVoice() returned for this run
 * @returns { provider, voice }  ready to pass to setNarrationVoice
 */
export function voiceToSave(chosen) {
  return {
    provider: chosen.provider,
    voice: voiceKeyToWrite(chosen),
  };
}

/**
 * What `--save` should do to the profile's `voice` key. Three outcomes, and the
 * third is the one that had to be learned the hard way.
 *
 *   a name       the voice was chosen for THIS run — record it
 *   undefined    nothing was overridden, so the profile already says this;
 *                writing it back is a no-op and must stay one
 *   null         the provider was overridden and the voice was not — CLEAR it
 *
 * That last case shipped as `undefined` and was wrong twice over. A profile
 * pinning `voice: 'af_heart'` (a Kokoro name) re-voiced with `--provider cloud`
 * renders with CLOUD'S OWN DEFAULT, because narrate drops a config voice whose
 * engine changed. Leaving the key alone therefore saved a profile that did not
 * describe the video it had just made — and worse, the next plain `build` saw
 * provider === config.provider, stopped treating it as overridden, and handed
 * the Kokoro name straight to the OpenAI engine. The exact mispairing --save
 * exists to prevent, one save-cycle later.
 *
 * Clearing is the honest answer rather than substituting the new engine's
 * default: it needs no knowledge of any engine's roster at save time, and a
 * profile with a provider and no voice means "that engine's default" — which
 * is precisely what was rendered.
 */
function voiceKeyToWrite(chosen) {
  if (!chosen.voiceFromProfile) return chosen.voice;
  return chosen.providerFromProfile ? undefined : null;
}

/**
 * Whether this run's flags flatten a cast to a single voice.
 *
 * Mirrors the `overridden` test in compute/pipeline/narrate.mjs's own resolveVoice, and
 * for the same reason: a voice name belongs to an engine, and a cast of
 * Kokoro roles means nothing once the run is `say`. Typing a flag is the
 * loudest thing you can do, so it wins outright — but narrate reports the
 * collapse, because a conversation silently becoming a monologue is exactly
 * the class of silent mismatch this module exists to prevent.
 */
export function collapsesCast(opts = {}, narration = {}) {
  if (opts.voice) return true;
  // 'auto' is what the CLI passes when nothing was typed — reading it as a
  // choice of engine would collapse every cast on every plain build.
  if (!opts.provider || opts.provider === 'auto') return false;
  // A profile need not state a provider at all. Requiring one here meant
  // `--provider say` silently left a Kokoro cast in place on a machine where
  // the user had just asked for `say`, and narrate then failed about an
  // engine they had not chosen.
  return opts.provider !== (narration.provider ?? null);
}
