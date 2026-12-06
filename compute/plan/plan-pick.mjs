// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The pure half of the per-screen press planner: which buttons are worth
 * pressing, in which arc, and how a beat is anchored to a probed element.
 *
 * Split out of plan.mjs. Nothing here holds state across screens — that lives
 * in plan-press.mjs, which calls these once per screen.
 */

import { pickerCardLabels } from './plan-controls.mjs';
import { mayOperate, bareLabel, UTILITY, workBoost, viewBoost, isWorkSurface,
  isFormOpener, isCommit, isStarter, isTeardown } from './refusals.mjs';
import { isSpecific } from '../explore/selector-rank.mjs';
import { isPlaceName } from '../explore/explore-nav.mjs';
import { describeControl, operable } from '../explore/descriptor.mjs';

/** History / Live Statistics after launch — not "Session" or any one-word tab. */
export function isAfterWork(label) {
  if (!isPlaceName(label)) return false;
  const words = bareLabel(label).split(/\s+/).filter(Boolean);
  if (words.length >= 2) return true;
  return /^(history|statistics|stats|logs|reports)\b/i.test(words[0] || '');
}

/**
 * The buttons worth filming on a screen, best first, or [].
 *
 * Same scoring as scaffold.mjs's pickButton, plus the short refusal check in
 * compute/plan/refusals.mjs — which holds back only what would end the session, destroy
 * the subject of the video, or spend money. Deploy, Run, Launch, Generate and
 * Fix are pressed: they are what the product does.
 *
 * Scoring returns a pool; pressBeatsFor then keeps one sequence per chapter.
 *
 * A refused button is FILTERED, not merely penalised. It used to score -100 and
 * survive on the "> 0" test at the end, which happened to work — but a refusal
 * expressed as a preference is one scoring tweak away from being outvoted.
 *
 * @returns `{ buttons, refused }` — refusals are returned so the caller can say
 *   why there is no click beat, rather than leaving the user to guess.
 */
const PRESS_PER_SCREEN = 4;
/** A work surface (launch + session + stats) earns more presses than a toolbar. */
const PRESS_WORK_SURFACE = 8;

export function pressCap(probe) {
  if (isWorkSurface(probe)) return PRESS_WORK_SURFACE;
  if (pickerCardLabels(probe).size) return 1;
  return PRESS_PER_SCREEN;
}

export function pickButtons(buttons = [], refuse = [], inert = new Set(), cap = PRESS_PER_SCREEN, kind = 'own-app') {
  const refused = [];
  const candidates = buttons.filter(operable).filter((b) => {
    // The whole CONTROL, not its label. On a site we do not own, the structural
    // rules in refusals.mjs are what catch a lead-capture form wearing a
    // view-only button — pass a bare string and every one of them is dead code.
    const verdict = mayOperate(b, { refuse, kind });
    // UNKNOWN is not a skip. A control cofisample cannot read is a broken
    // collector, and carrying on would press or skip on a coin toss — which is
    // what the lead-form incident actually was. Fail the tour and name the fix.
    if (verdict.unknown) throw new Error(`plan: ${verdict.reason}`);
    // The DESCRIPTOR, not the label. The run that exposed the polarity flip
    // logged "skipped Search homes near me", which is the bare-label view — the
    // very view that was wrong. describeControl omits empty fields, so an
    // ordinary button still prints as one short pair.
    if (!verdict.ok) refused.push(`${verdict.reason}  ${describeControl(b)}`);
    return verdict.ok;
  });
  const scored = candidates.map((b, i) => {
    const t = (b.text || '').trim();
    let score = -i * 0.1;
    if (t.length >= 3) score += 3;
    if (/\s/.test(t)) score += 2;
    if (!t) score -= 5;
    if (t.length > 0 && t.length <= 2) score -= 4;
    // UTILITY is own-app editorial: it calls search, help and settings chrome.
    // On a site we do not own, the controls it penalises are the only ones we
    // are allowed to press, so applying it there filters the tour down to
    // nothing. See viewBoost in compute/plan/refusals-score.mjs.
    const thirdParty = kind === 'third-party';
    if (!thirdParty && (UTILITY.test(t) || UTILITY.test(b.selector || ''))) score -= 6;
    // The button that runs the product outranks everything else on the screen.
    // Big enough to beat DOM order and the multi-word bonus together: given
    // "Configure Agents" and "🚀 Launch Agent Swarm", the swarm is the shot.
    // Shared with scaffold.mjs's pickButton — one scoring rule, two callers.
    score += thirdParty ? viewBoost(t) : workBoost(t);
    // What the tour already found out. A control it pressed and watched change
    // nothing is a poor shot: the beat can only ever fail verification and film
    // as a broken take. Calculator's "All Clear" and "Change Sign" were both
    // recorded inert during exploration and both were then planned as the
    // press, so the evidence existed and simply never reached here.
    //
    // A PENALTY, never a filter — learned.mjs is explicit that inert is not a
    // trap: "Run" can start a background job and look identical for a second,
    // and refusing those would take the product out of the video of the
    // product. Ranked last still means pressed when it is the best there is.
    if (inert.has(bareLabel(t).toLowerCase())) score -= 4;
    return { b, score };
  });
  scored.sort((x, y) => y.score - x.score);
  const top = scored.filter((s) => s.score > 0).slice(0, cap).map((s) => s.b);
  // Edit / Save must survive a crowded toolbar: the cap used to keep Add Agent
  // and Workspace Prompt and drop the card the video is supposed to finish.
  const keep = new Set(top);
  for (const b of candidates) {
    const t = b.text || '';
    if ((isFormOpener(t) || isCommit(t)) && !keep.has(b)) {
      top.push(b);
      keep.add(b);
    }
  }
  return { buttons: top, refused };
}

