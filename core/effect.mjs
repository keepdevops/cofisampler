// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What an action changed, from two digests of the page.
 *
 * explore.mjs has always probed before and after a press — to decide "new
 * screen, duplicate, or inert" — and thrown the comparison away. That
 * comparison is the one fact a narrator needs and never had: what pressing
 * "Launch" actually did. This keeps it.
 *
 * Pure, and working on digestEvidence() output rather than raw probes, so
 * every rule is testable without a browser — the same shape as fit.mjs.
 *
 * ── Noise ──────────────────────────────────────────────────────────────────
 *
 * A page that changes by itself (a clock, "updated 3s ago", a spinner) would
 * give every beat an effect. The caller reads the page twice before acting;
 * anything that moved between those two reads is noise, compared by SHAPE —
 * digits collapsed — because a clock never shows the same value twice and an
 * exact-match noise list would never match it.
 *
 * ── Counts and states ─────────────────────────────────────────────────────
 *
 * An item that went and an item that came are often ONE item that changed.
 * Digits only ("Agents (2)" → "Agents (3)") is a count. Same words around one
 * changed run of at most two words ("Agent 1 · Idle" → "Agent 1 · Running",
 * "Enable sync" → "Disable sync") is a state: the noun stayed and its modifier
 * moved. Found by position, not by a list of status words — a list would be one
 * product's vocabulary wearing a general rule's clothes.
 */

// `items` is plain visible text (a status line, a result block) read by
// collectItems in capture-effects.mjs: "Run report" turning "Ready." into
// "Report generated for 40 invoices." changes no heading or button, and
// without it the most common kind of result read as no effect at all.
export const EFFECT_KINDS = ['headings', 'buttons', 'tabs', 'nav', 'items'];
const TEXT_FIELDS = ['lede', 'emptyState', 'description'];

/** Digits collapse, so "Agents (2)" and "Agents (3)" are one thing that changed. */
export function shapeKey(s) {
  return String(s ?? '').toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
}

/** Path and hash of a URL, without parsing (so without a throw to catch). */
export function pathOf(url) {
  const s = String(url ?? '');
  const stripped = s.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/#?]+/i, '');
  return stripped === s ? s : (stripped || '/');
}

const list = (d, k) => (Array.isArray(d?.[k]) ? d[k].map(String) : []);
const nums = (s) => (String(s).match(/\d+/g) || []).join(',');
/** "Agents (3)" → "Agents": the label a count belongs to. */
const oneNumber = (s) => (String(s).match(/\d+/g) || []).length === 1;
/** "Agents (2)" → "Agents (3)": one number each side, and a word naming it. */
const isCount = (g, c) => oneNumber(g) && oneNumber(c) && /\p{L}{2,}/u.test(countLabel(c));
const countLabel = (s) => String(s).replace(/[([]?\d+[)\]]?/g, '').replace(/\s+/g, ' ').trim() || String(s);

const words = (s) => String(s).split(/[\s·|:–—/]+/).filter(Boolean);

/**
 * The same thing with one modifier changed, or null. Shared words either side
 * of one differing run; the run is at most two words on each side, and at
 * least one word is shared — otherwise "Graph" → "Run log" would be a "state".
 */
function statePair(a, b) {
  const x = words(a);
  const y = words(b);
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i += 1;
  let j = 0;
  while (j < x.length - i && j < y.length - i && x[x.length - 1 - j] === y[y.length - 1 - j]) j += 1;
  const from = x.slice(i, x.length - j);
  const to = y.slice(i, y.length - j);
  const shared = [...x.slice(0, i), ...x.slice(x.length - j)];
  if (!shared.length || !from.length || !to.length || from.length > 2 || to.length > 2) return null;
  return { label: shared.join(' '), from: from.join(' '), to: to.join(' ') };
}

/** Every shape that moved between two reads of an untouched page. */
function changedShapes(pair) {
  const out = new Set();
  if (!Array.isArray(pair) || pair.length !== 2) return out;
  const [a, b] = pair;
  for (const k of EFFECT_KINDS) {
    const was = list(a, k);
    const now = list(b, k);
    for (const x of was) if (!now.includes(x)) out.add(shapeKey(x));
    for (const x of now) if (!was.includes(x)) out.add(shapeKey(x));
  }
  for (const f of TEXT_FIELDS) {
    if (a?.[f] !== b?.[f]) {
      if (a?.[f]) out.add(shapeKey(a[f]));
      if (b?.[f]) out.add(shapeKey(b[f]));
    }
  }
  return out;
}

