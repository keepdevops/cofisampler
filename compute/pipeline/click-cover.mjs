// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Something is on top of what the beat is about to click.
 *
 * A tour of getbootstrap.com opened the DocSearch modal — deliberately, it was
 * the shot — and nothing closed it. The eleven beats after it each resolved
 * their element, passed visible/enabled/stable, scrolled into view, and then
 * spent the full 15s being told `.DocSearch-Container intercepts pointer
 * events`. Every one is reported as a separate missing scene, so the output
 * blames eleven beats for one open overlay.
 *
 * `compute/pipeline/dialog.mjs` exists for this and could not fire, for two reasons worth
 * knowing before reaching for it again:
 *
 *   - it is gated on the LABEL of the beat that opened the overlay
 *     (`isFormOpener`), and the label here was "Search";
 *   - it looks for `[role="dialog"], dialog, [aria-modal="true"]`, and
 *     DocSearch's full-viewport container carries `role="button"`. It also has
 *     no Cancel or Save to press — it closes on Escape.
 *
 * So this module asks the page instead of the label, and asks the only question
 * that matters: at the point this click will land, is the target the element
 * that receives it? That is Playwright's own actionability check run fifteen
 * seconds early, and it needs no taxonomy of modals, drawers, toasts and cookie
 * walls — none of which the engine should ever learn.
 *
 * It presses Escape ONCE. Escape only ever changes what you can see, so it is
 * safe on a site cofisample does not own, and it is only pressed when the click
 * is otherwise certain to fail. If the overlay survives it, the beat proceeds
 * into the same timeout it would have hit anyway — but the log now names the
 * thing in the way instead of leaving fifteen seconds of silence.
 */

/**
 * What sits at the centre of `el`, when that is not `el` itself.
 *
 * Serialised into the browser by `locator.evaluate`, so it declares everything
 * it uses. Returns null — "clear" — in three cases that are NOT interception:
 *
 *   - the centre is outside the viewport, so `elementFromPoint` sees nothing.
 *     Playwright scrolls and re-checks; a guess here would be worse than none;
 *   - the hit is inside `el` (the span in a button). That is the target;
 *   - `el` is inside the hit. An open modal that CONTAINS the target is the
 *     shot the beat is filming, not an obstruction — this is what keeps the
 *     two beats that legitimately act inside the search modal working.
 */
export const describeCover = (el) => {
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  if (!hit || hit === el || el.contains(hit) || hit.contains(el)) return null;
  const cls = typeof hit.className === 'string' && hit.className.trim()
    ? `.${hit.className.trim().split(/\s+/).slice(0, 3).join('.')}` : '';
  return {
    what: `${hit.tagName.toLowerCase()}${hit.id ? `#${hit.id}` : ''}${cls}`,
    position: getComputedStyle(hit).position,
  };
};

/** One hit test, or null when the page would not answer. */
async function peek(loc, beat, log) {
  try {
    // Playwright scrolls before it clicks; hit-testing an element parked below
    // the fold would report the header as covering everything on the page.
    await loc.scrollIntoViewIfNeeded({ timeout: 2000 });
    return await loc.evaluate(describeCover);
  } catch (err) {
    // Never fatal: a page that navigated out from under the hit test has lost
    // us the check, not the beat. Loud anyway — a hit test that always threw
    // would otherwise look exactly like a page with nothing in the way.
    log?.(`  ⚠ beat "${beat?.id}": could not hit-test the click target — ${err.message}`);
    return null;
  }
}

/**
 * Clear whatever covers the click target, if anything does.
 *
 * @returns null once the target is reachable, or the descriptor of the overlay
 *          that survived Escape — so a caller can decide, and so the return
 *          value is never a bare boolean that flattens "clear" into "gave up".
 */
export async function clearCover(page, loc, { beat = {}, log } = {}) {
  const cover = await peek(loc, beat, log);
  if (!cover) return null;

  const target = beat.label || beat.selector || beat.id || 'the click target';
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  const still = await peek(loc, beat, log);
  if (!still) {
    log?.(`  dismissed ${cover.what}, which covered ${target}`);
    return null;
  }
  // Pressing Escape again is what the 15s of retries already amount to. Say
  // what is in the way and let the click fail on its own terms.
  log?.(
    `  ⚠ beat "${beat.id}": ${still.what} (position: ${still.position}) covers ` +
    `${target} and Escape did not dismiss it — this click will time out.\n` +
    '    Close it in the beat before this one, or drop that beat with ' +
    '--refuse so it never opens.');
  return still;
}