/** A beat anchored to a probed element, or null when nothing is usable. */
export function anchored(el, beat, { matchByText = true } = {}) {
  if (!el) return null;
  const frame = el.frame ? { frame: el.frame } : {};
  const selector = el.selector || el.tag;
  if (!selector) return null;
  const out = { ...beat, ...frame, selector };
  if (matchByText && el.text && !isSpecific(selector)) out.text = el.text;
  return out;
}

/**
 * One physical control's identity by position, or null when it was not
 * measured. See the pressedAt set in plan.mjs for why a label is not enough.
 */
// And the same control by POSITION, which a label cannot always catch. One
// physical control can present two identities: macOS Calculator's clear key
// reports itself as "Clear" while there is input and "All Clear" once there
// is none, with a different accessibility id for each. The label rule below
// sees two buttons; the screen has one, and pressing it a second time is a
// guaranteed no-op that fails verification and films as a broken take.
//
// Keyed on the rect, which both probe paths carry (compute/explore/probe.mjs for the
// browser, ax-map.mjs for accessibility). Absent, this rule simply does not
// apply — it never invents an identity that was not measured.
export const placeOf = (c) => (c?.rect && Number.isFinite(c.rect.x)
  ? `${Math.round(c.rect.x)},${Math.round(c.rect.y)},${Math.round(c.rect.w)},${Math.round(c.rect.h)}`
  : null);

// A press that FOLLOWS A LINK is filmed after every other press on this
// screen. All of them are anchored to one probe of one page, so the first
// one that navigates throws that page away and every later selector then
// aims at a document the browser has left. A tour of Bootstrap pressed
// "Read the docs" and the two tab beats behind it failed with "nothing
// matches #home-tab" — a control that exists, on the page just abandoned.
//
// Deferred, never dropped: pressing links is half of what a tour is for,
// and last is the one position where leaving costs nothing already filmed.
// In-page hrefs (`#results`, `javascript:`) go nowhere, so they keep the
// order the ranking gave them.
export const leavesPage = (b) => {
  const href = String(b?.href || '').trim();
  return href !== '' && !href.startsWith('#') && !/^javascript:/i.test(href);
};

/**
 * Sort one screen's pressable buttons into the arcs the press planner films.
 *
 * @param {any[]} buttons  pickButtons' choice for this screen, best first
 * @param {any} probe      the screen's probe
 * @param {{ teardownHere: boolean }} where  whether this is the LAST screen
 *        offering a teardown — shutdown waits until then
 */
export function sortIntoArcs(buttons, probe, { teardownHere }) {
  const allOpeners = buttons.filter((b) => isFormOpener(b.text || ''));
  const edits = allOpeners.filter((b) => /^edit\b/i.test(bareLabel(b.text || '')));
  // One card, then Save or Cancel. Clicking every ✎ Edit on the roster opens
  // a modal the rest of the capture cannot reach through.
  const openers = (edits.length ? edits : allOpeners).slice(0, 1);
  const allStarters = buttons.filter((b) => isStarter(b.text || ''));
  const launches = allStarters.filter((b) => /^launch\b/i.test(bareLabel(b.text || '')));
  const starters = launches.length ? launches : allStarters.slice(0, 1);
  const commits = openers.length
    ? buttons.filter((b) => isCommit(b.text || '') && !isFormOpener(b.text || ''))
    : [];
  const tearing = buttons.filter((b) => isTeardown(b.text || ''));
  const teardowns = teardownHere ? tearing : [];
  const used = new Set([...openers, ...allStarters, ...commits, ...tearing]);
  // A form is one arc (open → type → save). A launched work surface is
  // launch → prompt → named places (Live Statistics), not Run + Session + New.
  const rest = openers.length
    ? []
    : (isWorkSurface(probe) && starters.length
      ? buttons.filter((b) => !used.has(b) && isAfterWork(b.text || ''))
      : buttons.filter((b) => !used.has(b)));
  return { openers, commits, starters, teardowns, rest };
}
