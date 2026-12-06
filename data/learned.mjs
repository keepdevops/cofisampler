// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What cofisample keeps from touring an application.
 *
 * A tour discovers things worth remembering — that pressing one control leaves
 * a state nothing recovers, that another blocks the app in a native modal the
 * bridge cannot see. Today all of it is thrown away, so the operator retypes
 * `--refuse "Debug"` on every run or the walk stops in the same place for ever.
 *
 * ── Learning adds DATA, never a mechanism ─────────────────────────────────
 *
 * `compute/plan/refusals.mjs` owns the entire refusal list. Three copies once existed
 * and drifted, and a `--allow-click` tour pressed "Deploy to production" while
 * the docs promised it would not. So nothing here matches a label against
 * anything: `refusalsFrom()` returns plain strings for the `refuse` array that
 * `mayOperate(label, refuse)` already takes, which is the same channel
 * `--refuse` uses. A learned refusal and a typed one are indistinguishable
 * downstream, on purpose.
 *
 * That means learned refusals inherit `refusedByUser`'s SUBSTRING match, so a
 * learned "Debug" also holds back "Debug Log". Accepted knowingly: it is what
 * `--refuse "Debug"` does today, the store is plain JSON, and an over-broad
 * entry is one line to delete. A second, exact matcher would be a fourth thing
 * to keep in step with the first three.
 *
 * ── Evidence, not verdicts ────────────────────────────────────────────────
 *
 * Records say what was seen, and the verdict is computed. A store you can read
 * is a store whose wrong lesson you can find.
 */

/** Consecutive same-outcome presses before a control is refused. */
export const REFUSE_AFTER = 2;

/**
 * Outcomes that count toward a refusal.
 *
 * `inert` is deliberately absent. A press that changes nothing on screen is not
 * a trap: "Run" can start a background job and look identical for a second, and
 * `expectsChange()` already carries this reasoning for `verify: false`.
 * Refusing inert controls would take the product out of the video of the
 * product. They are ranked last instead.
 */
const TRAPS = new Set(['unrecoverable', 'blocked']);

/** How many apps must show a shape before it is a pattern rather than a habit. */
const PATTERN_MIN_APPS = 2;

/**
 * Fold one observation into a store, returning a new one.
 *
 * Never mutates: the tour merges while it walks, and "what did we know before
 * this run" has to stay answerable for the report.
 *
 * @param store { app, controls }
 * @param o { label, selector, outcome, at }
 */
export function observe(store, o = {}) {
  const label = String(o.label ?? '').trim();
  if (!label) return store;         // an unlabelled control cannot be refused

  const prev = store.controls?.[label] || { attempts: 0, outcomes: {}, streak: null };
  const outcome = o.outcome || 'ok';

  return {
    ...store,
    controls: {
      ...store.controls,
      [label]: {
        // Evidence for the report and for a human reading the file. Matching is
        // by label, because that is what the refuse channel takes and what
        // survives the application being rebuilt with new ImGuiIDs.
        selector: o.selector || prev.selector || null,
        // Defaulted rather than assumed, because this file is hand-editable ON
        // PURPOSE — that is how a wrong lesson gets fixed in one line. A record
        // trimmed by hand to just a streak used to crash the next tour here,
        // which turns "I corrected the store" into "cofisample stopped working".
        attempts: (prev.attempts || 0) + 1,
        outcomes: { ...prev.outcomes, [outcome]: (prev.outcomes?.[outcome] || 0) + 1 },
        // A streak, not a tally. Two failures either side of a success are a
        // control that works — the transient case this whole rule exists for.
        streak: prev.streak?.outcome === outcome
          ? { outcome, count: prev.streak.count + 1 }
          : { outcome, count: 1 },
        lastSeen: o.at || prev.lastSeen || null,
      },
    },
  };
}

/**
 * The labels this app has earned the right to have refused.
 *
 * `patterns` is accepted and deliberately unused for refusal: a shape seen in
 * four other applications still refuses nothing here. See rankOf.
 */
export function refusalsFrom(store, _patterns = []) {
  return Object.entries(store?.controls || {})
    .filter(([, rec]) => TRAPS.has(rec.streak?.outcome) && rec.streak.count >= REFUSE_AFTER)
    .map(([label]) => label);
}

/**
 * How far back to push a control in the explore order. 0 keeps its place.
 *
 * This is where cross-app knowledge is allowed to act, and the only place. A
 * wrong per-app lesson costs one app and is one line to delete; a wrong pattern
 * would degrade every future tour, in the direction this codebase already
 * over-corrects toward. Ranked last still means explored.
 */
export function rankOf(store, label, patterns = []) {
  const rec = store?.controls?.[String(label ?? '')];
  if (rec?.streak?.outcome === 'inert') return 1;
  if (rec && TRAPS.has(rec.streak?.outcome)) return 2;

  // What OTHER applications found out about this shape. Ranked by the same
  // scale as a first-hand lesson, and no further: a pattern is still only ever
  // an opinion about ORDER. refusalsFrom ignores patterns entirely, so nothing
  // learned across apps can hold a control back — only send it to the end of
  // the queue, where "ranked last" still means explored.
  const shape = shapeOf(label);
  if (shape) {
    const match = patterns.filter((p) => p.shape === shape);
    if (match.some((p) => p.outcome === 'trap')) return 2;
    if (match.length > 0) return 1;
  }
  return 0;
}

