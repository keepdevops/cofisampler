// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Apply proposed fixes to beats that failed — and refuse everything else.
 *
 * After a capture, `timeline.failures` says which beats did not work and what
 * the error was. Something — a person, or a model in the repair loop — proposes
 * edits. This module decides which of them are allowed.
 *
 * It is the mirror of compute/script/apply.mjs. A writer may only write words, so
 * a bad generation produces a poor caption and never a broken selector. A
 * repair may only re-anchor, reorder, record a conflict, or drop with a reason,
 * so a bad proposal wastes a lap and cannot break a capture in a new way.
 *
 * ── The rule that makes the loop safe ─────────────────────────────────────
 *
 * **Nothing invents a selector.** A model asked to fix a broken selector will
 * cheerfully produce one that looks exactly right for the application and
 * matches nothing — and the next lap fails identically, so the loop never
 * converges and every lap costs a whole recording. A re-anchor is accepted only
 * when the selector is one a fresh probe actually reported for that beat.
 *
 * ── The rule that keeps the report honest ─────────────────────────────────
 *
 * Dropping is always the cheapest way to reach "0 failed", and anything scored
 * on that number will delete its way to an empty video that reports success. So
 * a drop needs a reason, the report names the SCENE rather than the id, and the
 * floor from fit.mjs applies: below three beats it is not a walkthrough.
 *
 * Pure — no I/O, no model — so every rule here is testable from plain objects.
 */

import { withDependants } from '../plan/fit.mjs';
import { resolveSelectors } from '../explore/selector-rank.mjs';

/**
 * The only keys a repair may set. Everything else is ignored and reported.
 *
 * Notably absent: `action`, `hold`, `caption`, `text`. Swapping `click` for
 * `hover` makes a failing beat pass by no longer doing the thing the video
 * exists to show — that is not a repair, it is a quiet rewrite of the
 * demonstration. Words belong to the writer (script/apply.mjs), and a re-cut
 * belongs to fit.
 */
export const REPAIRABLE = ['selector', 'drop', 'reason', 'excludes', 'moveAfter'];

/**
 * Keys that would loosen what cofisample is allowed to press.
 *
 * Called out by name rather than merely falling through to "not repairable",
 * because this is the one class of edit whose consequence escapes the
 * recording: a beat made to pass by widening a refusal presses something in a
 * real application. The note has to say that plainly.
 */
const PERMISSION_KEYS = ['refuse', 'allow', 'allowClick', 'allow-click', 'refusals'];

/** Never drop below a video: an opening, one thing happening, and an end. */
const MIN_BEATS = 3;

/** How a beat is named to a person: the scene, falling back to the id. */
const scene = (beat) => (beat.caption ? `"${beat.caption}"` : beat.id);

