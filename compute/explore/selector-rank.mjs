// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Which of several unique selectors will still be true tomorrow.
 *
 * `sel()` in probe.mjs and probe-controls.mjs proves a selector resolves to
 * exactly one element, and that proof is load-bearing — without it four graph
 * handles collapse into one port and no connection is ever filmed. But
 * **uniqueness is not durability**, and the difference is a whole class of bug:
 *
 *   profiles/distill, 2026-08-10. `input[name="radio-8"][value="MiniLLM"]`
 *   matched exactly one element and was therefore accepted. Gradio renumbers a
 *   radio group on any re-render, so choosing an earlier option turned radio-8
 *   into radio-14 and the selector matched nothing. 6 of 25 failed beats, and
 *   the stable anchor — `label[data-testid="MiniLLM-radio-label"]` — was one
 *   node up the whole time.
 *
 * So the collectors stop *picking* and start *reporting*: every strategy that
 * passed the uniqueness proof comes back as a candidate, and this module —
 * pure, in Node, testable without a browser — chooses. The page proposes, code
 * disposes, the same division navigate.mjs already uses for the model.
 *
 * This must never grow a branch for a named framework. Gradio, NiceGUI, Quasar
 * and ImGui are all instances of one shape: a name a machine generated. Match
 * the shape.
 */

/**
 * Lower is better. The order is one idea: prefer a name a person chose, then a
 * name a library chose, then a position on the page.
 *
 * `testid` and `ancestor-testid` are at the top because an author wrote them
 * down for exactly this purpose. `port-attr` beats `class` because every handle
 * in a node editor shares its class — that route is unique only while there is
 * one handle, and stops being unique the moment the graph is worth filming.
 * `path` is last because it survives a re-render and not a re-layout.
 */
export const RANK = {
  testid: 0,
  'ancestor-testid': 1,
  'port-attr': 2,
  id: 3,
  aria: 4,
  'name-value': 5,
  class: 6,
  // A class shared by a whole tab strip, narrowed by the element's role or its
  // label. probe.mjs prefers these over a path and says why: a path is captured
  // now and clicked later, and Gradio rebuilds its DOM on every tab switch,
  // invalidating the nth-child indices so the click lands on whatever moved
  // into that slot.
  'class-role': 7,
  'class-text': 8,
  path: 9,
};

/**
 * Does this selector already name one element by itself?
 *
 * `#save` and `[data-testid="go"]` do. `#root > header > button:nth-child(3)`
 * does not — it is a path that happens to start at #root. Treating that path
 * as an id dropped the label filter, so capture clicked whatever currently
 * sat in that child index. Graph and Fix filmed as success and changed nothing.
 *
 * A combinator is the tell. Shared because plan, plan-screen and scaffold
 * each had a copy that only looked at the first character.
 */
export function isSpecific(sel) {
  if (!sel) return false;
  if (/[\s>+~]/.test(sel)) return false;
  return /^#|^\[data-testid|^\[aria-label/.test(sel);
}

/** A strategy this module has not been taught: usable, never preferred. */
const UNKNOWN = 90;

/**
 * A generated token loses to everything, including a structural path.
 *
 * That looks harsh until you compare the failure modes. A stale generated id
 * often still EXISTS and belongs to some other element, so the beat clicks the
 * wrong thing and the video is quietly wrong. A stale path usually matches
 * nothing, and a beat that fails is reported. Between silently wrong and
 * loudly broken, this repo picks loudly broken every time.
 */
const GENERATED = 99;

/**
 * Strategies whose token IS the element's identity rather than a render
 * artifact, and which are therefore never demoted for looking counted-out.
 *
 * A `data-testid` and a graph port's `data-handleid` are both a name somebody
 * wrote down so a machine could find the thing. `out-1` is what the port is
 * called; demoting it would defeat the one strategy that keeps two ports
 * distinguishable, and one port is below the two `pickConnection` needs — the
 * difference between filming a connection and never planning one.
 *
 * An id, an aria-label, a form name and a class get no such benefit of the
 * doubt. Both failures this module exists for came from exactly those.
 */
const TOKEN_IS_IDENTITY = new Set(['testid', 'ancestor-testid', 'port-attr']);

/**
 * Does this token look like something a machine counted out rather than
 * something a person named?
 *
 * Deliberately biased toward saying yes. A false positive costs a preference —
 * some other unique selector is used instead. A false negative costs a beat.
 */
export function looksGenerated(token) {
  const t = String(token ?? '').trim();
  if (!t) return false;                     // path/class carry no token
  if (/^:[a-z]?\d*:$/i.test(t)) return true;  // React useId — `:r1:`
  if (/[-_]\d+$/.test(t)) return true;      // radio-8, component-42, mui-4823
  // NiceGUI `c123`, `el4821`. Held to two letters on purpose: three lets in
  // real words that end in digits, and `sha256` is not a generated id.
  if (/^[a-z]{1,2}\d{2,}$/i.test(t)) return true;
  return false;
}

