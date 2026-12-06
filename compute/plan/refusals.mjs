// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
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

// The shape these rules read. Imported, never restated: a rule that reaches for
// a field no collector writes is permanently undefined, and undefined reads as
// "no". compute/explore/collectors.test.mjs pins that every `control.x` here is in the
// schema. descriptor.mjs imports nothing, so there is no cycle.
import { DESCRIPTOR_KEYS, isComplete } from '../explore/descriptor.mjs';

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
 * What cofisample may press on a site it does NOT own.
 *
 * The inverse of everything else in this file, and deliberately so. On your own
 * app the question is "would this break the recording?", and the answer is
 * almost always no — pressing things is the product. On someone else's site the
 * question is "does this reach a person?", and the cost of getting it wrong is
 * not a broken take: it is a real message to a real estate agent, and a row in a
 * stranger's CRM that no re-run removes.
 *
 * So third-party mode refuses by default and permits by proof.
 *
 * ── Generic English only ───────────────────────────────────────────────────
 *
 * Every word here is ordinary UI vocabulary that means the same thing in an
 * analytics dashboard, a docs site and a bug tracker. No industry's nouns, and
 * emphatically no application's: this file shipped for a day with `map`,
 * `photos`, `gallery` and `street view` in it, which is a property-listings
 * site wearing a general rule's clothes. That is the same mistake as a branch
 * in the engine for a named app, and it fails twice over — it grants nothing on the
 * next site, which sells insurance, and it reads as though cofisample only
 * understands real estate.
 *
 * Domain vocabulary is the STRUCTURAL half's job, and it needs no list. A
 * "Photos" tab carries role="tab"; a "Map" view is a link; a "Street View"
 * control is a disclosure. viewOnlyByStructure grants all three without ever
 * knowing what a house is. When you are tempted to add a noun here, that is
 * the signal the structural rule is what actually wants extending. The verbs below
 * are the half that is easy to read; `viewOnlyByStructure` below is the half
 * that actually carries it, because every site has its own word for "Search"
 * and no verb list survives contact with the tenth one.
 *
 * Matched against `bareLabel` like every other rule here, so "🔍 Search" is a
 * search box and not an unknown control.
 */
export const VIEW_ONLY = new RegExp(
  '^(?:search|find|filter|sort|view|show|see|display|browse|preview'
  + '|more|less|all|next|prev|previous|page|first|last'
  + '|expand|collapse|open|close|back|skip|zoom|refresh|reload'
  + '|list|grid|details?|compare)\\b',
  'i',
);

/** Input types that mean a form collects a way to reach a person. */
const CONTACT_INPUT = /^(email|tel|password)$/i;
/** Input types that mean a form asks a question about the site's own data. */
const QUERY_INPUT = /^(text|search|number|range|date)$/i;
/**
 * Pagination, read off `rel` and `aria-label`.
 *
 * Kept beside the other patterns rather than inline, like every rule in this
 * file. It exists because a next-page control on a listings site is very often
 * a bare chevron — no text for VIEW_ONLY to match, and frequently not an `<a>`
 * either — so the two attributes below are the only thing on the element that
 * says what it does.
 */
const PAGING = /\b(next|previous|prev|page \d+|go to page)\b/i;

/**
 * Why this control would send something to a person, or null if it would not.
 *
 * Checked first, because the label is the part the site's copywriter controls
 * and the form around it is not: "Search homes near me" over an email field is
 * a lead capture wearing a search button's clothes. A reason rather than a
 * boolean, for the same purpose `mayOperate` returns one.
 */
function transmitsToAPerson(control) {
  if (!control) return null;
  const href = String(control.href || '');
  if (/^(mailto|tel|sms):/i.test(href)) return 'is a direct line to a person';
  const types = [].concat(control.formInputTypes || []);
  if (control.inForm && types.some((t) => CONTACT_INPUT.test(t))) {
    return 'sits in a form that collects an email, phone number or password';
  }
  // A submit with nothing to query is submitting something else — a signup, a
  // callback request, a saved alert. Refuse it rather than guess which.
  if (control.inForm && String(control.type || '') === 'submit'
      && !types.some((t) => QUERY_INPUT.test(t))) {
    return 'submits a form with nothing in it to search by';
  }
  return null;
}

