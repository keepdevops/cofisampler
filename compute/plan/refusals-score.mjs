// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * How cofisample SCORES a control, once refusals.mjs has said it may be operated.
 *
 * Split out of refusals.mjs when third-party mode arrived, purely for size: that
 * file owns the single answer to "will cofisample press this", and adding an
 * allowlist to it pushed it past 300 lines. The split is along a real seam —
 * REFUSING is a safety question, SCORING is an editorial one — but both halves
 * are re-exported from refusals.mjs, so no caller has to know it happened.
 *
 * Pure, like the file it came from: every rule here is testable from plain
 * strings, with no browser and no page.
 */

// isStarter comes back across the split: isWorkSurface asks whether a screen has
// a start button next to an input, which is a scoring question answered with a
// safety-side helper. Imported rather than copied — a second spelling of
// "what starts the product" is the drift this module was created to end.
import { bareLabel, isStarter, VIEW_ONLY } from './refusals.mjs';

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
  // The input has to be one you would SEARCH with. "Start your search" beside
  // an email field is a lead-capture form wearing a work surface's clothes, and
  // filming it as the moment the product runs is the wrong closing shot.
  // Absent `type` keeps its historic meaning — an ordinary text box — or every
  // tour that predates the field would quietly stop finding its work surface.
  const queryable = (i) => !i.type || /^(text|search|number|range|date)$/i.test(i.type);
  if (buttons.some((b) => isStarter(b.text || '')) && (probe?.inputs || []).some(queryable)) return true;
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

/**
 * How far above ordinary controls a label ranks on a site cofisample does NOT own.
 *
 * The scoring has to invert along with the refusals, and this is the half that
 * is easy to forget. On your own app "Search" is furniture — UTILITY penalises
 * it by more than an ordinary label earns — and "Deploy" is the shot. On
 * someone else's site you cannot deploy anything: search, filter and paging are
 * the ONLY things the tour is permitted to do, so they are the demonstration.
 *
 * Ranking them as chrome is not a cosmetic mistake. `pickButtons` drops
 * anything scoring zero or less, so "Search" at 3 - 6 = -3 was filtered out
 * after mayOperate had just approved it — the tour navigated, pressed nothing,
 * and reported success. A video of a homepage.
 *
 * Deliberately the same magnitude as UTILITY's penalty, so it exactly answers
 * it rather than merely outweighing it.
 */
export function viewBoost(label) {
  return VIEW_ONLY.test(bareLabel(label)) ? 6 : 0;
}
