/**
 * What herocap keeps from touring an application.
 *
 * A tour discovers things worth remembering — that pressing one control leaves
 * a state nothing recovers, that another blocks the app in a native modal the
 * bridge cannot see. Today all of it is thrown away, so the operator retypes
 * `--refuse "Debug"` on every run or the walk stops in the same place for ever.
 *
 * ── Learning adds DATA, never a mechanism ─────────────────────────────────
 *
 * `core/refusals.mjs` owns the entire refusal list. Three copies once existed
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
        attempts: prev.attempts + 1,
        outcomes: { ...prev.outcomes, [outcome]: (prev.outcomes[outcome] || 0) + 1 },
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
  if (patterns.some((p) => shapeOf(label) === p.shape)) return 1;
  return 0;
}

/**
 * The shape of a label, with no application-specific knowledge in it.
 *
 * A trailing ellipsis is the desktop convention for "this opens a dialog", and
 * it is a property of the label, not of any app. Anything else has no shape —
 * returning the label itself would make every pattern a single-app fact wearing
 * a pattern's clothes.
 */
function shapeOf(label) {
  return /\.\.\.$|…$/.test(String(label ?? '').trim()) ? 'ellipsis' : null;
}

/**
 * Derive cross-app patterns from per-app stores.
 *
 * Always computed, never authored — deleting _patterns.json costs nothing.
 */
export function derivePatterns(stores = []) {
  const apps = new Map();     // shape → set of apps that saw it trap

  for (const store of stores) {
    for (const [label, rec] of Object.entries(store?.controls || {})) {
      const shape = shapeOf(label);
      if (!shape || !TRAPS.has(rec.streak?.outcome)) continue;
      if (rec.streak.count < REFUSE_AFTER) continue;
      if (!apps.has(shape)) apps.set(shape, new Set());
      apps.get(shape).add(store.app);
    }
  }

  return [...apps.entries()]
    // One application's habits are not a pattern. aigui alone would teach that
    // every "..." blocks, which is true of aigui and not of ImGui.
    .filter(([, seen]) => seen.size >= PATTERN_MIN_APPS)
    .map(([shape, seen]) => ({ shape, apps: [...seen].sort() }));
}