/**
 * Would operating this control reach a person?
 *
 * Exported so `pickTypeInput` can ask the same question about a FIELD that
 * `mayOperate` asks about a button. Typing is not pressing and the press policy
 * never governed it — so on a listings site the type beat chose the lead form's
 * "Your name" input (a bare `type="text"`, first in the probe's inputs) over
 * the search box, and the video was a stranger's contact form with
 * "City, ZIP or address" typed into it. Nothing submitted it. Nothing was
 * stopping the next beat either.
 */
export function reachesAPerson(control) {
  return transmitsToAPerson(control) !== null;
}

/**
 * Structure that can only change what is displayed.
 *
 * This is what stops the allowlist being a losing game of guessing each site's
 * word for "Search". A link is a destination, a tab is a destination, a
 * disclosure reveals what the page already held; none of them reach anyone,
 * whatever they were called. A control carrying none of these fields falls
 * through to the verb list, so a driver that never collects them loses nothing.
 */
function viewOnlyByStructure(control) {
  if (!control) return false;
  const href = String(control.href || '');
  if (control.tag === 'a' && href && !/^(mailto|tel|sms|javascript):/i.test(href)) return true;
  if (String(control.role || '') === 'tab') return true;
  if (control.ariaExpanded !== undefined && control.ariaExpanded !== null) return true;
  if (control.ariaControls) return true;
  // Pagination, named separately from the link rule above because the control
  // is so often neither a link nor labelled. This runs AFTER transmitsToAPerson
  // in mayOperate, so the override still holds: a "Next" inside a lead form
  // stays refused.
  const rel = String(control.rel || '').toLowerCase();
  if (rel === 'next' || rel === 'prev' || rel === 'previous') return true;
  if (PAGING.test(String(control.ariaLabel || ''))) return true;
  return false;
}

// The scoring half lives in its own file for size — see compute/plan/refusals-score.mjs.
// Re-exported here because refusals.mjs is the address every caller already
// knows, and a split that forced twenty import rewrites would be a worse file
// for a better line count.
export {
  DOES_THE_WORK, AGENT_WORK, workBoost, viewBoost, isWorkSurface, UTILITY, isFormOpener,
} from './refusals-score.mjs';


/**
 * @typedef {string[] | { refuse?: string[], kind?: string } | null | undefined} Policy
 *   `--refuse` labels as a bare array, or the whole policy object. Both shapes
 *   are accepted because callers acquired them at different times;
 *   `normalisePolicy` is the only place that has to know.
 */

/**
 * @typedef {{ ok: boolean, reason: string|null, unknown?: true }} Verdict
 *   `reason` is ALWAYS present — null when the answer is yes.
 *
 *   It was a discriminated union (`{ok:true} | {ok:false, reason}`), which is
 *   tidier and was wrong for every caller: they all read `verdict.reason`
 *   without narrowing first, so the field they read did not exist on half the
 *   union. That is the same defect as a descriptor omitting a key, one layer
 *   up — an absent field is indistinguishable from an empty one, and the
 *   caller cannot tell which it got. Always write the key.
 *
 *   `unknown` marks a descriptor cofisample could not read, as distinct from a
 *   control it read and refused. Callers must not flatten the two: unknown is a
 *   broken collector and stops the tour; a refusal is the policy working.
 */

/**
 * The three safety refusals as one yes/no, for callers that only need the
 * answer and not the sentence explaining it.
 *
 * This exists so `compute/explore/explore-nav.mjs` can stop keeping its own regex. That
 * copy was the fourth, it was checked BEFORE `mayOperate` so it always
 * answered first, and it had already drifted: it was missing `restore
 * defaults`, `revert to defaults`, `upgrade plan`, `place order` and `confirm
 * payment`. A tour following navigation therefore judged those five with a list
 * the rest of cofisample had moved on from — which is the exact failure that
 * made this module the single owner in the first place.
 *
 * Matched against `nameForSafety`, like `mayOperate`, so "🗑 Delete" and
 * "##delete_all" are both caught. The old copy tested the raw string and missed
 * both.
 */