/**
 * How far a strategy this application has actually broken with falls.
 *
 * Every other number here is a PRIOR — a rule about which shapes usually
 * survive a re-render, written from two incidents. This is EVIDENCE: this app,
 * this strategy, it rotted. So it outranks the prior, and 20 puts a rotted
 * strategy behind every intact one (worst is `path` at 9) while staying ahead of
 * a strategy nothing has been taught (90) and of a generated token (99). A
 * measured failure is worse than a good prior and better than no information.
 *
 * Deliberately NOT exempting TOKEN_IS_IDENTITY. That exemption exists so a
 * port's `out-1` is not demoted for merely LOOKING counted-out — a suspicion.
 * Having watched it break twice is not a suspicion, and a port demoted to its
 * path is still one unique selector per port, so `pickConnection` still has the
 * two it needs.
 */
const ROT_PENALTY = 20;

/** Below this a break is bad luck; see ROT_BEFORE_DEMOTING in learned-records.mjs. */
const ROT_MIN = 2;

/**
 * Pick the most durable of the unique selectors a collector reported.
 *
 * @param candidates [{ how, selector, token }] — each already proven unique in
 *        the page. `how` names the strategy; `token` is the value whose
 *        stability is in question (an id, a testid, a form name), absent for
 *        strategies that have none.
 * @param opts { rotted } — how often each strategy has broken in THIS
 *        application, from rottenStrategies() in data/learned-records.mjs.
 *        Absent means no evidence, which is the ordinary first-run case.
 * @returns the chosen selector, or null when there is nothing to choose from.
 *          Null is a real answer: a beat that cannot be anchored is skipped and
 *          reported, and inventing one here would plant a beat that can only
 *          ever fail at capture.
 */
export function pickSelector(candidates, opts = {}) {
  return bestOf(candidates, opts)?.selector ?? null;
}

/**
 * The winning CANDIDATE, not just its selector.
 *
 * `how` is worth keeping: it is what `observeRot` counts against when this
 * selector later turns out to have rotted, and the strategy is the only part of
 * a dead selector that is still true — the selector itself is gone, and the
 * strategy will produce another one exactly like it.
 */
function bestOf(candidates, opts = {}) {
  const usable = (candidates || []).filter((c) => c && typeof c.selector === 'string' && c.selector);
  if (usable.length === 0) return null;
  const rotted = opts.rotted || {};

  const base = (c) => (looksGenerated(c.token) && !TOKEN_IS_IDENTITY.has(c.how)
    ? GENERATED
    : (RANK[c.how] ?? UNKNOWN));
  const score = (c) => base(c) + ((rotted[c.how] || 0) >= ROT_MIN ? ROT_PENALTY : 0);

  // Stable pick: equal scores keep collector order, so a collector's own
  // preference still breaks ties rather than array order deciding at random.
  let best = usable[0];
  let bestScore = score(best);
  for (const c of usable.slice(1)) {
    const s = score(c);
    if (s < bestScore) { best = c; bestScore = s; }
  }
  return best;
}

/**
 * Spend every candidate list in a probe result, in place, and return it.
 *
 * The collectors run inside `page.evaluate`, where module scope does not exist
 * and a shared helper cannot be imported. So they report and this decides —
 * which is also what puts the rule on the testable side of the browser: this
 * function takes plain objects and returns plain objects, and the rule that
 * actually broke on 2026-08-10 is exercised by `npm test`.
 *
 * Walks the whole structure because a probe nests: controls arrive under their
 * kind, and a frame nests an entire probe inside its parent. A resolver that
 * knew only the top level would silently skip the controls this exists to fix,
 * and "silently skipped" is how the original bug went unnoticed.
 *
 * An object that already carries a `selector` is left alone, so a driver that
 * does its own picking still passes through.
 */
export function resolveSelectors(node, opts = {}) {
  if (Array.isArray(node)) {
    for (const item of node) resolveSelectors(item, opts);
    return node;
  }
  if (!node || typeof node !== 'object') return node;

  if (Array.isArray(node.selectors)) {
    // `selector: null` is a real answer — probe.mjs already contracts to report
    // an element it could not name rather than pretending it is not there.
    if (node.selector == null) {
      const best = bestOf(node.selectors, opts);
      node.selector = best?.selector ?? null;
      // Kept so a later failure can be counted against the STRATEGY that
      // produced this selector rather than against the selector, which by then
      // no longer matches anything.
      if (best?.how) node.selectorHow = best.how;
    }
    delete node.selectors;
  }
  for (const value of Object.values(node)) {
    if (value && typeof value === 'object') resolveSelectors(value, opts);
  }
  return node;
}
