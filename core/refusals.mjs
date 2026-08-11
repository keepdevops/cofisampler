/**
 * The short list of things herocap will not press, in one place.
 *
 * **herocap's job is to press things.** It films a product demonstrating
 * itself, and a demonstration that never deploys, launches, runs, submits or
 * generates anything is a tour of a settings page. So this list is deliberately
 * tiny, and every entry earns its place by breaking the *recording* — not by
 * being consequential. "Deploy" is the hero shot, not a hazard.
 *
 * Three things genuinely break a capture:
 *
 *   log out      the session ends and every later beat plays against a login
 *                screen — the tour was planned for an authenticated app
 *   delete       the thing later beats were anchored to stops existing, so the
 *                back half of the video fails on selectors that were valid
 *                when the plan was made
 *   pay          money leaves an account, which no video is worth and which no
 *                amount of re-running makes recoverable
 *
 * Everything else is fair game by default. `--allow` is no longer how you widen
 * this; it is already wide. `--refuse` narrows it if a particular app has a
 * button you want left alone.
 *
 * These rules used to live in three files with three different lists, which had
 * drifted — the defect this codebase warns about under *Never duplicate a list
 * that already exists*. One module now, imported by every path that can operate
 * a control.
 *
 * Pure — no I/O, no browser — so every rule is testable from plain strings.
 */

/**
 * Ends the session. Every beat after it films a login screen.
 */
export const ENDS_SESSION = /^(log ?out|sign ?out|exit|quit)\b/i;

/**
 * Destroys what later beats were planned against.
 *
 * Anchored, so "Delete workspace" is refused while "Deleted items" — a view,
 * not a verb — is not.
 *
 * "Restore defaults" is here for a reason worth keeping: it destroys nothing
 * named, so it reads harmless, and it undoes every configuration beat filmed
 * before it. A real tour pressed it fourth of five and the closing beat then
 * demonstrated adding an agent to an empty workspace — a video that builds
 * something up and quietly throws it away one shot before the end.
 */
export const DESTROYS = /^(delete|destroy|remove|uninstall|revoke|wipe|purge|reset|deactivate|cancel subscription|close account|restore\s+defaults?|revert\s+to\s+defaults?)\b/i;

/**
 * Moves real money. Not recoverable by re-running the capture.
 */
export const SPENDS = /^(pay|purchase|buy|checkout|subscribe|upgrade plan|place order|confirm payment)\b/i;

/**
 * Chrome that means nothing to a viewer. A quality rule, not a safety one —
 * these are skipped because a beat about a cookie banner is a wasted beat.
 */
export const NOISE = /(cookie|analytics|newsletter|remember me)/i;

/**
 * The button that makes the product DO ITS THING.
 *
 * The whole point of an application is to run it. "Launch Agent Swarm" is the
 * shot the video exists for, and "Configure Agents" is the paperwork before it —
 * so this is scored far above ordinary controls, high enough to beat both the
 * multi-word bonus and DOM order. Without it herocap pressed whichever button
 * came first in the markup, which on a real agent platform meant filming the
 * configuration screen and never the swarm.
 *
 * Note what this list is: the same vocabulary that used to REFUSE these verbs,
 * inverted. Deploy, Run, Launch and Generate went from the thing herocap would
 * not touch to the thing it goes looking for, which is the correct reading of
 * what a hero video is.
 *
 * Matched against `bareLabel()` — "🚀 Launch Agent Swarm" is the exact shape
 * this has to catch.
 */
export const DOES_THE_WORK = /^(launch|run|deploy|execute|generate|build|compile|train|simulate|analyse|analyze|evaluate|process|submit|publish|render|send|start|go|play|invoke|trigger|apply)\b/i;

/**
 * Real controls that are not the point: chrome, navigation furniture, and the
 * theme switcher every app has.
 *
 * Used for *scoring*, not refusing — but the difference is smaller than it
 * sounds. A utility button is penalised more than an ordinary label earns, and
 * `pickButton` drops anything scoring zero or less, so a screen whose ONLY
 * button is "Settings" gets no press. Deliberate — a hero video opening on a
 * settings dialog is not a demonstration — but it is a floor, not a preference.
 */
