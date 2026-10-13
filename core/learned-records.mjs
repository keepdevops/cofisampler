// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What cofisample keeps about an application besides which controls to press.
 *
 * `learned.mjs` holds the control half and states the discipline this file
 * inherits: **learning adds DATA, never a mechanism**. Nothing here matches a
 * label against anything or decides what a tour does. Each fold records what was
 * seen — the same evidence-not-verdicts shape `observe()` uses — and the
 * verdicts are computed from it, so a store whose wrong lesson you can read is a
 * store whose wrong lesson you can delete.
 *
 * Three record kinds, each answering a question a run currently asks from
 * scratch every time:
 *
 *   screens   what this app's screens are called and what they say. Today
 *             `exploreApp` builds a digest per screen, hands it to the writer in
 *             memory, and drops it — so the second tour of an app knows nothing
 *             the first one learned.
 *
 *   anchors   which selector was chosen for a label, and which STRATEGIES have
 *             rotted here. `selector-rank.mjs` ranks candidates by shape, which
 *             is a good prior and only a prior; this is the evidence that turns
 *             "a generated name usually rots" into "a generated name rotted in
 *             THIS app, twice".
 *
 *   beats     which beats keep failing, and what a repair re-anchored them to.
 *
 *   flows     screen sequences a tour actually followed end to end. Biases the
 *             next walk toward routes that worked before rather than inventing
 *             a new order every time.
 *
 *   samples   what an editor or field on this app actually held. The next tour
 *             types THIS rather than a greeting or a language core invented —
 *             that is why the RAG exists. First tour of a new app has none, so
 *             the planner falls back to an excerpt of the live field.
 *
 * Kept out of `learned.mjs` so both files stay near their size budget and so the
 * control rules — the ones that decide whether cofisample presses something — stay
 * in one short file worth reading end to end.
 */

/**
 * How many times a strategy must rot before it is worth demoting.
 *
 * Same reasoning as `REFUSE_AFTER`: one break can be the app mid-render, and
 * acting on it would push `testid` below `path` on an app that had one bad run.
 */
export const ROT_BEFORE_DEMOTING = 2;

/** Fold a record into a section, returning a new store. Never mutates. */
function fold(store, section, key, next) {
  const name = String(key ?? '').trim();
  if (!name) return store;                    // nothing can be keyed on nothing
  const prev = store?.[section]?.[name] || null;
  return {
    ...store,
    [section]: { ...(store?.[section] || {}), [name]: next(prev) },
  };
}

/** A non-empty list, or what was already known. */
const keep = (fresh, prev) => (Array.isArray(fresh) && fresh.length > 0 ? fresh : (prev || []));

/**
 * A screen this tour reached.
 *
 * Absence of evidence is not evidence of absence: a screen reached a second way
 * can probe thinner, and an empty headings list must not erase what the first
 * visit found. `seen` counts visits across runs, which is the closest thing the
 * store has to "how central is this screen to the app".
 *
 * @param o { name, signature, headings, copy, via, at }
 */
export function observeScreen(store, o = {}) {
  return fold(store, 'screens', o.name, (prev) => ({
    signature: o.signature || prev?.signature || null,
    headings: keep(o.headings, prev?.headings),
    copy: keep(o.copy, prev?.copy),
    // How the screen was reached — a tab, a link, a card. What a later run needs
    // to get back here without re-deriving the whole navigation graph.
    via: o.via || prev?.via || null,
    seen: (prev?.seen || 0) + 1,
    lastSeen: o.at || prev?.lastSeen || null,
  }));
}

/**
 * The selector a label was anchored to, and how it was found.
 *
 * `strategy` is the interesting field, not `selector`. See observeRot.
 *
 * @param o { label, selector, strategy, at }
 */
export function observeAnchor(store, o = {}) {
  return fold(store, 'anchors', o.label, (prev) => ({
    chose: o.selector ? { selector: o.selector, strategy: o.strategy || null } : (prev?.chose || null),
    rotted: prev?.rotted || {},
    lastSeen: o.at || prev?.lastSeen || null,
  }));
}

/**
 * A selector that was true at probe time and false at capture time.
 *
 * Counted against the STRATEGY rather than the selector, because the selector is
 * already gone and the strategy will produce another one exactly like it. Gradio
 * renumbering `input[name="radio-8"]` is not a fact about radio-8; it is a fact
 * about anchoring to a generated name in that application — which is the whole
 * lesson `selector-rank.mjs` was written from and could only encode as a prior.
 *
 * @param o { label, selector, strategy, at }
 */
export function observeRot(store, o = {}) {
  const strategy = String(o.strategy ?? '').trim();
  if (!strategy) return store;               // nothing identifiable to demote
  return fold(store, 'anchors', o.label, (prev) => ({
    chose: prev?.chose || null,
    rotted: { ...(prev?.rotted || {}), [strategy]: (prev?.rotted?.[strategy] || 0) + 1 },
    lastSeen: o.at || prev?.lastSeen || null,
  }));
}

