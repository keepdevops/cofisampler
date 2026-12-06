// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The presses on one screen, emitted as arcs: open → type → save, launch →
 * prompt → survey, then the ordinary presses, then links last.
 *
 * Split out of plan.mjs, where this was one closure inside planTour. It still
 * is a closure, deliberately: the presses on every screen share what has been
 * filmed so far (labels, positions, the one typing beat), so `pressPlanner`
 * holds that state for one tour and `beatsFor` is called once per screen.
 */

import { awaitBeat, AGENT_RESULT_TIMEOUT, pickerCardLabels } from './plan-controls.mjs';
import { reloadReaches } from './plan-arrival.mjs';
import { openerFor } from './plan-disclosure.mjs';
import { bareLabel, AGENT_WORK, isWorkSurface, isFormOpener, pickDialogLeave } from './refusals.mjs';
import { pickTypeInput, sampleInput, willRepair, looksLikeCode } from '../writing/type-sample.mjs';
import { pickButtons, pressCap, anchored, placeOf, leavesPage, sortIntoArcs } from './plan-pick.mjs';

/**
 * @param {object} ctx
 * @param {any} ctx.opts            planTour's options (press, refuse, kind, knowledge)
 * @param {any} ctx.state           planTour's shared state; `typedOn` is read and set here
 * @param {string[]} ctx.notes      the tour's notes, appended to
 * @param {string} ctx.homeUrl
 * @param {Set<string>} ctx.pressLabels   labels already pressed, lowercased; added to
 * @param {Set<string>} ctx.pressedAt     positions already pressed; added to
 * @param {Set<string>} ctx.inertLabels   controls this walk saw do nothing
 * @param {number|undefined} ctx.teardownAt  the last screen offering a teardown
 * @returns {{ beatsFor: (screen: any, i: number, made?: any[]) => any[], pressed: () => number }}
 */
