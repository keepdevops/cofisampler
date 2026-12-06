// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * A learned store, as records the retriever can index.
 *
 * `learned-store.mjs` holds four sections keyed for direct lookup — "what do we
 * know about the control called X". This is the other question: "what do we
 * know that BEARS on this screen", where the caller has a heading or a label and
 * no idea what it will match. One shape answers lookups, the other answers
 * search; projecting between them is cheaper than keeping the store in a shape
 * that does neither well.
 *
 * Pure, and separate from retrieve.mjs on purpose: the retriever knows nothing
 * about cofisample's store, and this knows nothing about scoring.
 */

import { effectWords } from '../../compute/pipeline/effect.mjs';

/** Everything a screen says about itself, for matching against. */
const screenText = (name, rec) => [name, ...(rec?.headings || []), ...(rec?.copy || [])];

/**
 * @param store from loadLearned — any section may be missing
 * @returns [{ id, kind, app, text, ...evidence }] — `id` is unique across
 *   sections, because one name is routinely a control AND a screen AND an
 *   anchor, and colliding ids would return one of the three and hide the rest.
 */
export function recordsFrom(store) {
  const app = store?.app ?? null;
  const out = [];

  for (const [label, rec] of Object.entries(store?.controls || {})) {
    out.push({
      id: `control:${label}`,
      kind: 'control',
      app,
      text: label,
      outcome: rec?.streak?.outcome ?? null,
      streak: rec?.streak?.count ?? 0,
      attempts: rec?.attempts ?? 0,
      selector: rec?.selector ?? null,
    });
  }

  for (const [name, rec] of Object.entries(store?.screens || {})) {
    out.push({
      id: `screen:${name}`, kind: 'screen', app, name,
      text: screenText(name, rec),
      via: rec?.via ?? null,
      seen: rec?.seen ?? 0,
    });
  }

  for (const [label, rec] of Object.entries(store?.anchors || {})) {
    out.push({
      id: `anchor:${label}`, kind: 'anchor', app, text: label,
      chose: rec?.chose ?? null,
      rotted: rec?.rotted ?? {},
    });
  }

  for (const [id, rec] of Object.entries(store?.beats || {})) {
    out.push({
      id: `beat:${id}`, kind: 'beat', app, beat: id,
      // The error is included: a beat is searched for by what went wrong with
      // it at least as often as by its id.
      text: [id, rec?.lastError].filter(Boolean),
      failures: rec?.failures ?? 0,
      repairedTo: rec?.repairedTo ?? null,
    });
  }

  for (const [key, rec] of Object.entries(store?.flows || {})) {
    const screens = rec?.screens || key.split('→');
    out.push({
      id: `flow:${key}`, kind: 'flow', app,
      text: screens,
      screens,
      seen: rec?.seen ?? 0,
      // Whether a person named this route. Carried through so ranking can
      // prefer it without reaching back into the store.
      declared: rec?.declared ?? false,
      // How often walking it ended in a payoff worth filming.
      payoffs: rec?.payoffs ?? 0,
    });
  }

  for (const [key, rec] of Object.entries(store?.samples || {})) {
    out.push({
      id: `sample:${key}`,
      kind: 'sample',
      app,
      // Findable by "type" / "editor" / the selector, and by the bytes
      // themselves — a later query for what THIS app accepts as input should
      // hit this record without the caller knowing the selector.
      text: ['type', 'editor', rec?.selector, rec?.text].filter(Boolean),
      body: rec?.text ?? null,
      selector: rec?.selector ?? null,
      sampleKind: rec?.kind ?? 'type',
      seen: rec?.seen ?? 0,
    });
  }

  for (const [key, rec] of Object.entries(store?.phrases || {})) {
    if (!rec?.text) continue;
    out.push({
      id: `phrase:${key}`,
      kind: 'phrase',
      app,
      text: rec.text,
      phraseKind: rec.kind ?? 'narration',
      uses: rec.uses ?? 0,
      screen: rec.screen ?? null,
    });
  }

  for (const [key, rec] of Object.entries(store?.claims || {})) {
    if (!rec?.text) continue;
    out.push({
      id: `claim:${key}`,
      kind: 'claim',
      app,
      text: rec.text,
      source: rec.source ?? null,
      uses: rec.uses ?? 0,
      screen: rec.screen ?? null,
    });
  }

  for (const [key, rec] of Object.entries(store?.capabilities || {})) {
    out.push({
      id: `capability:${key}`,
      kind: 'capability',
      app,
      // Findable by the verb, the thing, the screen, and what it did.
      text: [rec?.verb, rec?.noun, ...(rec?.variants || []), rec?.object, rec?.where,
        rec?.effect ? effectWords(rec.effect) : null].filter(Boolean),
      verb: rec?.verb ?? null,
      noun: rec?.noun ?? null,
      variants: rec?.variants ?? [],
      object: rec?.object ?? null,
      where: rec?.where ?? null,
      effect: rec?.effect ?? null,
      seen: rec?.seen ?? 0,
    });
  }
  return out;
}