export function isForbidden(label) {
  const bare = nameForSafety(label);
  return ENDS_SESSION.test(bare) || DESTROYS.test(bare) || SPENDS.test(bare);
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
  const enabled = (buttons || []).filter((b) => b && !b.disabled && !b.covered);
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
 * The second parameter of `mayOperate`, in either shape it may arrive in.
 *
 * An array is the historic `--refuse` list and stays supported because every
 * existing call site passes one. Widening the parameter rather than adding a
 * second function is the point: two entry points would be two answers to "will
 * cofisample press this", which is the exact drift this module was created to
 * end.
 *
 * @returns {{ refuse: string[], kind: string }}
 *   `kind` stays a plain string: it arrives from a profile on disk and from a
 *   CLI flag, so narrowing it to a literal union here would only move the cast
 *   to every caller. mayOperate compares it to 'third-party' and treats
 *   anything else as own-app, which is the safe direction.
 */
export function normalisePolicy(/** @type {Policy} */ policy) {
  if (Array.isArray(policy)) return { refuse: policy, kind: 'own-app' };
  if (policy && typeof policy === 'object') {
    return { refuse: [].concat(policy.refuse || []), kind: policy.kind || 'own-app' };
  }
  return { refuse: [], kind: 'own-app' };
}

/**
 * May cofisample operate this control?
 *
 * The single question every path asks. Returns a reason rather than a boolean,
 * because a control that silently did not make it into the video is
 * indistinguishable from one the probe never saw — and that ambiguity has cost
 * real debugging time here.
 *
 * @param {import('../explore/descriptor.mjs').Descriptor|string} labelOrControl
 *   The probe's whole descriptor, or a bare label. An OBJECT must carry the
 *   entire schema: a partial one is answered `unknown` in third-party mode
 *   rather than judged on the fields that happen to be there. Plain ESM, so
 *   nothing checks this at the call — the runtime verdict is the enforcement.
 *
 *   Taking both a string and an object means a caller cannot forget to unwrap
 *   `.text`, which is how a control object once evaluated as an unrecognised
 *   label and sailed past all three refusals.
 * @param {Policy} policy  `--refuse` labels as an array, or `{ refuse, kind }`
 * @returns {Verdict}
 */
export function mayOperate(labelOrControl, policy = []) {
  const { refuse, kind } = normalisePolicy(policy);
  const control = (labelOrControl && typeof labelOrControl === 'object')
    ? labelOrControl : null;
  const label = control ? (control.text ?? '') : labelOrControl;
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
  // Last, so safety outranks the allowlist rather than competing with it. The
  // three checks above are about what breaks a recording and apply everywhere;
  // this one is about whose site it is. Inside the branch, and nowhere else — a
  // gate one line further out would make own-app mode press nothing at all.
  if (kind === 'third-party') {
    // UNKNOWN is a verdict, and it is not "no".
    //
    // Every rule below reads a field, and an absent field used to be
    // indistinguishable from an element that does not have one — so missing
    // read as no, and no SELECTED A BRANCH. A disclosure with no `ariaExpanded`
    // fell to the verb list and was refused; a lead form with no
    // `formInputTypes` fell to the verb list and was PRESSED, because it was
    // called "Search homes near me". The incident was a wrong branch, not a
    // missing one, which is why silence here has to become a stop.
    //
    // Below the safety refusals on purpose: a "Delete" button whose structure
    // never arrived is still destructive, and answering "unknown" to it would
    // trade a correct refusal for a question.
    //
    // Only in third-party mode. Own-app mode presses by default and does not
    // consult structure, so demanding a full descriptor there would fail tours
    // of applications that are working perfectly.
    if (control && !isComplete(control)) {
      const missing = DESCRIPTOR_KEYS.filter((k) => !Object.hasOwn(control, k));
      return {
        ok: false,
        unknown: true,
        reason: `"${label}" arrived without ${missing.join(', ')} — cofisample cannot tell `
          + 'what this control is, and on a site we do not own it will not guess. '
          + 'The collector that produced it is not writing the whole descriptor: see '
          + 'DESCRIPTOR_KEYS in compute/explore/descriptor.mjs.',
      };
    }
    // Order is the whole design. Transmitting structure is asked first so it
    // OVERRIDES view-only wording; only then may structure grant a pass; the
    // verb list is the last resort, for controls the probe described thinly.
    const transmit = transmitsToAPerson(control);
    if (transmit) {
      return { ok: false, reason: `"${label}" ${transmit} — refused: it transmits rather than changes the view` };
    }
    if (viewOnlyByStructure(control)) return { ok: true, reason: null };
    if (!VIEW_ONLY.test(bare)) {
      return {
        ok: false,
        reason: `"${label}" is not a view-only control on a site we do not own `
          + '— third-party mode presses only what changes what you see. '
          + "Set kind: 'own-app' on the profile if this really is your site.",
      };
    }
  }
  return { ok: true, reason: null };
}