export function pressPlanner(ctx) {
  const { opts, state, notes, homeUrl, pressLabels, pressedAt, inertLabels, teardownAt } = ctx;
  let pressed = 0;

  const beatsFor = (screen, i, made = []) => {
    if (opts.press === false) return [];
    const alreadyPlaced = [];
    const probe = screen.probe;
    const skipCards = isWorkSurface(probe) ? new Set() : pickerCardLabels(probe);
    const fresh = (probe?.buttons || [])
      .filter((b) => !pressLabels.has(bareLabel(b.text || '').toLowerCase()))
      .filter((b) => !skipCards.has(bareLabel(b.text || '').toLowerCase()))
      .filter((b) => {
        const place = placeOf(b);
        if (!place || !pressedAt.has(place)) return true;
        alreadyPlaced.push(b.text || place);
        return false;
      });
    const { buttons, refused } = pickButtons(fresh, opts.refuse, inertLabels, pressCap(probe), opts.kind);
    for (const label of alreadyPlaced) {
      notes.push(`not pressed again: "${label}" is the same control as one already filmed, `
        + 'in a different state');
    }
    for (const reason of refused) notes.push(`not pressed: ${reason}`);
    const n = 80 + i;
    const arrival = [...made].reverse()
      .find((b) => b.action === 'click' || b.action === 'goto' || b.action === 'tabTo');
    const out = [];
    let k = 0;
    let typedHere = false;
    // Whether a reload of screen.url comes back HERE. Every `-back-` below
    // depends on it; a URL alone is not enough — see reloadReaches.
    const reloadable = reloadReaches(screen, { index: i, arrival, homeUrl });
    const unreachable = screen.url
      ? 'whose URL reloads somewhere else — it is reached by pressing, not by address'
      : 'which has no URL of its own to come back to';

    const emitType = (submit) => {
      if (typedHere) return;
      const work = isWorkSurface(probe);
      const form = (probe?.buttons || []).some((b) => isFormOpener(b.text || ''));
      if (!work && !form) return;
      if (state.typedOn === true && !work) return;
      const input = pickTypeInput(probe?.inputs, {
        refuse: opts.refuse || [], kind: opts.kind || 'own-app',
      });
      if (!input) return;
      const repair = willRepair(probe?.buttons);
      if (looksLikeCode(input) && !repair) return;
      const typed = anchored(input, {
        id: `${n}-ask`,
        chapter: screen.name,
        caption: work ? 'Give it a prompt.' : 'Type, and it responds.',
        action: 'type',
        text: sampleInput(input, { repair, knowledge: opts.knowledge }),
        submit,
        hold: 3,
        position: 'top',
        weight: 44 - i,
      }, { matchByText: false });
      if (!typed) return;
      // The press before it on this screen, or else the beat that ARRIVES here.
      // Chaining only to a press left a prompt typed on a tab nothing opened:
      // a 1:00 cut of Cofiswarm dropped the 📊 Live Statistics arrival, kept
      // 83-ask, and it waited 30s for a search box on the wrong tab.
      const last = [...out].reverse().find((b) => b.action === 'click') || arrival;
      if (last) typed.needs = last.id;
      out.push(typed);
      typedHere = true;
      state.typedOn = true;
      if (submit) {
        out.push(awaitBeat({
          id: `${n}-asked`,
          chapter: screen.name || 'The result',
          caption: 'And here is the result.',
          weight: 48 - i,
          needs: typed.id,
          timeout: AGENT_RESULT_TIMEOUT,
        }));
      }
    };

    // Link presses are deferred to the end of the block; see leavesPage.
    const leaving = [];

    // Both paths below hand out `-back-` ids, so the counter is shared: a
    // screen with a link AND a second button press must not name two returns
    // the same, or `needs` points at whichever one came last.
    let backs = 0;
    // A silent reload of the screen this block belongs to. Returns its id, so
    // the press that follows can say it depends on it.
    const emitReturn = () => {
      backs += 1;
      const id = `${n}-back-${backs}`;
      out.push({
        id,
        chapter: screen.name,
        caption: screen.name,
        action: 'goto',
        url: screen.url,
        hold: 1.6,
        position: 'bottom',
        // Silent. This is plumbing, and it inherits the screen's name as its
        // caption — which the narrator then reads aloud over a 1.6s reload.
        // "Build fast, responsive sites with Bootstrap" ran 0.37s past its
        // window even at 1.35x. The caption stays: it re-announces where the
        // video has landed, and costs no time to read.
        narration: false,
        // Above the press it exists for, so fit never keeps the press and drops
        // the arrival — `needs` carries that too, and both say the same thing.
        weight: 45 - i - k,
      });
      return id;
    };

    // `returnBetween` puts a reload between siblings that are anchored to the
    // SAME probe. The href rule below catches a link; it cannot catch a
    // <button> that navigates by script, because there is no href to read. A
    // tour of Devin planned three on one screen — "Continue with GitHub" left
    // for an OAuth page and the two behind it failed with "nothing matches
    // button.relative", controls that exist, on the page just abandoned.
    //
    // Guessing which buttons navigate is exactly what the href rule refuses to
    // do, and the invariant needs no guess: arrival guarantees the probed
    // screen is up for the FIRST press only.
    //
    // Between, not after. A lone press is the common case on most screens and
    // has never been seen to strand a block, so it does not pay 1.6s for a
    // reload nobody needs. A link keeps its trailing return — that rule is
    // about leaving the block on its own screen, and it is not weakened here.
    const emitClicks = (list, { defer = true, arrivalId = arrival?.id, returnBetween = false } = {}) => {
      if (defer) {
        const stay = [];
        for (const b of list) (leavesPage(b) ? leaving : stay).push(b);
        list = stay;
      }
      let from = arrivalId;
      for (const [index, button] of list.entries()) {
        // Nothing to go back to: a screen reached by pressing through a flow
        // has no URL of its own. Same answer the link path gives — press the
        // first, and name the rest rather than filming beats that can only fail.
        if (returnBetween && index > 0 && !reloadable) {
          notes.push(`not pressed: "${button.text || button.selector}" is anchored to `
            + `${screen.name}, and "${list[0].text || list[0].selector}" may have left it — `
            + unreachable);
          continue;
        }
        // A control inside a menu the explorer left open. The probe saw it; the
        // capture will not, unless something opens the menu first — and a
        // `-back-` reload just before it closes every menu on the page. The
        // lookup reads the RAW probe: an opener pressed on an earlier screen is
        // dropped from `fresh`, and still has to be pressed again here.
        const gate = openerFor(button, probe?.buttons || [], { refuse: opts.refuse, kind: opts.kind });
        if (gate.refused) {
          notes.push(gate.refused);
          continue;
        }
        k += 1;
        if (gate.opener) {
          const open = anchored(gate.opener, {
            id: `${n}-open-${k}`,
            chapter: screen.name || 'Do something',
            caption: gate.opener.text || 'Open the menu.',
            action: 'click',
            // Open, never toggle: if the app restored the menu open, a press
            // would close it on the one control the next beat needs.
            ensureExpanded: true,
            hold: 1,
            position: 'bottom',
            // Plumbing, like a `-back-` reload: the press after it is the shot.
            narration: false,
            // Above the press it exists for; `needs` says the same thing to fit.
            weight: 46 - i - k,
          });
          if (!open) {
            notes.push(`not pressed: "${button.text || button.selector}" is behind a menu `
              + 'whose opener has no selector to aim at');
            continue;
          }
          open.label = gate.opener.text || open.selector;
          if (from) open.needs = from;
          out.push(open);
          from = open.id;
        }
        const click = anchored(button, {
          id: k === 1 ? `${n}-do` : `${n}-do-${k}`,
          chapter: screen.name || 'Do something',
          caption: button.text ? `${button.text}` : 'One click does the work.',
          action: 'click',
          hold: 2.5,
          position: 'bottom',
          weight: 45 - i - k,
        });
        if (!click) continue;
        click.label = button.text || click.selector;
        if (from) click.needs = from;
        pressLabels.add(bareLabel(button.text || '').toLowerCase());
        const place = placeOf(button);
        if (place) pressedAt.add(place);
        pressed += 1;
        out.push(click);
        out.push(awaitBeat({
          id: k === 1 ? `${n}-result` : `${n}-result-${k}`,
          chapter: screen.name || 'The result',
          caption: 'And here is the result.',
          weight: 46 - i - k,
          needs: click.id,
          ...(AGENT_WORK.test(bareLabel(button.text || ''))
            ? { timeout: AGENT_RESULT_TIMEOUT } : {}),
        }));
        if (returnBetween && reloadable && index < list.length - 1) from = emitReturn();
      }
    };

    const { openers, commits, starters, teardowns, rest } = sortIntoArcs(
      buttons, probe, { teardownHere: i === teardownAt });

    emitClicks(openers);
    if (openers.length) emitType(false);
    emitClicks(commits);
    if (openers.length && commits.length === 0) {
      const leave = pickDialogLeave(fresh);
      if (leave) emitClicks([leave]);
    }
    emitClicks(starters);
    if (isWorkSurface(probe)) emitType(true);
    // The survey comes BEFORE the ordinary presses below: any of them may
    // leave this screen. A 2:00 cut pressed "+ New Prompt" first and the
    // scroll then waited 20s for a panel on a tab that was gone.
    if (isWorkSurface(probe)) {
      const scrollable = (probe?.scrollables || [])[0];
      if (scrollable?.selector) {
        out.push({
          id: `${n}-read`,
          chapter: screen.name,
          caption: 'Everything, end to end.',
          action: 'scroll',
          selector: scrollable.selector,
          scrollSeconds: 3,
          hold: 2,
          position: 'top',
          weight: 40 - i,
          // Same reason as the type beat: 83-read scrolled a region on a tab
          // that fit had stopped opening.
          ...(arrival ? { needs: arrival.id } : {}),
        });
      }
    }
    // The one list of siblings that is state-free: several ordinary buttons on
    // one screen, in ranking order. Openers, commits, starters and teardowns
    // are arcs — open → type → save is three beats that share the state a
    // reload would throw away — so they are emitted without returns.
    emitClicks(rest, { returnBetween: true });
    emitClicks(teardowns);
    // Last, and after the teardown: that one is anchored to this screen too.
    //
    // Deferring them fixes the beats in FRONT of the first link and nothing
    // else. The first one still navigates, so the second link press is aimed at
    // a document the browser has left — Bootstrap's Download page plans four in
    // a row, which is three guaranteed failures.
    //
    // So every link press is FOLLOWED by a goto back to this screen, which is
    // the same rule the tour already follows between screens. The trailing one
    // is not redundant: the invariant that makes screen blocks independent is
    // that a block leaves the browser on its own screen, and the next screen is
    // often reached by pressing something on THIS one. Without it, the route
    // step after Bootstrap's Download page pressed Search on a page that was no
    // longer loaded and took that whole screen out of the tour.
    //
    // It needs no guess about whether a given href navigated, opened a tab or
    // started a download. Guessing that would mean reading `target` and the
    // file extension, and being wrong drops a press that would have worked —
    // a reload the page did not need costs 1.6s and is the first thing fit
    // sheds.
    //
    // The reload does NOT depend on the press before it. If fit drops that
    // press the page never moved, and a goto to the page already on screen is
    // merely redundant — whereas making it a dependant would cascade and drop
    // the whole tail of presses one at a time.
    let returned = null;
    leaving.forEach((button, index) => {
      // Nothing to go back to. A screen reached by pressing through a flow has
      // no URL of its own, and a reload would land somewhere else entirely, so
      // the honest thing is to press the first one and say what that costs.
      if (index > 0 && !reloadable) {
        notes.push(`not pressed: "${button.text || button.selector}" follows a link, and `
          + `"${leaving[0].text || leaving[0].selector}" already leaves ${screen.name} — `
          + unreachable);
        return;
      }
      emitClicks([button], { defer: false, arrivalId: returned || arrival?.id });
      if (!reloadable) return;
      returned = emitReturn();
    });
    return out;
  };

  return { beatsFor, pressed: () => pressed };
}
