// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Finding the thing cofisample already learned that bears on what it is doing now.
 *
 * `learned.mjs` and `learned-records.mjs` remember; this is how a caller asks.
 * Everything downstream of a tour — which control to press, which selector to
 * trust, what to tell the model about a screen — is a lookup against a few
 * hundred short strings per application, and this is that lookup.
 *
 * ── Why lexical, and not embeddings ───────────────────────────────────────
 *
 * The corpus is button labels, screen names and headings: a few hundred items,
 * two or three words each, and the query is always another label or heading
 * from the same application. Real embeddings would need either an API key —
 * breaking the rule that `npm test` needs none, and that a local-first user's
 * screens are never sent to a vendor by accident (see compute/llm/index.mjs) — or a
 * model download, breaking the one-dependency property. On this corpus shape
 * they would also not win: exact word overlap is most of the signal when both
 * sides are drawn from the same UI's vocabulary.
 *
 * So: term frequency with inverse document frequency, cosine over the unit
 * vectors, plus a character-trigram term for the half-remembered case. Pure, no
 * dependencies, and every ranking assertable from plain strings.
 *
 * ── Normalisation is shared with the refusal list ─────────────────────────
 *
 * `bareLabel` comes from compute/plan/refusals.mjs rather than being reimplemented. If
 * retrieval normalised labels its own way, a control could be refused under one
 * spelling and retrieved under another — the exact drift that made refusals.mjs
 * a single module after three copies of the list disagreed.
 *
 * ── An index is plain data ────────────────────────────────────────────────
 *
 * No closures, no class. It survives JSON.stringify, so it can be cached beside
 * the store it was built from without anything here having to know about disk.
 */

import { bareLabel } from '../../compute/plan/refusals.mjs';

/** Characters per gram for the partial-word half. 3 is the usual compromise. */
const GRAM = 3;

/**
 * How much a partial-word match may contribute, relative to a whole-word one.
 *
 * Blended rather than used only when token overlap is zero. A conditional
 * fallback makes the score discontinuous — a record with one weak token match
 * would rank BELOW one with none at all but good trigram overlap — and a
 * discontinuity in a ranking is the kind of thing that shows up as one
 * inexplicably wrong beat months later. Small enough that an exact word always
 * beats a fragment, which `a whole-word match outranks a partial one` pins.
 */
const GRAM_WEIGHT = 0.3;

/**
 * The words in a string.
 *
 * Splits on punctuation AND on camelCase, so `runPipeline` and `Run Pipeline`
 * are the same two words — generated identifiers and human labels both turn up
 * in this corpus and a caller should not have to know which it holds.
 */