export function applyRepair(beats, repair, candidates = {}) {
  if (!Array.isArray(beats)) throw new Error('applyRepair: beats is not an array');
  const edits = repair?.edits;
  if (!Array.isArray(edits)) {
    // Same reasoning as applyScript: treating prose as "no changes" hides a
    // broken proposal behind a lap that quietly did nothing.
    throw new Error('applyRepair: the repair has no "edits" array — got '
      + `${repair === null || repair === undefined ? String(repair) : typeof repair}`);
  }

  const notes = [];
  const byId = new Map(beats.map((b) => [b.id, b]));
  const patches = new Map();
  const dropping = new Map();

  for (const edit of edits) {
    const id = edit?.id;
    const beat = byId.get(id);
    if (!beat) {
      notes.push(`no beat "${id}" — a repair may only touch beats that exist, so this edit was dropped`);
      continue;
    }

    for (const key of Object.keys(edit)) {
      if (key === 'id' || REPAIRABLE.includes(key)) continue;
      if (PERMISSION_KEYS.includes(key)) {
        notes.push(`${id}: refused "${key}" — a repair may not widen what cofisample is `
          + 'allowed to press. A beat that only passes with a refusal loosened is a '
          + 'beat that should stay failed.');
      } else {
        notes.push(`${id}: ignored "${key}" — a repair may only set ${REPAIRABLE.join(', ')}`);
      }
    }

    const patch = {};

    if (typeof edit.selector === 'string' && edit.selector) {
      const offered = [].concat(candidates[id] || []);
      if (offered.includes(edit.selector)) {
        patch.selector = edit.selector;
      } else if (offered.length === 0) {
        notes.push(`${id}: refused a new selector — the probe reported nothing for this beat, `
          + 'so there is no evidence any selector would reach it');
      } else {
        notes.push(`${id}: refused "${edit.selector}" — the probe never saw it. `
          + `A repair may only re-anchor to something observed: ${offered.join(', ')}`);
      }
    }

    if (Array.isArray(edit.excludes)) {
      const known = edit.excludes.filter((x) => byId.has(x) && x !== id);
      const unknown = edit.excludes.filter((x) => !byId.has(x));
      if (unknown.length > 0) {
        notes.push(`${id}: refused excludes ${unknown.join(', ')} — no such beat`);
      }
      if (known.length > 0) patch.excludes = known;
    }

    if (typeof edit.moveAfter === 'string') {
      if (byId.has(edit.moveAfter) && edit.moveAfter !== id) patch.moveAfter = edit.moveAfter;
      else notes.push(`${id}: refused moveAfter "${edit.moveAfter}" — no such beat`);
    }

    if (edit.drop === true) {
      const reason = typeof edit.reason === 'string' ? edit.reason.trim() : '';
      if (!reason) {
        notes.push(`${id}: refused the drop — a repair must say WHY a beat is being cut. `
          + 'Dropping is the cheapest way to reach zero failures, and an unexplained '
          + 'cut is how a video quietly becomes a shorter one.');
      } else {
        dropping.set(id, reason);
      }
    }

    // A field set to the value it already held is not a change: counting it
    // makes "3 repairs applied" print above a diff showing one.
    const real = Object.fromEntries(
      Object.entries(patch).filter(([k, v]) => (k === 'excludes'
        ? JSON.stringify(beat[k]) !== JSON.stringify(v)
        : beat[k] !== v)));
    if (Object.keys(real).length > 0) patches.set(id, { ...(patches.get(id) || {}), ...real });
  }

  // ── Drops, with their dependants ────────────────────────────────────────
  let current = beats.map((b) => (patches.has(b.id) ? { ...b, ...patches.get(b.id) } : b));
  const dropped = [];
  if (dropping.size > 0) {
    const doomed = withDependants(current, [...dropping.keys()]);
    const without = current.filter((b) => !doomed.has(b.id));
    if (without.length < MIN_BEATS) {
      notes.push(`refused to drop ${doomed.size} beat(s) — it would leave fewer than `
        + `${MIN_BEATS} beats, and below that it is not a walkthrough. Fix them or `
        + 'shorten the tour deliberately.');
    } else {
      for (const b of current) {
        if (!doomed.has(b.id)) continue;
        dropped.push(b.id);
        // Name the SCENE. "dropped 10-check" says nothing about whether the cut
        // still shows the product; the caption is what a person can judge.
        notes.push(dropping.has(b.id)
          ? `dropped ${scene(b)} — ${dropping.get(b.id)}`
          : `dropped ${scene(b)} — it needed ${scene(byId.get(b.needs) || { id: b.needs })}, which went`);
      }
      current = without;
    }
  }

  // ── Reordering ──────────────────────────────────────────────────────────
  const moves = current.filter((b) => b.moveAfter);
  if (moves.length > 0) {
    const moving = new Set(moves.map((b) => b.id));
    const rest = current.filter((b) => !moving.has(b.id));
    for (const b of moves) {
      const at = rest.findIndex((x) => x.id === b.moveAfter);
      const { moveAfter, ...clean } = b;
      if (at === -1) {
        notes.push(`${b.id}: could not move after "${moveAfter}" — it is no longer in the cut`);
        rest.push(clean);
      } else {
        rest.splice(at + 1, 0, clean);
        notes.push(`moved ${scene(clean)} after ${scene(rest[at])}`);
      }
    }
    current = rest;
  }

  return {
    beats: current,
    notes,
    dropped,
    changed: patches.size + dropped.length,
  };
}

/**
 * Every selector a probe could actually name, flattened.
 *
 * capture calls this the instant a beat fails, because what the page offers
 * cannot be recovered afterwards: a probe run later sees a different screen,
 * and the control the beat wanted only exists on the tab that was open when it
 * broke. This list is the entire evidence base a repair may re-anchor to.
 *
 * An element the probe could not name is reported with `selector: null` — it is
 * not evidence of anything, so it is left out rather than passed on as a hole.
 *
 * It resolves the candidate lists itself rather than requiring the caller to.
 * The collector reports `selectors: [...]` with `selector: null`, and the first
 * version of this read `selector` alone — so it returned [] for every failure
 * and no repair could ever re-anchor to anything. Doing it here means there is
 * no order to get wrong; a probe that has already been resolved passes through
 * untouched.
 */
export function offeredSelectors(probe) {
  return [...new Set(offeredControls(probe).map((o) => o.selector))];
}

/** Every kind of control a beat can be anchored to. */
const KINDS = ['buttons', 'tabs', 'inputs', 'checkboxes', 'radios', 'selects', 'ports'];

/**
 * The same evidence, with what each control is CALLED.
 *
 * `offeredSelectors` is the whitelist a repair is checked against; this is what
 * a proposal reads to decide *which* of them the failing beat meant. They are
 * one function so the two can never disagree — a proposal that could see a
 * control the whitelist did not contain would be refused for naming what it was
 * shown, which reads as the repair being broken.
 */
export function offeredControls(probe) {
  resolveSelectors(probe);
  const out = [];
  for (const kind of KINDS) {
    for (const el of (probe?.[kind] || [])) {
      if (typeof el?.selector !== 'string' || !el.selector) continue;
      out.push({ kind, text: el.text ?? null, selector: el.selector });
    }
  }
  return out;
}