export const UTILITY = /(theme|dark mode|light mode|close|dismiss|menu|settings|toggle|expand|collapse|help|search|sign in|log ?in)/i;

/**
 * A label with its decoration removed, for matching.
 *
 * Real buttons are called "🚀 Launch Agent Swarm", "+ Add Agent", "✎ Edit" —
 * and an anchored `^delete` never matches a string starting with a wastebasket
 * emoji. That is not cosmetic: it is the difference between recognising a
 * destructive control and pressing it.
 */
export function bareLabel(label) {
  return String(label ?? '')
    // Dear ImGui hides widget identity INSIDE the label: "Reset###reset_btn"
    // draws the word "Reset", and everything from the hashes on belongs to the
    // ID stack. Matching the raw string is a coin flip on whether the author
    // wrote ## or ###, and the control it misses is the consequential one.
    //
    // Not applied when whitespace follows, because ImGui ids never carry a
    // leading space ("##node42") while decoration does ("## Heading") — and
    // the `[\s#]` in the lookahead stops the run "### " from backtracking to
    // its first two hashes and matching anyway.
    .replace(/#{2,}(?![\s#]).*$/s, '')
    // Leading anything that is not a letter or digit: emoji, +, ✎, →, bullets.
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * What NAMES a control, for safety purposes, when nothing is drawn.
 *
 * `##delete_all` is an invisible or icon-only ImGui button: it displays no
 * caption, so `bareLabel` correctly reports nothing. But refusing is a safety
 * question rather than an identity one, and with no visible text the id is the
 * only thing that says what the control does. Falling back to it keeps the
 * refusal list meaning the same thing in a native app as in a browser —
 * otherwise stripping the id would quietly hand herocap the ability to press
 * "delete", which is the exact failure the stripping exists to prevent.
 *
 * Separators become spaces so the anchored patterns can see a word boundary:
 * `/^delete\b/` does not match "delete_all", because `_` is a word character.
 */
function nameForSafety(label) {
  const bare = bareLabel(label);
  if (bare) return bare;
  return String(label ?? '')
    .replace(/^#+/, '')
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Did the user name this label on `--refuse`? */
export function refusedByUser(refuse, label) {
  const raw = String(label ?? '').toLowerCase();
  const bare = bareLabel(label).toLowerCase();
  return [].concat(refuse || []).some((r) => {
    const want = String(r ?? '').trim().toLowerCase();
    return want !== '' && (raw.includes(want) || bare.includes(want));
  });
}

/**
 * May herocap operate this control?
 *
 * The single question every path asks. Returns a reason rather than a boolean,
 * because a control that silently did not make it into the video is
 * indistinguishable from one the probe never saw — and that ambiguity has cost
 * real debugging time here.
 *
 * @param label   the control's visible text
 * @param refuse  extra labels the user asked to leave alone (`--refuse`)
 * @returns { ok: true } | { ok: false, reason: string }
 */
export function mayOperate(label, refuse = []) {
  // The three refusal patterns are matched against what NAMES the control,
  // which is what it displays — except when it displays nothing at all.
  const bare = nameForSafety(label);
  if (refusedByUser(refuse, label)) {
    // Provenance-neutral on purpose. This channel now carries two kinds of
    // entry — labels the operator typed with --refuse, and labels an earlier
    // tour learned the hard way — and mayOperate cannot tell them apart,
    // because not telling them apart is what keeps the refusal list singular.
    // Saying "you asked for it" over a learned one sent someone looking for a
    // flag they never passed.
    return { ok: false, reason: `"${label}" — left alone (--refuse, or learned from an earlier tour)` };
  }
  if (ENDS_SESSION.test(bare)) {
    return { ok: false, reason: `"${label}" would end the session — every later beat would film a login screen` };
  }
  if (DESTROYS.test(bare)) {
    return { ok: false, reason: `"${label}" destroys what later beats were planned against` };
  }
  if (SPENDS.test(bare)) {
    return { ok: false, reason: `"${label}" moves real money — refused` };
  }
  return { ok: true };
}
