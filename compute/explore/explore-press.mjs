// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Pressing ONE control that moves the application forward: the advancing
 * control a wizard offers (pressAdvance), or a control named for where it goes
 * (pressForward).
 *
 * Split out of explore-walk.mjs, which strings these presses into walks. Each
 * returns the step it took — `{ selector, text }` — or null when there was
 * nothing it was allowed to press.
 */

import { pageHelpers } from './page-helpers.mjs';
import { isPlaceName, pickAdvance, isForbidden, collectNav } from './explore-nav.mjs';
import { collectorArgs, assertComplete, operable } from './descriptor.mjs';
// The forward pass operates controls, so it imports the refusal list like every
// other path that can — see the note at the top of compute/plan/refusals.mjs.
import { mayOperate } from '../plan/refusals.mjs';

/**
 * Press the advance control, if the screen has one.
 *
 * @returns the step taken ({ selector, text }) or null
 */
export async function pressAdvance(page, settleMs, refuse = [], tried = [], policy = null) {
  const candidates = await page.evaluate(({ visibleSrc, disabledSrc, coveredSrc, deepQuerySrc }) => {
    // Rebuilt from the source that arrived with the arguments — the definition
    // lives in compute/explore/page-helpers.mjs. Eight copies of this had drifted into three
    // variants, two of them missing the aria-hidden guard entirely.
    const visible = new Function(`return (${visibleSrc})`)();
    // The two REPORTED facts, rebuilt the same way. This used to ask
    // `!el.disabled` here and nothing about covering at all — half a judgement,
    // made in the page, where it cannot be tested. A tour of Bootstrap pressed
    // Search, filmed the overlay, then chained forward through the page beneath
    // it: five clicks, each refused by Playwright for the full 15s budget with
    // `DocSearch-Container … intercepts pointer events`.
    //
    // So the page REPORTS both and pickAdvance decides, which is the same
    // division every other collector keeps — and `disabled()` asks five
    // questions where `el.disabled` asked one, including the <fieldset disabled>
    // case that never touches the control itself.
    const disabled = new Function(`return (${disabledSrc})`)();
    const covered = new Function(`return (${coveredSrc})`)();
    // Rebuilt the same way; the definition lives in compute/explore/page-helpers.mjs.
    // The forward walk CLICKS what this returns, so a page whose controls
    // live in shadow roots offered it nothing to press at all.
    const deepQueryAll = new Function(`return (${deepQuerySrc})`)();
    return deepQueryAll(document, 'button, [role="button"], a')
      .map((el) => /** @type {HTMLElement & { disabled?: boolean }} */ (el))
      .filter((el) => visible(el))
      .map((el) => {
        const lines = (el.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
        let text = lines[0] || '';
        // The corridor arrow is often its own line ("Workspace Prompt" / "→").
        // First-line-only made isAdvance miss it, so pressAdvance never moved.
        if (lines[1] && /^[→\-–—]+$/.test(lines[1])) text = `${text} ${lines[1]}`;
        return {
          text: text.replace(/\s+/g, ' ').trim(),
          tag: el.tagName.toLowerCase(),
          disabled: disabled(el),
          covered: covered(el),
        };
      })
      .filter((c) => c.text);
  }, pageHelpers());

  const hit = pickAdvance(candidates, tried, policy);
  if (!hit) return null;

  // Scoped to things that are actually clickable. A bare getByText matches ANY
  // node containing the string — including a <style> rule in <head> whose CSS
  // mentions it, which is what this hit on the first attempt.
  const CLICKABLE = 'button, [role="button"], a';
  try {
    await page.locator(CLICKABLE).filter({ hasText: hit.text }).first().click({ timeout: 8000 });
  } catch {
    return null;   // it moved or is covered; not worth failing the tour over
  }
  await page.waitForTimeout(settleMs);
  return { selector: hit.tag, text: hit.text };
}


/**
 * Press a lone button that names a PLACE, if the screen has one.
 *
 * The fallback when no advancing verb is present. "Workspace Prompt" is the
 * live example — a destination, not an act, so no vocabulary of verbs was ever
 * going to contain it. collectNav's `forward` kind recognises it by the absence
 * of a leading verb, which is the same test read from the other side.
 *
 * @returns the step taken ({ selector, text }) or null
 */
export async function pressForward(
  page, settleMs, refuse = [], tried = [], policy = null, wide = false,
) {
  let targets = [];
  try {
    targets = assertComplete(
      await page.evaluate(collectNav, { ...collectorArgs(), allCards: wide }),
      'explore-nav.mjs collectNav()',
    );
  } catch {
    return null;   // a page mid-navigation; the caller simply stops here
  }
  const done = new Set(tried.map((t) => String(t).toLowerCase()));
  const hit = targets.find((t) => (t.kind === 'forward' || t.kind === 'card')
    && isPlaceName(t.text)
    && !done.has(String(t.text).toLowerCase())
    && !isForbidden(t.text)
    && !refuse.some((r) => String(t.text).toLowerCase().includes(String(r).toLowerCase()))
    // The forward pass presses without consulting refusals.mjs anywhere else in
    // this function; on a site we do not own that is how "Get started" gets
    // pressed and a signup funnel gets filmed.
    && mayOperate(t, policy || { refuse, kind: 'own-app' }).ok
    // Policy is not reachability. mayOperate answers "should this be pressed";
    // a place-named button under an open overlay passes every one of its rules
    // and still cannot be clicked. collectNav has always reported both facts on
    // every target — nothing read them until a chain walked under a modal.
    && operable(t));
  if (!hit) return null;

  try {
    await page.locator('button, [role="button"], a').filter({ hasText: hit.text })
      .first().click({ timeout: 8000 });
  } catch {
    return null;
  }
  await page.waitForTimeout(settleMs);
  return { selector: hit.selector, text: hit.text };
}