/**
 * A beat that failed, or that a repair re-anchored.
 *
 * `repairedTo` is kept beside the failures deliberately: a beat that failed
 * three times and was then repaired reads differently from one that failed
 * three times and still has no answer, and only the first is progress.
 *
 * @param o { id, error, repairedTo, at }
 */
/** A human-readable key for a screen sequence. Hand-editable on purpose. */
export function flowKey(screens = []) {
  return screens.map((s) => String(s ?? '').trim()).filter(Boolean).join('→');
}

/**
 * A screen sequence this tour followed successfully.
 *
 * Only sequences of two or more screens are kept — a lone home screen is not a
 * flow. `seen` counts how often this exact order was walked, which is what
 * ranking prefers when two routes compete.
 *
 * `declared` marks a route the operator typed as `--path`. It is kept BESIDE
 * the count rather than folded into it: inflating `seen` would buy the same
 * ranking while making the store lie about how often the route was walked, and
 * the whole point of keeping evidence instead of verdicts is that a wrong
 * lesson stays findable by eye. Sticky once set — discovery later walking the
 * same order is corroboration, not grounds to forget a person named it.
 *
 * @param o { screens, at, declared }
 */
export function observeFlow(store, o = {}) {
  const screens = (o.screens || []).map((s) => String(s ?? '').trim()).filter(Boolean);
  if (screens.length < 2) return store;
  return fold(store, 'flows', flowKey(screens), (prev) => ({
    screens,
    seen: (prev?.seen || 0) + 1,
    declared: Boolean(prev?.declared || o.declared),
    lastSeen: o.at || prev?.lastSeen || null,
  }));
}

/**
 * This sequence was walked on a lap that reached the payoff.
 *
 * `observeFlow` records that a route was walked; this records that walking it
 * was WORTH something — the lap came out with a Launch/Run/Deploy-style control
 * demonstrated actually working. Without it every route the agent tries looks
 * equally good in the store, and a lap that wandered through Settings and filmed
 * nothing reinforces its own order exactly as much as the lap that reached the
 * thing the video exists to show.
 *
 * A separate fold from `seen`, and never an increment of it, for the reason
 * learned-cycle.mjs's header gives: `seen` means "times walked", the agent must
 * not be able to teach itself that one walk was two, and a store that overstates
 * its own evidence is worse than one that is merely thin.
 *
 * @param o { screens, at }
 */
export function observeFlowWorth(store, o = {}) {
  const screens = (o.screens || []).map((s) => String(s ?? '').trim()).filter(Boolean);
  if (screens.length < 2) return store;
  const key = flowKey(screens);
  // Only ever annotates a flow that is already there. A worth record for a
  // sequence nobody walked would be a route in the store that no tour produced,
  // which is the one thing ranking must never be able to invent.
  if (!store?.flows?.[key]) return store;
  return fold(store, 'flows', key, (prev) => ({
    ...prev,
    payoffs: (prev?.payoffs || 0) + 1,
    lastSeen: o.at || prev?.lastSeen || null,
  }));
}

export function observeBeat(store, o = {}) {
  return fold(store, 'beats', o.id, (prev) => ({
    failures: (prev?.failures || 0) + (o.error ? 1 : 0),
    lastError: o.error || prev?.lastError || null,
    repairedTo: o.repairedTo || prev?.repairedTo || null,
    lastSeen: o.at || prev?.lastSeen || null,
  }));
}

/**
 * What a field on this application actually held.
 *
 * Learning adds DATA: the bytes, the selector, how often they were seen. The
 * planner retrieves them and types them. Core does not keep a catalogue of
 * languages — a Python editor, a JSON blob and a PlantUML document all take
 * this one path, and a greeting is only the fallback when the store is empty.
 *
 * @param o { kind, selector, text, at }
 */
export function observeSample(store, o = {}) {
  const body = String(o.text ?? '').trim();
  if (!body) return store;
  const kind = String(o.kind || 'type').trim() || 'type';
  const selector = String(o.selector || '').trim();
  const key = `${kind}:${selector || '_'}`;
  return fold(store, 'samples', key, (prev) => ({
    kind,
    selector: selector || prev?.selector || null,
    text: body,
    seen: (prev?.seen || 0) + 1,
    lastSeen: o.at || prev?.lastSeen || null,
  }));
}

/**
 * How often each selector strategy has rotted in this application.
 *
 * Totalled across labels, because that is the question a ranker asks: not "did
 * THIS label's selector break" — that label may never be filmed again — but
 * "does anchoring this way survive in this app". Returned as plain counts so the
 * caller decides what to do with them; nothing here demotes anything.
 */
export function rottenStrategies(store) {
  const out = {};
  for (const rec of Object.values(store?.anchors || {})) {
    for (const [strategy, n] of Object.entries(rec?.rotted || {})) {
      out[strategy] = (out[strategy] || 0) + n;
    }
  }
  return out;
}
