/**
 * The short list of things cofisample will not press, in one place.
 *
 * **cofisample's job is to press things.** It films a product demonstrating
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
 * multi-word bonus and DOM order. Without it cofisample pressed whichever button
 * came first in the markup, which on a real agent platform meant filming the
 * configuration screen and never the swarm.
 *
 * Note what this list is: the same vocabulary that used to REFUSE these verbs,
 * inverted. Deploy, Run, Launch and Generate went from the thing cofisample would
 * not touch to the thing it goes looking for, which is the correct reading of
 * what a hero video is.
 *
 * Matched against `bareLabel()` — "🚀 Launch Agent Swarm" is the exact shape
 * this has to catch.
 */
export const DOES_THE_WORK = /^(launch|run|deploy|execute|generate|build|compile|train|simulate|analyse|analyze|evaluate|orchestrate|process|submit|publish|render|send|start|go|play|invoke|trigger|apply|fix|convert|auto-tune)\b/i;

/**
 * The subset of work that is the WHOLE POINT on an agent platform.
 *
 * Two shapes, and the second is why this is not just more entries in
 * DOES_THE_WORK. An anchored single verb catches "Launch Agent Swarm"; it
 * cannot catch "Create Agent" or "Configure Agents", because `create` and
 * `configure` on their own are ordinary form buttons — "Create account",
 * "Configure notifications" — and promoting those would put the settings dialog
 * back in the hero shot. It is the OBJECT that makes them the product.
 *
 * The verbs restated here overlap DOES_THE_WORK deliberately: that list decides
 * whether a control does work at all, this one decides which work is worth the
 * camera, and `workBoost` layers them. Still generic English — no application is
 * named here, and nothing in it is a refusal.
 */
export const AGENT_WORK = new RegExp(
  '^(?:launch|run|deploy|generate|execute|start|orchestrate|train|analyse|analyze|fix|convert)\\b'
  + '|^(?:create|configure|add|spawn|new|build)\\s+(?:\\w+\\s+){0,2}'
  + '(?:agent|agents|swarm|crew|workflow|pipeline|job|task|run)s?\\b',
  'i',
);

/**
 * How far above ordinary controls a label ranks, for `pickButton`.
 *
 * Exported so `plan.mjs` and `scaffold.mjs` cannot score the same button
 * differently — they carry two copies of the same scoring and this is the half
 * that decides the hero shot. Takes a RAW label: `bareLabel` is applied here,
 * because "🚀 Launch Agent Swarm" is the exact shape that has to match.
 */
export function workBoost(label) {
  const bare = bareLabel(label);
  // "Fix / Convert" and "Code | Preview" name a PLACE in a tab strip. The
  // slash is the author saying this is a pair of destinations, not a verb.
  // Boosting those the same way as "Fix" made a mode tab the hero press on a
  // real app, and the Generate button next to it ran third.
  if (/\s[/|]\s/.test(bare)) return 0;
  let boost = 0;
  if (DOES_THE_WORK.test(bare)) boost += 8;
  // On top, so the swarm outranks the generic "Submit" beside it.
  if (AGENT_WORK.test(bare)) boost += 4;
  return boost;
}

/**
 * A screen with several work verbs is where the product is run, not configured.
 * The tour types a prompt and presses more than one button there.
 */
export function isWorkSurface(probe) {
  if ((probe?.ports || []).length >= 2) return true;
  const buttons = probe?.buttons || [];
  if (buttons.some((b) => isStarter(b.text || '')) && (probe?.inputs || []).length) return true;
  return buttons.filter((b) => workBoost(b.text || '') > 0).length >= 2;
}

/**
 * Real controls that are not the point: chrome, navigation furniture, and the
 * theme switcher every app has.
 *
 * Used for *scoring*, not refusing — but the difference is smaller than it
 * sounds. A utility button is penalised more than an ordinary label earns, and
 * `pickButton` drops anything scoring zero or less, so a screen whose ONLY
 * button is "Settings" gets no press. Deliberate — a hero video opening on a
 * settings dialog is not a demonstration — but it is a floor, not a preference.
 *
 * Cancel is not on this list. It dismisses a dialog the tour opened, and a
 * beat that never presses it leaves the overlay up for every later shot.
 * "Cancel subscription" remains refused via DESTROYS.
 */
export const UTILITY = /(theme|dark mode|light mode|close|dismiss|menu|settings|toggle|expand|collapse|help|search|sign in|log ?in)/i;

/** Opens a blank card or dialog that still has to be filled and saved. */
export function isFormOpener(label) {
  const bare = bareLabel(label);
  if (/^(add|create|new|spawn)\b/i.test(bare) && AGENT_WORK.test(bare)) return true;
  // "Edit" / "Edit Agent" / "Edit agent card" — the card is already on the
  // graph; leaving it open was the last cut. Not "Edit settings".
  if (/^edit\b/i.test(bare) && !UTILITY.test(bare)) return true;
  return false;
}

/** Commits that dialog. Not the opener — "+ Add Agent" is not Save. */
export function isCommit(label) {
  return /^(save|done|ok|apply|confirm)\b/i.test(bareLabel(label));
}

/** Dismisses it without committing. */
export function isCancel(label) {
  return /^cancel\b/i.test(bareLabel(label));
}

/**
 * Which footer button to press on an open dialog the tour is only leaving.
 *
 * Cancel first: Save rewrites the roster, and a leave that "succeeds" by
 * committing six Edit cards is a mutated app, not a closed overlay. Save only
 * when Cancel is missing or disabled (Save itself disabled is the original trap).
 */
export function pickDialogLeave(buttons = []) {
  const enabled = (buttons || []).filter((b) => b && !b.disabled);
  const text = (b) => b.text || b.label || '';
  return enabled.find((b) => isCancel(text(b)))
    || enabled.find((b) => isCommit(text(b)))
    || null;
}

/** Starts the product so later beats have something to talk to. */
export function isStarter(label) {
  return /^(launch|run|deploy|start|execute)\b/i.test(bareLabel(label));
}

/** Stops the product. Pressed last so the demo is not torn down mid-shot. */
export function isTeardown(label) {
  return /^(shut\s?down|shutdown|stop)\b/i.test(bareLabel(label));
}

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
 * otherwise stripping the id would quietly hand cofisample the ability to press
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
 * May cofisample operate this control?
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