/**
 * @param before     digest read just before the action
 * @param after      digest read after the action and its hold
 * @param noisePair  two reads of the page before the action, a settle apart
 * @returns the effect, or null when nothing observable changed
 */
export function diffDigests(before = {}, after = {}, noisePair = null) {
  const quiet = changedShapes(noisePair);
  const appeared = {};
  const disappeared = {};
  const counts = {};
  const states = {};

  for (const k of EFFECT_KINDS) {
    const was = list(before, k);
    const now = list(after, k);
    let gone = was.filter((x) => !now.includes(x));
    let came = now.filter((x) => !was.includes(x));
    // Same label, different number: one thing that counted up, not a removal
    // and an addition. Paired before noise is removed so a clock pairs with
    // itself and then disappears as a whole.
    for (const c of [...came]) {
      const g = gone.find((x) => shapeKey(x) === shapeKey(c));
      if (!g) continue;
      gone = gone.filter((x) => x !== g);
      came = came.filter((x) => x !== c);
      // Same shape, same numbers: only case or spacing moved ("Run" → "RUN").
      // That is neither a count ("→" with nothing either side) nor a change.
      // A READOUT — several numbers, or numbers with no word to name them —
      // is not an effect either: a live take turned memory telemetry into the
      // caption "~. GB projected · budget GB: 28,0,36 → 28,3,36" over the panel
      // the press actually opened. Consumed here so it cannot resurface as an
      // add and a remove; only "one number on a named thing" is a count.
      if (nums(g) !== nums(c) && isCount(g, c) && !quiet.has(shapeKey(c))) {
        counts[countLabel(c)] = `${nums(g)}→${nums(c)}`;
      }
    }
    // Then states: counts first, so a number changing is never read as a word.
    for (const c of [...came]) {
      const g = gone.find((x) => statePair(x, c));
      if (!g) continue;
      const pair = statePair(g, c);
      gone = gone.filter((x) => x !== g);
      came = came.filter((x) => x !== c);
      if (pair && !quiet.has(shapeKey(c)) && !quiet.has(shapeKey(g))) {
        states[pair.label] = `${pair.from}→${pair.to}`;
      }
    }
    gone = gone.filter((x) => !quiet.has(shapeKey(x)));
    came = came.filter((x) => !quiet.has(shapeKey(x)));
    if (came.length) appeared[k] = came;
    if (gone.length) disappeared[k] = gone;
  }

  const text = TEXT_FIELDS
    .filter((f) => after?.[f] && after[f] !== before?.[f] && !quiet.has(shapeKey(after[f])))
    .map((f) => String(after[f]));
  const url = before?.url && after?.url && before.url !== after.url
    ? { from: before.url, to: after.url } : null;

  // Empty parts are dropped, as digestEvidence drops them: a list of nothing
  // reads to a model as "this was checked and is empty", which is a claim.
  const out = {};
  if (Object.keys(appeared).length) out.appeared = appeared;
  if (Object.keys(disappeared).length) out.disappeared = disappeared;
  if (Object.keys(counts).length) out.counts = counts;
  if (Object.keys(states).length) out.states = states;
  if (text.length) out.text = text;
  if (url) out.url = url;
  return Object.keys(out).length ? out : null;
}

const flat = (side) => EFFECT_KINDS.flatMap((k) => side?.[k] || []);

/** An effect as one line of words — for analysis.md and the knowledge index. */
export function effectWords(effect) {
  if (!effect) return 'nothing visible changed';
  const parts = [];
  if (flat(effect.appeared).length) parts.push(`shows ${flat(effect.appeared).join(', ')}`);
  for (const [label, move] of Object.entries(effect.counts || {})) parts.push(`${label} ${move}`);
  for (const [label, move] of Object.entries(effect.states || {})) parts.push(`${label} ${move}`);
  if (effect.text?.length) parts.push(`says ${effect.text.map((t) => `"${t}"`).join(' ')}`);
  if (effect.url) parts.push(`goes to ${pathOf(effect.url.to)}`);
  if (flat(effect.disappeared).length) parts.push(`hides ${flat(effect.disappeared).join(', ')}`);
  return parts.join('; ');
}
