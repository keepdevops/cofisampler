// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What a type beat should type.
 *
 * The RAG is the catalogue. An earlier tour of THIS application saw what the
 * editor held and wrote it into the learned store; this looks that up and types
 * it. Core does not keep a list of languages — a Python editor, a JSON blob and
 * a PlantUML document all take the same path.
 *
 * A greeting is the right demo for a search box the store has never seen, and
 * the wrong demo for a code editor: filling "Hello from cofisample" over a
 * PlantUML document is how a later graph-connect beat failed on a real capture.
 * First tour of a new app has no sample yet, so the fallback is a short excerpt
 * of whatever is already in the field.
 *
 * If the screen also has a Fix/Repair control, wrapper lines (`@startuml`,
 * fenced-code fences) are dropped so the press has something to do.
 */

import { query } from '../../data/knowledge/retrieve.mjs';
import { normalisePolicy, reachesAPerson } from '../plan/refusals.mjs';
import { operable } from '../explore/descriptor.mjs';

export const GREETING = 'Hello from cofisample';

export const CODE_HOST = /(cm-content|monaco|ace_|CodeMirror|contenteditable)/i;

/** A box whose job is to take a query, not a name. */
const PROMPTISH = /prompt|message|query|instruction|chat|composer/i;
/** A filter/search, not the work the video exists to send. */
const SEARCHISH = /search|filter|find\b/i;

/**
 * Which field to type into when a screen has several.
 *
 * A filter next to a prompt textarea used to win because it was first in the
 * DOM, so the work screen never received a prompt.
 *
 * On a site we do not own, a field that collects a way to reach someone is not
 * a candidate at all. The press policy governs BUTTONS, and typing is not
 * pressing — so a listings site's lead-capture form won this on nothing but DOM
 * order (its "Your name" is a bare `type="text"`; the search box is
 * `type="search"`, which the probe collects later) and the tour filmed
 * "City, ZIP or address" typed into a stranger's contact form. Nothing
 * submitted it, which is luck rather than a rule.
 *
 * Returns null rather than falling back when every field on the screen
 * transmits: a cut with no typing beat is a smaller loss than that one.
 *
 * @param {import('../explore/descriptor.mjs').Collected[]} inputs  whole descriptors,
 *   as a collector emits them — the schema plus the handle it found
 * @param {import('../plan/refusals.mjs').Policy} policy
 */
export function pickTypeInput(inputs = [], policy = null) {
  let enabled = (inputs || []).filter((i) => operable(i) && (i.selector || i.tag));
  if (normalisePolicy(policy).kind === 'third-party') {
    enabled = enabled.filter((i) => !reachesAPerson(i));
  }
  if (enabled.length === 0) return null;
  const score = (i) => {
    const blob = [i.placeholder, i.name, i.label, i.selector, i.tag, i.type, i.ariaLabel].join(' ');
    let s = 0;
    if (i.tag === 'textarea') s += 3;
    if (i.type === 'search') s -= 6;
    if (SEARCHISH.test(blob)) s -= 6;
    if (PROMPTISH.test(blob)) s += 4;
    return s;
  };
  return [...enabled].sort((a, b) => score(b) - score(a))[0];
}

/** `@startuml` / `@enduml` / ```python fences — wrapping, not content. */
const WRAP = /^\s*(@start\w+|@end\w+|```[\w.-]*)\s*$/i;

/**
 * Does this field hold source, rather than a name or a search query?
 *
 * Looks at what is already in it and at the handle. A one-line value in an
 * `<input>` is a form field even if it contains an arrow; a contenteditable
 * with existing text is an editor even if the selector is a positional path.
 */
export function looksLikeCode(input = {}) {
  const had = String(input.text || input.value || '').trim();
  if (!had) return false;
  const handle = `${input.selector || ''} ${input.tag || ''}`;
  if (CODE_HOST.test(handle)) return true;
  if (input.tag === 'textarea' && had.includes('\n')) return true;
  if (had.includes('\n') && had.length > 20) return true;
  return false;
}

function excerpt(had, { repair = false } = {}) {
  const lines = String(had).split('\n').map((l) => l.trimEnd()).filter((l) => l.trim());
  let src = repair ? lines.filter((l) => !WRAP.test(l)) : lines;
  // The field was only wrappers. Dropping them left nothing, which would
  // re-type a valid wrapper and make Fix look inert again. Strip the @ / fence
  // so the press has a keyword to repair — `startuml` from `@startuml`, `python`
  // from ```python — without inventing a language the field never held.
  if (repair && src.length === 0) {
    src = lines
      .map((l) => l.replace(/^[@`]+/, '').trim())
      .filter((l) => l && !WRAP.test(l));
  }
  const take = (src.length ? src : lines).slice(0, 4);
  return take.join('\n');
}

/**
 * @param input  a probed text field
 * @param {object} opts
 * @param opts.repair     the screen has a Fix/Repair control
 * @param opts.knowledge  indexed learned store; absent on a first tour
 */
export function sampleInput(input = {},
  /** @type {{ repair?: boolean, knowledge?: object|null }} */ { repair = false, knowledge = null } = {}) {
  let live = String(input.text || input.value || '');
  const hint = String(input.placeholder || '').trim();
  if (hint && live.trim() === hint) live = '';
  const blob = [input.placeholder, input.name, input.label, input.selector, input.tag, input.type, input.ariaLabel].join(' ');
  const filter = SEARCHISH.test(blob) || input.type === 'search';
  // A live code document is what later screens (graph connect) were probed
  // against. A prompt in the store ("Generate a sequence diagram") must not
  // replace it — that is how 27 chars overwrote 149 of PlantUML. Knowledge
  // still fills an empty editor, except a search/filter: a remembered sample
  // for a shared input class must not fill the filter.
  const source = (looksLikeCode(input) && live.trim())
    ? live
    : ((filter ? null : fromKnowledge(knowledge, input)) || (looksLikeCode(input) ? live : ''));
  if (!source.trim()) return GREETING;
  return excerpt(source, { repair }) || GREETING;
}

function fromKnowledge(knowledge, input) {
  if (!knowledge?.docs) return null;
  const q = [input.selector, input.tag, 'type', 'editor'].filter(Boolean).join(' ');
  const hits = query(knowledge, q, { kind: 'sample', k: 1 });
  return hits[0]?.body || null;
}

/** A Fix/Repair button on this screen is why the sample may be broken. */
export function willRepair(buttons = []) {
  return (buttons || []).some((b) => {
    const bare = String(b.text || '').replace(/^[^\p{L}\p{N}]+/u, '').trim();
    if (/\s[/|]\s/.test(bare)) return false;
    return /^(fix|repair)\b/i.test(bare);
  });
}