/**
 * The shape of a label, with no application-specific knowledge in it.
 *
 * Every entry is a DECORATION CONVENTION — something the author appended to say
 * what pressing it will do — and not a word. That distinction is the whole
 * safety property. Words do not survive the crossing: `Clear` is
 * `unrecoverable` in macOS Calculator and `inert` in cofidiagrams, so a
 * dictionary of words would teach cofisample to avoid a harmless button because a
 * same-named one trapped it somewhere else. A trailing `…` means "this opens a
 * dialog" in every application that uses it, because that is what the
 * convention IS.
 *
 * Anchored to the END of the label, so `AI assistant` is a name and `Fix ✦` is
 * a button that calls a model. Matching anywhere would make every label
 * containing a marker into a shape, which is how a word list gets in by
 * accident.
 *
 * Returning null for anything unrecognised is deliberate: returning the label
 * itself would make every single-app fact a pattern wearing a pattern's clothes.
 */
const SHAPES = [
  // Opens a dialog — and a dialog is often modal, which a walk cannot leave.
  [/(\.\.\.|…)\s*$/, 'ellipsis'],
  // Calls a model. Slow, and frequently a no-op when nothing is configured.
  [/[✦✨⚡]\s*$/, 'ai'],
  // Leaves the application. Every later beat would film somewhere else.
  [/[↗↪⧉➚]\s*$/, 'external'],
  // Opens a menu rather than a screen, so "nothing changed" is the wrong read.
  [/[▾▼⌄⏷]\s*$/, 'menu'],
  // A state readout, not an action: "Simple [ON]".
  [/\[(on|off)\]\s*$/i, 'state'],
];

export function shapeOf(label) {
  const t = String(label ?? '').trim();
  if (!t) return null;
  for (const [re, name] of SHAPES) if (re.test(t)) return name;
  return null;
}

/**
 * The stores that are really the SAME application.
 *
 * `PATTERN_MIN_APPS` says one application's habits are not a pattern, and that
 * guard counted store FILES. It was defeated by the ordinary act of touring an
 * app twice: ~/.cofisample/learned held `calculator`, `calculator2` and
 * `calculator3`, all of them one macOS Calculator with identical `ax:` selectors
 * and `Clear` unrecoverable in all three. Enriching the shape table without
 * fixing this would have promoted that to a cross-app pattern immediately.
 *
 * Identity is judged on `label|selector` PAIRS, not on either alone. Labels
 * collide across apps constantly — Clear, Run, Save — and generated path
 * selectors do too, because `#root > div:nth-child(1) > …` is what every React
 * app looks like. Sharing many of both is not a coincidence.
 *
 * Evidence, not a guess: the pairs come from what a probe actually saw.
 */
const SAME_APP_OVERLAP = 0.5;
/** Below this a signature is too small for an overlap to mean anything. */
const SAME_APP_MIN = 3;

function signature(store) {
  return new Set(Object.entries(store?.controls || {})
    .map(([label, rec]) => `${label}|${rec?.selector ?? ''}`));
}

export function distinctApps(stores = []) {
  const groups = [];
  for (const store of stores) {
    const sig = signature(store);
    const found = groups.find((g) => {
      const smaller = Math.min(g.sig.size, sig.size);
      if (smaller < SAME_APP_MIN) return false;
      let shared = 0;
      for (const k of sig) if (g.sig.has(k)) shared += 1;
      return shared / smaller >= SAME_APP_OVERLAP;
    });
    if (found) {
      found.stores.push(store);
      for (const k of sig) found.sig.add(k);
    } else {
      groups.push({ sig, stores: [store] });
    }
  }
  return groups.map((g) => g.stores);
}

/**
 * Derive cross-app patterns from per-app stores.
 *
 * Always computed, never authored — deleting _patterns.json costs nothing.
 *
 * Counted per APPLICATION, not per store file: see distinctApps. And recorded
 * with the OUTCOME, because "does nothing" and "breaks the recording" are not
 * the same lesson and must not carry the same consequence. Only TRAPS used to
 * be considered at all, which left 58 of 71 real observations — every `inert`
 * one — structurally unable to ever become a pattern.
 */
export function derivePatterns(stores = []) {
  const apps = new Map();     // `${shape}|${outcome}` → set of application names

  for (const group of distinctApps(stores)) {
    // One name for the whole application, however many times it was toured.
    const name = group.map((s) => s.app).sort()[0];
    const seenHere = new Set();
    for (const store of group) {
      for (const [label, rec] of Object.entries(store?.controls || {})) {
        const shape = shapeOf(label);
        const outcome = classOf(rec);
        if (!shape || !outcome) continue;
        seenHere.add(`${shape}|${outcome}`);
      }
    }
    for (const key of seenHere) {
      if (!apps.has(key)) apps.set(key, new Set());
      apps.get(key).add(name);
    }
  }

  return [...apps.entries()]
    // One application's habits are not a pattern. aigui alone would teach that
    // every "..." blocks, which is true of aigui and not of ImGui.
    .filter(([, seen]) => seen.size >= PATTERN_MIN_APPS)
    .map(([key, seen]) => {
      const [shape, outcome] = key.split('|');
      return { shape, outcome, apps: [...seen].sort() };
    });
}

/**
 * Which lesson a record carries, or null when it carries none yet.
 *
 * `inert` needs no streak: a control that changed nothing is a complete
 * observation on its own, and the streak rule exists for the transient case —
 * a press that failed once because the app was mid-render. A trap is different,
 * and keeps REFUSE_AFTER.
 */
function classOf(rec) {
  const streak = rec?.streak;
  if (!streak) return null;
  if (TRAPS.has(streak.outcome) && streak.count >= REFUSE_AFTER) return 'trap';
  if (streak.outcome === 'inert') return 'inert';
  return null;
}
