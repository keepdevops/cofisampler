// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Where the walk goes next, and how it gets back: the queue of targets, which
 * of them count as the same one, and the route to the screen each was found on.
 *
 * Everything here is pure except replayRoute, which drives the page along a
 * route. Split out of explore.mjs.
 */

import { pickOption } from './explore-options.mjs';

/**
 * One navigation target, deduped across home and per-screen rescans.
 *
 * The selector is part of the key. Keyed on kind + text alone, "Edit" on a
 * later screen WAS the "Edit" from home, and was never offered — no skip line,
 * so nothing said a screen had gone unvisited. A control seen again from
 * another screen still dedupes, because its proven-unique selector is the same.
 */
export function targetKey(t) {
  if (t?.kind === 'goto') return `goto:${t.href}`;
  // Not the kind: collectNav's tab pass and its lone-forward pass both report a
  // place-named tab, and the same element twice is one place to look. The first
  // kind offered wins, and the tab pass runs first.
  return `el:${t?.selector ?? ''}:${t?.text}`;
}

/**
 * The breadth pass's work list: what is left is kept sorted, what was taken is
 * kept in order.
 *
 * Two lists, because one did not work. The queue used to be walked by an index
 * and re-sorted WHOLE on every offer, so a target found on a screen sorted in
 * front of the cursor: [A, B] → visit A → offer C → [C, A, B] with the cursor
 * at 1. A was visited twice and C never. Nothing in `npm test` runs that loop,
 * which is why it lasted.
 */
export function targetQueue() {
  /** @type {{ t: any, rank: number }[]} */
  const pending = [];
  /** @type {{ t: any, rank: number }[]} */
  const taken = [];
  return {
    /** @param {{ t: any, rank: number }[]} entries */
    offer(entries) {
      pending.push(...entries);
      pending.sort(preferDirected);
    },
    next() {
      const e = pending.shift();
      if (e) taken.push(e);
      return e;
    },
    tried: () => [...taken],
    get size() { return pending.length; },
  };
}

/**
 * The click that presses a target, as a replayable step — or null for a link,
 * which navigates by itself and needs no step.
 */
export function ownStep(t) {
  if (t?.kind === 'goto') return null;
  return {
    selector: t.selector,
    text: t.text,
    ...(t.kind === 'option' ? { action: 'selectOption', option: t.option || t.text } : {}),
  };
}

/**
 * How to get back to the screen a target opened: a URL to start from, and the
 * clicks from there.
 *
 * A target found away from the front door carries `via` — the route to the
 * screen it was found ON — so its own route is that plus its own click. A link
 * starts from wherever it landed, because loading that URL is the whole route.
 *
 * @param t  the target, possibly carrying `via: { from, steps }`
 * @param where  `{ homeUrl, arrivedUrl }` — the tour's start, and the page after pressing
 */
export function routeTo(t, { homeUrl, arrivedUrl }) {
  const own = ownStep(t);
  if (!own) return { from: arrivedUrl, steps: [] };
  if (t.via) return { from: t.via.from, steps: [...t.via.steps, own] };
  return { from: homeUrl, steps: [own] };
}

/** A route's identity, so "is the page already there?" is a string compare. */
export function routeKey(route) {
  if (!route) return null;
  return JSON.stringify([route.from,
    (route.steps || []).map((s) => [s.selector ?? null, s.text ?? null, s.option ?? null])]);
}

/**
 * Whether the page must be walked back to where this target was found before
 * pressing it.
 *
 * A target collected on some screen is a selector into THAT screen's DOM. The
 * loop used to press it on whatever page was up — after the deeper walk had
 * moved on, or after a sibling target had navigated — and the failure read as
 * "could not open", which blames the control for the walk standing in the
 * wrong place. A link is exempt: it navigates by href from anywhere.
 *
 * @param t     the target
 * @param here  routeKey of the route the page is known to be on, or null
 */
export function needsReplay(t, here) {
  if (!t?.via || t.kind === 'goto') return false;
  return routeKey(t.via) !== here;
}

/**
 * Walk the page along a route: load its start, then replay its clicks.
 * Throws on the first step that cannot be pressed; the caller reports it.
 */
export async function replayRoute(page, route, settleMs) {
  await page.goto(route.from, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForTimeout(settleMs);
  for (const step of route.steps) {
    if (step.action === 'selectOption') {
      await pickOption(page, step);
    } else {
      await page.locator(step.selector).filter({ hasText: step.text }).first()
        .click({ timeout: 8000 });
    }
    await page.waitForTimeout(settleMs);
  }
}

/**
 * Whether the walk has to return to the front door before trying this target.
 *
 * exploreApp collects its targets ONCE, from the home screen, so every selector
 * it holds describes the home DOM. A target tried from somewhere else is being
 * clicked on a page that may not render it at all — and the failure is an 8s
 * actionability timeout reported as "could not open", which reads like the
 * control is broken rather than like the walk is standing in the wrong place.
 *
 * A tab is the exception both ways: it lives ON the screen it switches, the
 * strip is still there after the last one, and going home would undo it.
 *
 * `atHome` is deliberately NOT derived from the URL. The guard here used to be
 * `page.url() !== url`, which is silent on any application that switches
 * screens without navigating — after six tab switches the page was plainly not
 * home and the URL still said it was, so even cards were never sent back.
 */
export function needsHome(target, state = {}) {
  // Re-scanned from the screen the walk is standing on — the selector describes
  // THIS page's DOM, not the front door's.
  if (target?.fromHere) return false;
  if (state.atHome) return false;
  return target?.kind === 'card' || target?.kind === 'forward' || target?.kind === 'option';
}

/**
 * Directed exits first, then rank.
 *
 * After a wizard step, collectNav offers the next corridor button with
 * `fromHere`. Sibling picker cards are still in the queue at a better rank.
 * Sorting by rank alone goes home and clicks another card, which undoes the
 * walk this screen just opened.
 */
export function preferDirected(a, b) {
  const af = a?.t?.fromHere ? 0 : 1;
  const bf = b?.t?.fromHere ? 0 : 1;
  if (af !== bf) return af - bf;
  return (a?.rank ?? 0) - (b?.rank ?? 0);
}

/**
 * One exclusive picker card is enough. Visiting every sibling then
 * `page.goto` home between them is the dead space between chapters; the
 * product is the corridor after the choice, not a catalogue of the grid.
 */
export function skipSiblingPicker(t, screens = []) {
  // Corridor buttons collected from THIS screen (Workspace Prompt after
  // Configure Agents) used to share kind=card with the picker, so this skipped
  // them as "another Orchestrator". fromHere is the walk saying this is the next
  // step, not a sibling in the grid.
  if (t?.fromHere) return false;
  if (t?.kind !== 'card' && t?.kind !== 'option') return false;
  return screens.some((s) => s.kind === 'card' || s.kind === 'option');
}
