// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Trying ONE target: go to the front door if it needs it, measure the page,
 * press the target, and decide what that did — a new screen, nothing at all,
 * or a screen already toured.
 *
 * Split out of explore-breadth.mjs, whose loop decides which target is next
 * and how to get back to where it was found; this is what happens once the
 * walk is standing there.
 */

import { probePage } from './probe.mjs';
import { digestEvidence } from './evidence.mjs';
import { diffDigests } from '../pipeline/effect.mjs';
import { pickOption } from './explore-options.mjs';
import { lessonsInto } from '../../data/learned-cycle.mjs';
import { pressAdvance } from './explore-press.mjs';
import { signature, screenName } from './explore-screen.mjs';
import { ownStep, routeTo, routeKey, needsHome } from './explore-route.mjs';

/**
 * Press one target and record the screen it opened.
 *
 * @param page  a live page, already standing where `t` was found
 * @param t     the target
 * @param {object} w  walkBreadth's walk — `screens`, `skipped`, `lessons` and
 *        `seen` are appended to, exactly as the loop did inline
 * @param {{ atHome: boolean, here: string|null }} pos  where the page is;
 *        updated as the page moves
 * @returns `{ arrived, route }` for a new screen, or null when the target
 *          could not be opened or led nowhere new (the reason is in `skipped`)
 */
export async function tryTarget(page, t, w, pos) {
  const { url, opts, screens, skipped, lessons, seen, settleMs, refuse, kind, log } = w;

  let beforeSig;
  let beforeProbe;
  let beforeUrl;
  try {
    // Go back BEFORE measuring. Measuring first would compare this target's
    // result against a screen the walk was about to leave anyway, and every
    // card would then look like it had changed something.
    if (needsHome(t, { atHome: pos.atHome })) {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForTimeout(settleMs);
      pos.atHome = true;
      pos.here = routeKey({ from: url, steps: [] });
    }
    // Where the page stood before this target was tried, so a control that
    // did nothing can be reported as such rather than as a duplicate screen.
    beforeProbe = await probePage(page, {
      ...opts, url: page.url(), settleMs: 0, log: () => {},
    });
    beforeSig = signature(beforeProbe);
    beforeUrl = page.url();

    if (t.kind === 'goto') {
      await page.goto(t.href, { waitUntil: 'domcontentloaded', timeout: 20000 });
    } else if (t.kind === 'option') {
      await pickOption(page, t);
    } else {
      await page.locator(t.selector).filter({ hasText: t.text }).first()
        .click({ timeout: 8000 });
    }
    pos.atHome = false;
    pos.here = null;
    await page.waitForTimeout(settleMs);
  } catch (err) {
    pos.here = null;
    // One unreachable screen is not a reason to abandon the tour.
    skipped.push(`${t.text} — could not open (${String(err.message).split('\n')[0]})`);
    lessonsInto(lessons, { label: t.text, selector: t.selector, outcome: 'blocked' });
    return null;
  }

  // Every click needed to GET here, so the video can retrace them. A card
  // is one step; a card on a wizard is two.
  //
  // Recorded for anything reached by CLICKING, not just cards. A `forward`
  // target — the button that moves an app on — used to record nothing, so
  // plan-screen.mjs had no steps to replay and fell through to a `goto`. In
  // a single-page application that reloads the front door, and every beat
  // after it films the wrong screen: on a real React app that was 5 of 19
  // beats, all downstream of three such gotos. `tab` is excluded because
  // plan-screen has a tabTo branch that already returns to one properly.
  const steps = t.via && t.kind !== 'goto'
    // Found deeper: every click from where its route starts, which is what
    // plan-screen.mjs replays — not just this one. When that start is not
    // the front door, `stepsFrom` below says where it is.
    ? [...t.via.steps, ownStep(t)]
    : t.kind === 'card' || t.kind === 'forward' || t.kind === 'option'
    ? [{
      selector: t.selector,
      text: t.text,
      ...(t.kind === 'option' ? { action: 'selectOption', option: t.option || t.text } : {}),
    }] : [];

  // Select-then-advance: the card changed nothing, so look for the control
  // that moves the wizard on before concluding this is a dead end.
  let advanced = null;
  if (t.kind === 'card' && signature(await probePage(page, {
    ...opts, url: page.url(), settleMs: 0, log: () => {},
  })) === beforeSig && page.url() === beforeUrl) {
    // The policy is not optional here. Without it isAdvance skips its
    // third-party check, and on a site we do not own "Continue" or "Get
    // started" is the front door of a signup funnel — followForward passed
    // it all along; this call did not.
    advanced = await pressAdvance(page, settleMs, refuse, [], { refuse, kind });
    if (advanced) {
      steps.push(advanced);
      log(`  · ${t.text} only selects — advanced with "${advanced.text}"`);
    }
  }

  // How to get back here later — for the targets this screen offers, which
  // are pressed only after the walk has gone elsewhere.
  const route = routeTo(t, { homeUrl: url, arrivedUrl: page.url() });
  if (advanced && route.steps.length) route.steps.push(advanced);

  const probe = await probePage(page, { ...opts, url: page.url(), log: () => {} });
  const sig = signature(probe);
  if (seen.has(sig)) {
    // Worth telling apart. "Nothing happened" means the control is not
    // navigation at all — a selection in a wizard, or a screen the app
    // could not render — and that is a fact about the app the person can
    // act on. "Somewhere already toured" just means two routes, one screen.
    const inert = sig === beforeSig && page.url() === beforeUrl;
    skipped.push(inert
      ? `${t.text} — pressing it changed nothing on the page`
      : `${t.text} — the same screen as one already toured`);
    // Only the first is a fact about the CONTROL. Reaching a screen another
    // route already reached says nothing about this one, and recording it as
    // inert would demote a perfectly good second way in.
    if (inert) lessonsInto(lessons, { label: t.text, selector: t.selector, outcome: 'inert' });
    return null;
  }
  seen.add(sig);

  const arrived = {
    name: screenName(probe, t, new Set(screens.map((s) => s.name))),
    kind: t.kind,
    url: page.url(),
    selector: t.selector,
    text: t.text,
    steps,
    ...(t.via && t.kind !== 'goto' && t.via.from !== url ? { stepsFrom: t.via.from } : {}),
    probe,
    digest: digestEvidence(probe),
    // Where it was pressed and what it changed — the comparison this loop
    // always made to classify the target, kept instead of discarded.
    from: screens.find((s) => signature(s.probe) === beforeSig)?.name ?? null,
    effect: diffDigests(digestEvidence(beforeProbe), digestEvidence(probe)),
  };
  screens.push(arrived);
  pos.here = routeKey(route);
  lessonsInto(lessons, { label: t.text, selector: t.selector, outcome: 'ok' });
  log(`  + ${t.kind === 'tab' ? 'tab' : 'screen'}: ${t.text}`);

  return { arrived, route };
}
