// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Turn a picked probe candidate into a new beat.
 *
 * Split out of beats.js the way beats-fields.js is: pure functions, directly
 * testable, with no DOM in them. The picker UI (the dialog, the /api call) is
 * wired in beats.js; this is only "given a candidate, what beat is that".
 */

/** Every probed kind a single click builds a beat for. `ports` (graph
 *  connections) is deliberately absent — a connection needs two picks, not
 *  one, so it goes through buildConnectionBeat instead of this table. */
export const ACTION_FOR_KIND = {
  buttons: 'click',
  tabs: 'click',
  inputs: 'type',
  checkboxes: 'check',
  radios: 'choose',
  selects: 'selectOption',
};

const numericPrefix = (id) => {
  const m = /^(\d+)/.exec(id || '');
  return m ? Number(m[1]) : null;
};

/**
 * A fresh, unique beat id in the same `NN-slug` shape shipped profiles use.
 *
 * @param beats   the current beat list
 * @param afterId the id of the beat this one follows, or null for "at the start"
 * @param label   the picked control's text, to slugify
 */
export function nextBeatId(beats, afterId, label) {
  const slug = String(label || 'beat').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'beat';
  const afterIdx = afterId ? beats.findIndex((b) => b.id === afterId) : -1;
  const prevPrefix = afterIdx >= 0 ? numericPrefix(beats[afterIdx].id) : null;
  const base = prevPrefix != null ? prevPrefix + 1 : (beats.length + 1) * 10;
  const ids = new Set(beats.map((b) => b.id));
  let candidate = `${base}-${slug}`;
  let n = 2;
  while (ids.has(candidate)) {
    candidate = `${base}-${slug}-${n}`;
    n += 1;
  }
  return candidate;
}

/**
 * A weight between this beat's neighbors, so compute/plan/fit.mjs drops it in the same
 * relative order as the screen it belongs to. Omitted (undefined) when a
 * neighbor carries no weight — fit.mjs falls back to duration-based scoring
 * for a beat with no weight, which is a reasonable default on its own.
 */
export function weightBetween(beats, afterId) {
  const idx = afterId ? beats.findIndex((b) => b.id === afterId) : -1;
  const prev = idx >= 0 ? beats[idx].weight : undefined;
  const next = idx + 1 < beats.length ? beats[idx + 1].weight : undefined;
  if (typeof prev === 'number' && typeof next === 'number') return (prev + next) / 2;
  if (typeof prev === 'number') return prev - 0.5;
  return undefined;
}

/**
 * Build the new beat object for a picked candidate.
 *
 * @param beats   the current beat list (read-only — not spliced here)
 * @param afterId the id of the beat it follows, or null to insert at the start
 * @param kind    one of the ACTION_FOR_KIND keys
 * @param item    the picked candidate, as returned by /api/beat-candidates
 */
export function buildInsertedBeat(beats, afterId, kind, item) {
  const action = ACTION_FOR_KIND[kind];
  if (!action) throw new Error(`beat-insert: "${kind}" is not pickable here — no connect support yet`);
  const beat = {
    id: nextBeatId(beats, afterId, item.text),
    action,
    selector: item.selector,
    // Caption starts empty on purpose: a blank caption prompts the panel's
    // char counter rather than shipping a placeholder that reads like real copy.
    caption: '',
    hold: 3,
  };
  if (item.text) beat.label = item.text;
  if (action === 'type') {
    // The same honest placeholder compute/script/apply.mjs's typeText comment
    // calls out: a query the app actually understands is better, but nothing
    // here can invent one, and a beat cannot be left with no text at all.
    beat.text = 'Hello from cofisample';
  }
  if (action === 'selectOption') {
    const opt = item.options?.[0];
    if (!opt) throw new Error('beat-insert: this select reported no options to choose from');
    beat.option = opt;
  }
  const weight = weightBetween(beats, afterId);
  if (weight !== undefined) beat.weight = weight;
  // It was only reachable because the preceding beat put it on screen — same
  // chain fit.mjs already relies on ("a beat is never dropped alone").
  if (afterId) beat.needs = afterId;
  return beat;
}

/**
 * Build a `connect` beat from two picked ports — the graph/DAG counterpart of
 * buildInsertedBeat, kept separate because it takes two candidates, not one,
 * and data/beats-schema.mjs's connect action has its own field shape
 * (from/to selectors, fromLabel/toLabel) rather than a single `selector`.
 *
 * @param beats    the current beat list (read-only — not spliced here)
 * @param afterId  the id of the beat it follows, or null to insert at the start
 * @param fromItem the first picked port
 * @param toItem   the second picked port
 */
export function buildConnectionBeat(beats, afterId, fromItem, toItem) {
  if (!fromItem.selector || !toItem.selector) {
    throw new Error('beat-insert: one of these ports has no reliable selector — cannot connect them');
  }
  const beat = {
    id: nextBeatId(beats, afterId, `${fromItem.text || fromItem.node || 'connect'}`),
    action: 'connect',
    from: fromItem.selector,
    to: toItem.selector,
    caption: '',
    hold: 3,
  };
  if (fromItem.text || fromItem.node) beat.fromLabel = fromItem.text || fromItem.node;
  if (toItem.text || toItem.node) beat.toLabel = toItem.text || toItem.node;
  const weight = weightBetween(beats, afterId);
  if (weight !== undefined) beat.weight = weight;
  if (afterId) beat.needs = afterId;
  return beat;
}
