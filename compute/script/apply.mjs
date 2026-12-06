// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Merge a written script onto beats — and refuse everything else.
 *
 * A writer proposes words. It does not get to propose selectors, actions, hold
 * times, frames or beat ordering, because those are the parts that decide
 * whether the capture works at all, and a plausible-sounding invention there
 * produces a run that fails halfway through with a click timeout.
 *
 * So this module is a whitelist, not a merge: four fields are copied across and
 * everything else in the writer's output is dropped and reported. That is what
 * makes it safe to point an LLM at a profile someone has already edited.
 *
 * Pure — no I/O — so the validation rules are directly testable.
 */

import { spokenLabel } from '../writing/spoken-label.mjs';

/** What fits on a caption card at a glance. Past this it is a paragraph. */
export const CAPTION_SOFT = 52;

/**
 * Past this a caption cannot be laid out at all, so it is refused rather than
 * burned into the picture mid-word.
 */
export const CAPTION_HARD = 72;

/** A spoken line longer than this cannot fit any realistic beat window. */
export const NARRATION_MAX = 320;

/** The only keys a writer may set. Everything else is ignored on purpose.
 *  Highlight, theme, position, hold and selectors are director fields — a
 *  script that proposed them used to be dropped here; keep it that way. */
export const WRITABLE = ['caption', 'narration', 'chapter', 'typeText'];

const collapse = (s) => String(s).replace(/\s+/g, ' ').trim();

/**
 * Check one written line against one beat.
 *
 * @param opts { fromTake } — a rewrite from the take may not change what was typed
 * @returns { patch, notes } — patch is the fields to apply (possibly empty),
 *          notes explain everything that was refused and why.
 */
export function checkLine(line, beat, opts = {}) {
  const patch = {};
  const notes = [];
  const id = beat.id;

  for (const key of Object.keys(line)) {
    if (key !== 'id' && !WRITABLE.includes(key)) {
      notes.push(`${id}: ignored "${key}" — a script may only set ${WRITABLE.join(', ')}`);
    }
  }

  if (typeof line.caption === 'string') {
    const caption = collapse(line.caption);
    if (caption.length === 0) {
      notes.push(`${id}: empty caption ignored`);
    } else if (caption.length > CAPTION_HARD) {
      notes.push(
        `${id}: caption is ${caption.length} chars and cannot be laid out `
        + `(limit ${CAPTION_HARD}) — kept the existing one`);
    } else {
      if (caption.length > CAPTION_SOFT) {
        notes.push(`${id}: caption is ${caption.length} chars — over ${CAPTION_SOFT} it wraps to a second line`);
      }
      patch.caption = caption;
    }
  }

  // `false` is meaningful: it is how a beat is made deliberately silent, and is
  // the right answer for a title card whose caption is just the product name.
  if (line.narration === false) {
    patch.narration = false;
  } else if (typeof line.narration === 'string') {
    const narration = collapse(line.narration);
    if (narration.length === 0) {
      notes.push(`${id}: empty narration ignored`);
    } else if (narration.length > NARRATION_MAX) {
      notes.push(
        `${id}: narration is ${narration.length} chars (limit ${NARRATION_MAX}) — `
        + 'no beat window is that long, so it was dropped');
    } else {
      patch.narration = narration;
    }
  }

  if (typeof line.chapter === 'string' && collapse(line.chapter)) {
    patch.chapter = collapse(line.chapter).slice(0, 40);
  }

  // What gets typed is the one non-caption field worth writing: "Hello from
  // cofisample" is a placeholder, and a query the app actually understands makes
  // the beat show a real result. Only on a type beat — anywhere else, `text`
  // is a selector disambiguator and overwriting it breaks the match.
  const typeText = typeof line.typeText === 'string' ? collapse(line.typeText) : '';
  if (typeText) {
    if (opts.fromTake) {
      // A rewrite from the take happens AFTER the query was typed on camera. A
      // new one would narrate one search over footage of another.
      notes.push(`${id}: typeText refused — it was typed on camera; re-capture to change it`);
    } else if (beat.action !== 'type') {
      notes.push(`${id}: ignored typeText — this beat's action is "${beat.action}", not "type"`);
    } else {
      patch.text = typeText.slice(0, 120);
    }
  }

  return { patch, notes };
}

/**
 * Apply a script to a beat list.
 *
 * @param beats   the beats as they are now
 * @param script  { lines: [{ id, caption?, narration?, chapter?, typeText? }] }
 * @param opts    { fromTake } — a rewrite from the take may not change what was typed
 * @returns { beats, notes, changed } — beats is a NEW array; the input is not
 *          mutated, so a caller can diff or discard the result.
 * @throws if the script is not shaped like a script at all — a writer that
 *         returned prose instead of lines is a bug worth surfacing, not
 *         something to silently treat as "no changes".
 */
export function applyScript(beats, script, opts = {}) {
  if (!Array.isArray(beats)) throw new Error('applyScript: beats is not an array');
  const lines = script?.lines;
  if (!Array.isArray(lines)) {
    throw new Error('applyScript: the writer returned no "lines" array — got '
      + `${script === null || script === undefined ? String(script) : typeof script}`);
  }

  const byId = new Map(beats.map((b) => [b.id, b]));
  const notes = [];
  const patches = new Map();

  for (const line of lines) {
    const id = line?.id;
    const beat = byId.get(id);
    if (!beat) {
      notes.push(`no beat "${id}" — a script may only rewrite beats that exist, so this line was dropped`);
      continue;
    }
    if (patches.has(id)) {
      notes.push(`${id}: written twice — kept the first line`);
      continue;
    }
    const { patch, notes: lineNotes } = checkLine(line, beat, opts);
    notes.push(...lineNotes);
    // A field written to the value it already held is not a change. Counting it
    // as one makes "6 of 6 beats rewritten" print above a diff showing three,
    // which reads as a bug in the diff rather than in the count.
    const real = Object.fromEntries(
      Object.entries(patch).filter(([k, v]) => beat[k] !== v));
    if (Object.keys(real).length > 0) patches.set(id, real);
  }

  const untouched = beats.filter((b) => !patches.has(b.id)).map((b) => b.id);
  if (untouched.length > 0) {
    notes.push(`${untouched.length} beat(s) left as they were: ${untouched.join(', ')}`);
  }

  return {
    beats: beats.map((b) => (patches.has(b.id) ? { ...b, ...patches.get(b.id) } : b)),
    notes,
    changed: patches.size,
  };
}

/**
 * The beats a writer is shown: what each one DOES, without the machinery.
 *
 * Selectors and hold times are withheld deliberately. A writer shown
 * `button.btn-primary` writes about the button; shown `label: "Publish"` it
 * writes about publishing — and it cannot echo back a selector it never saw.
 */
export function beatPlan(beats = []) {
  return beats.map((b) => {
    const line = { id: b.id, action: b.action };
    if (b.label) line.target = b.label;
    else if (b.text && b.action !== 'type') line.target = b.text;
    if (b.chapter) line.chapter = b.chapter;
    if (b.caption) line.currentCaption = b.caption;
    if (b.action === 'connect') {
      // `from`/`to` are SELECTORS — the very thing this function withholds — and
      // a label can be one too, or a positional "node@x,y". Only a real name is
      // handed over; an unnamed end is left out and the writer words around it.
      const from = spokenLabel(b.fromLabel, b.from);
      const to = spokenLabel(b.toLabel, b.to);
      if (from) line.from = from;
      if (to) line.to = to;
    }
    if (b.option) line.option = b.option;
    return line;
  });
}
