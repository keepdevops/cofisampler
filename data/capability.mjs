// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What an application can DO, as records — not where it can go.
 *
 * explore.mjs finds screens; a screen is a place. A capability is a verb on an
 * object somewhere, with what it was seen to do: "on Graph, Launch Agent Swarm
 * shows Run log". Two producers, one shape: explore's navigation (free — it
 * already compares before and after) and the take's effects (the payoff presses
 * explore deliberately never makes).
 *
 * ── Nouns and modifiers, by position ────────────────────────────────────────
 *
 * UI labels read "Verb [modifiers] Noun": "Launch Agent Swarm", "Add Advanced
 * Agent". So the first word of a PRESS label is the verb, the last word left is
 * the head noun, and the words between are modifiers. Navigation labels carry
 * no verb ("Reflective Loop"), so navigation is always "open" and every word is
 * the thing. Pure numbers are dropped: "Agent 3" and "Agent 4" are both agents.
 *
 * Position cannot tell an adjective ("Advanced") from a noun used as one
 * ("Agent" in "Agent Swarm"); both play the same role in a label, which is why
 * the field is `modifiers`. No word list and no tagger: an industry's nouns in a
 * general rule is a branch for a named app wearing a disguise (see
 * compute/plan/refusals.mjs), and taggers are unreliable on title-case fragments.
 *
 * Capabilities merge on where + verb + NOUN, so "Launch Swarm" and "Launch Agent
 * Swarm" are one thing the app does, with `variants` recording the modifiers
 * seen; "Export CSV" and "Export PDF" stay two.
 */
import { bareLabel } from '../compute/plan/refusals.mjs';
import { loadLearned, saveLearned } from './learned-store.mjs';
import { chapterScreens } from '../ui/cli/script-command.mjs';

/**
 * @param {string} label
 * @param {{ press?: boolean }} [opts]
 */
export function parseLabel(label, { press = false } = {}) {
  // Letters and digits only, per word: "Inbox (12)" and "Inbox (13)" are one
  // inbox, and "Swarm!" is "swarm" — a badge or a bang in the merge key splits
  // one thing the app does into one record per count it was seen with.
  const all = bareLabel(label).split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean);
  const verb = press ? (all[0] || '').toLowerCase() || null : 'open';
  const rest = press ? all.slice(1) : all;
  const object = rest.join(' ');
  const wordsOnly = rest.filter((w) => !/^\d+$/.test(w)).map((w) => w.toLowerCase());
  return {
    verb,
    noun: wordsOnly.length ? wordsOnly[wordsOnly.length - 1] : null,
    modifiers: wordsOnly.slice(0, -1),
    object,
  };
}

const keyOf = (where, verb, thing) =>
  [where, verb, thing].map((x) => String(x ?? '').toLowerCase().trim()).join('|');
const day = (run) => String(run || '').slice(0, 10) || null;

function record(parsed, { where, needs, effect, source, evidence, run }) {
  return {
    id: keyOf(where, parsed.verb, parsed.noun ?? parsed.object),
    verb: parsed.verb, noun: parsed.noun, modifiers: parsed.modifiers,
    variants: parsed.modifiers.length ? [parsed.modifiers.join(' ')] : [],
    object: parsed.object, where, needs, effect: effect ?? null, source,
    evidence, seen: 1, lastSeen: day(run),
  };
}

export function fromNavigation(screen, run) {
  const parsed = parseLabel(screen.text || screen.name);
  const where = screen.from ?? null;
  return record(parsed, {
    where, needs: null, effect: screen.effect, source: 'explore',
    evidence: { screen: screen.name, run }, run,
  });
}

/**
 * The actions whose label names a thing the app does. Deliberately not `type`:
 * its text is what cofisample typed — a search, or a password — and a
 * capability is persisted in the learned store, so parsing it would write
 * credentials to disk as "hunter2 secret, seen once". Nor awaitResult or
 * waits: they watch, and their label is a description, not a control.
 */
const PRESSES = new Set(['click', 'check', 'choose', 'selectOption', 'connect']);

export function fromEffect(beat, effect, run) {
  if (!PRESSES.has(beat?.action)) return null;
  const parsed = parseLabel(beat.label || beat.text || '', { press: true });
  if (!parsed.verb) return null;
  const where = beat.chapter ?? null;
  return record(parsed, {
    where, needs: beat.needs ?? null, effect, source: 'take',
    evidence: { beatId: beat.id, screen: where, run }, run,
  });
}

export function capabilitiesFromTake(beats, fx) {
  return chapterScreens(beats)
    .filter((b) => PRESSES.has(b.action) && fx?.beats?.[b.id] && !fx.beats[b.id].error)
    .map((b) => fromEffect(b, fx.beats[b.id].effect, fx.run))
    .filter(Boolean);
}

export function mergeCapabilities(section = {}, records = []) {
  const out = { ...section };
  for (const r of records) {
    const prev = out[r.id];
    out[r.id] = prev
      ? { ...prev, seen: (prev.seen || 0) + 1, lastSeen: r.lastSeen, evidence: r.evidence,
        effect: r.effect ?? prev.effect ?? null,
        // Every modifier this thing has been seen with — "agent" for "Launch
        // Agent Swarm" when the record began as plain "Launch Swarm".
        variants: [...new Set([...(prev.variants || []), ...(r.variants || [])])] }
      : r;
  }
  return out;
}

/** Load, merge, save. Throws on a corrupt store, as every learned write does. */
export function rememberCapabilities(app, records, opts = {}) {
  // loadLearned's inferred type predates this section; the runtime shape has it.
  /** @type {any} */
  const store = loadLearned(app, opts);
  store.capabilities = mergeCapabilities(store.capabilities, records);
  saveLearned(store, opts);
  return store.capabilities;
}
