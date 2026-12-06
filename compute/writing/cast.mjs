// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Who speaks each line.
 *
 * A video may hold a conversation: `narration.cast` in profile.mjs names the
 * roles, and a beat says `"voice": "customer"`. Beats name a ROLE, never an
 * engine's voice id — beats.json is the script, and it has to survive being
 * rendered on a machine where Kokoro is not installed, and to survive
 * `--provider say` collapsing the cast to one voice.
 *
 * Pure — no filesystem, like fit.mjs and refusals.mjs. This module decides
 * what a published video sounds like, so it is testable from plain values
 * without ffmpeg, a browser or an API key.
 */

/**
 * The cast, with every member's engine filled in.
 *
 * `fallback` is the unnamed speaker: the profile's own provider/voice, which
 * is what every profile in this repo already has. There is deliberately no
 * reserved `narrator` role — inventing one would give an existing profile a
 * cast of one and change what `castSummary` reports about it.
 */
export function resolveCast(narration = {}) {
  const fallback = {
    provider: narration.provider ?? null,
    voice: narration.voice ?? null,
  };
  const roles = new Map();
  for (const [name, member] of Object.entries(narration.cast || {})) {
    roles.set(name, {
      // A member may omit provider and inherit the profile's. The common case
      // is two voices from one engine, and repeating it invites the two lines
      // to drift apart.
      provider: member?.provider ?? fallback.provider,
      voice: member?.voice ?? null,
    });
  }
  return { fallback, roles, size: roles.size };
}

/**
 * The speaker for one cue.
 *
 * An unknown role is refused rather than narrated by the default. A beat that
 * says "customer" and is read by the narrator is a video that no longer holds
 * a conversation, and nothing would have said so.
 */
export function speakerFor(cue, cast) {
  const role = cue?.voice;
  if (!role) return cast.fallback;
  const found = cast.roles.get(role);
  if (found) return found;
  const known = [...cast.roles.keys()].join(', ');
  throw new Error(
    `narrate: beat "${cue.id}" asks for the voice "${role}", but the profile has `
    + (known
      ? `no such role. Roles it defines: ${known}.`
      : 'no cast at all.')
    + '\n  Add it to narration.cast in profile.mjs:'
    + `\n      cast: { ${role}: { voice: 'af_heart' } }`);
}

/**
 * Who speaks each cue, resolved in one pass before anything is written.
 *
 * One pass and not lazily per clip, so a typo in the last beat's role fails
 * the run having synthesised nothing — the same reason the providers are
 * resolved up front.
 */
export function planSpeakers(cues, cast) {
  return cues.map((cue) => ({ cue, speaker: speakerFor(cue, cast) }));
}

/** Every role mapped to one speaker — what an explicit --voice/--provider means. */
export function collapseCast(cast, speaker) {
  const roles = new Map();
  for (const name of cast.roles.keys()) roles.set(name, speaker);
  return { fallback: speaker, roles, size: roles.size };
}

/** `local/af_heart + say/Daniel` — the log line's cast list, fallback first. */
export function castSummary(cast) {
  const all = [cast.fallback, ...cast.roles.values()];
  const seen = new Set();
  const out = [];
  for (const s of all) {
    const key = `${s.provider ?? 'default'}/${s.voice ?? 'default'}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out.join(' + ');
}

/** Whether a run actually uses more than one speaker — the levelling gate. */
export function isMixed(speakers = []) {
  return new Set(speakers.map((s) => `${s.provider}|${s.voice}`)).size > 1;
}
