// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What can be known about a voice, and what deliberately cannot.
 *
 * Kokoro names its voices `<lang><gender>_<name>` — af_heart, zm_yunjian — so
 * both facts are readable from the id itself, for all 54 of them, using the
 * vendor's own convention rather than a list we maintain.
 *
 * macOS `say` publishes a locale and NO gender, and this module refuses to
 * infer one from the name. That would mean a 184-entry name→gender table
 * spanning dozens of locales, misgendering real people — Soumya, Aman, Amira
 * are not decidable from a Western prior — and it would be ACTED ON: a wrong
 * gender label is worse than an absent one, because the user filters on it and
 * never sees what it hid.
 *
 * Pure, so every rule here is testable from plain strings.
 */

/** What a provider that knows nothing about a voice reports. */
export const UNKNOWN_VOICE = { gender: 'unknown', locale: null };

// First character of a Kokoro id → BCP-47. The vendor's own prefixes.
const KOKORO_LANG = {
  a: 'en-US', b: 'en-GB', e: 'es', f: 'fr-FR', h: 'hi',
  i: 'it', j: 'ja', p: 'pt-BR', z: 'zh',
};

export function kokoroVoiceInfo(id) {
  const m = /^([a-z])([fm])_/.exec(String(id || ''));
  // Unmatched ids are still LISTED, not dropped — see the test.
  if (!m) return { id, ...UNKNOWN_VOICE };
  return {
    id,
    gender: m[2] === 'f' ? 'female' : 'male',
    locale: KOKORO_LANG[m[1]] || null,
  };
}

export function sayVoiceLine(line) {
  // `say -v '?'` prints `Albert              en_US    # Hello!` — the same
  // two-or-more-spaces split say.mjs already used to take the name; the locale
  // is simply the next field of it.
  const parts = String(line || '').split(/\s{2,}/);
  const id = (parts[0] || '').trim();
  if (!id) return null;
  const raw = (parts[1] || '').trim();
  // Hyphen, not underscore: two engines publish locales and disagree on the
  // separator, and normalising here is the difference between a consumer
  // filtering on one form and one that must know which engine produced it.
  const locale = /^[a-z]{2,3}[_-][A-Za-z0-9]+$/.test(raw) ? raw.replace('_', '-') : null;
  return { id, gender: 'unknown', locale };
}