export function tokenise(text) {
  return bareLabel(text)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** The character trigrams of a string, as a set, for the partial-word half. */
function grams(text) {
  const flat = tokenise(text).join(' ');
  const out = new Set();
  for (let i = 0; i + GRAM <= flat.length; i++) out.add(flat.slice(i, i + GRAM));
  return out;
}

/** Everything a record offers to be found by, as one string. */
const textOf = (record) => (
  Array.isArray(record?.text) ? record.text.filter(Boolean).join(' ') : String(record?.text ?? '')
);

/** Count each term. */
function counts(terms) {
  const tf = {};
  for (const t of terms) tf[t] = (tf[t] || 0) + 1;
  return tf;
}

/**
 * Build a searchable index over records.
 *
 * A record is `{ id, kind?, text, ...anything }`; `text` may be a string or a
 * list of them, and everything else is carried through to the caller untouched.
 *
 * @returns plain data: { n, df, docs: [{ record, tf, norm, grams }] }
 */
export function index(records) {
  const list = (Array.isArray(records) ? records : []).filter(Boolean);
  const df = {};
  const docs = list.map((record) => {
    const terms = tokenise(textOf(record));
    const tf = counts(terms);
    for (const term of Object.keys(tf)) df[term] = (df[term] || 0) + 1;
    return { record, tf, grams: [...grams(textOf(record))] };
  });

  // Length normalisation, computed once. Without it a record is favoured for
  // being wordy rather than for being relevant — `a longer record is not
  // favoured just for having more words` is what that would break.
  for (const doc of docs) {
    let sum = 0;
    for (const [term, n] of Object.entries(doc.tf)) {
      const w = n * idf(df[term], list.length);
      sum += w * w;
    }
    doc.norm = Math.sqrt(sum) || 1;
  }

  return { n: list.length, df, docs };
}

/**
 * How much one term is worth knowing.
 *
 * Smoothed, and never negative: a term in every single record carries no signal
 * — "Run" on an app whose every button says Run — but it must not subtract, or
 * matching more of the query could score worse than matching less.
 */
function idf(df, n) {
  return Math.log(1 + (n || 0) / (1 + (df || 0)));
}

const jaccard = (a, b) => {
  if (a.size === 0 || b.length === 0) return 0;
  let shared = 0;
  for (const g of b) if (a.has(g)) shared += 1;
  return shared / (a.size + b.length - shared);
};

/**
 * Below this a hit is noise, not a weak match.
 *
 * Measured, not guessed. On a corpus of real labels: a genuine partial match
 * scores 0.11 ("config" → "Configuration") to 0.19 ("percentage" → "Percent"),
 * while incidental trigram overlap between unrelated labels sits at 0.016–0.027
 * ("squareroot" → "Equals"). 0.05 separates them with room either side.
 *
 * It matters because of where these hits are going: a caller putting retrieved
 * lessons into a model's prompt is asking it to weigh them, and three plausible
 * irrelevant labels are worse than none — the model has no way to tell that they
 * came back at a twentieth of the score of a real match. Overridable per call.
 */
export const MIN_SCORE = 0.05;

/**
 * The records that bear on `text`, best first.
 *
 * @param idx   from index()
 * @param text  a label, heading or question — whatever the caller holds
 * @param opts { k = 5, kind, kinds, min = MIN_SCORE } — kind narrows to one sort
 *   of record; kinds is an allowlist of several; min is the noise floor, 0 to
 *   take everything that scored at all
 * @returns [{ ...record, score }] — never longer than k, never below min
 */
export function query(idx, text, opts = {}) {
  const k = Number.isFinite(opts.k) ? opts.k : 5;
  const min = Number.isFinite(opts.min) ? opts.min : MIN_SCORE;
  const allow = opts.kinds
    ? new Set(opts.kinds)
    : (opts.kind ? new Set([opts.kind]) : null);
  const docs = (idx?.docs || []).filter((d) => !allow || allow.has(d.record?.kind));
  const terms = tokenise(text);
  if (docs.length === 0 || (terms.length === 0 && !String(text ?? '').trim())) return [];

  const qtf = counts(terms);
  const qGrams = grams(text);
  let qNorm = 0;
  for (const [term, n] of Object.entries(qtf)) {
    const w = n * idf(idx.df?.[term], idx.n);
    qNorm += w * w;
  }
  qNorm = Math.sqrt(qNorm) || 1;

  const scored = docs.map((doc, i) => {
    let dot = 0;
    for (const [term, n] of Object.entries(qtf)) {
      const inDoc = doc.tf[term];
      if (!inDoc) continue;
      const w = idf(idx.df?.[term], idx.n);
      dot += (n * w) * (inDoc * w);
    }
    const cosine = dot / (qNorm * doc.norm);
    return { ...doc.record, score: cosine + GRAM_WEIGHT * jaccard(qGrams, doc.grams), i };
  });

  return scored
    .filter((h) => h.score >= min && h.score > 0)
    // `i` breaks ties by the order records were given, so the same corpus and
    // the same query always rank the same way. A tour that retrieves a
    // different lesson each run for no reason is not something anyone can debug.
    .sort((a, b) => (b.score - a.score) || (a.i - b.i))
    .slice(0, k)
    .map(({ i, ...hit }) => hit);
}

/** Phrase-only lookup over an index built from recordsFrom. */
export function queryPhrases(idx, text, opts = {}) {
  return query(idx, text, { ...opts, kinds: ['phrase'] });
}

/** Claim-only lookup. */
export function queryClaims(idx, text, opts = {}) {
  return query(idx, text, { ...opts, kinds: ['claim'] });
}
