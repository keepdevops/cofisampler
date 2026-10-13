// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * A screen's identity and its name — the two questions every walker asks of a
 * probe: "have I been here?" and "what is this chapter called?".
 *
 * Split out of explore.mjs so the walkers (explore-walk, explore-llm, the native
 * explorer) can import them without importing the explorer itself.
 */

/**
 * What to call a screen. Its name becomes a CHAPTER in the finished video, and
 * the app picker counts screens by distinct name.
 *
 * An h1 is the best name a screen has, and preferring it unconditionally was
 * right until an application rendered one h1 ABOVE the region it switches. Then
 * every screen offers the same h1, every chapter reads the same, and a tour
 * that genuinely reached eight screens is reported as one. So an h1 is used
 * only while it still distinguishes; after that the control that opened the
 * screen is the more informative name — it is what a person clicked to get here.
 *
 * @param taken  names already used by screens kept so far. Read, never written:
 *               the caller decides whether to keep this screen after naming it.
 */
export function screenName(probe, target, taken = new Set()) {
  const h1 = probe?.copy?.h1?.[0];
  const label = (target?.text || '').trim();
  if (h1 && !taken.has(h1)) return h1;
  if (label && !taken.has(label)) return label;
  // Both are spoken for. Two routes can reach one screen and still probe
  // differently enough to slip past the dedupe, and whatever the walk decides
  // about that, the chapter list must not end up with two entries reading
  // "Eval" — so suffix rather than collide.
  const base = label || h1 || 'Screen';
  if (!taken.has(base)) return base;
  for (let n = 2; n < 100; n += 1) {
    if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
  }
  return base;
}

/**
 * A screen's identity, so two routes to the same view are not toured twice.
 * Exported so the LLM walk dedupes against exactly the same screens.
 *
 * Being too COARSE here is the expensive direction, and it is silent: two
 * different screens sharing a key are reported as "pressing it changed nothing
 * on the page" and dropped, so the tour exits 0, writes a valid profile, passes
 * doctor, and films one screen. Being too fine only tours a screen twice, which
 * is visible in the output and costs seconds.
 *
 * title + h1 + h2 + button-count alone was too coarse for any app that renders
 * its name ABOVE the region it switches — a Gradio app with seven tabs hashed
 * all seven to the home screen, because the h1 is the app title, there are no
 * h2s, and the buttons ARE the tab strip so the count never moves. h3 and the
 * per-kind control counts are what actually differ between such panels: those
 * seven tabs carried 5, 6, 2, 7, 7, 2 and 0 inputs. Counting the kinds
 * separately rather than totalling them keeps three checkboxes from colliding
 * with three radios.
 */
export function signature(probe) {
  const copy = probe.copy || {};
  // Inside the overlay only, when one owns the page. probePage collects the
  // WHOLE document, so the tallies otherwise count the buttons of whatever the
  // modal was opened over — which is how the first version of this fix read the
  // right overlay key on all four screens and still recorded all four. What a
  // modal covers is not part of the screen the modal IS.
  //
  // Scoped to the overlay case on purpose. `covered` is transient — a control
  // under a tooltip, or below a sticky element at this scroll position — and
  // dropping those from every signature would hash one screen two ways
  // depending on where it was scrolled, for no gain.
  const n = probe.overlay
    ? (kind) => (probe[kind] || []).filter((c) => c?.covered !== true).length
    : (kind) => (probe[kind] || []).length;
  const picked = (probe.selects || []).map((s) => s.value ?? '').join(',');
  // An overlay does not REPLACE the page, it sits on top of it, so the probe
  // underneath still carries the title and headings of wherever it was opened
  // from. Bootstrap's search overlay was opened from four screens and hashed
  // four ways: the tour recorded four screens that are one shot, and each one's
  // following beat then scrolled the sidebar of the page BENEATH the overlay.
  //
  // So when something fixed and viewport-sized owns the page, that thing is the
  // screen and the page under it is not part of its identity — the same
  // judgement `covered()` makes about one control, asked of the whole viewport.
  // The control TALLIES stay: an overlay is a screen, and dedupes on its own
  // contents the way any other screen does. Only the headings go, because they
  // belong to what is behind it.
  const head = probe.overlay
    ? [`overlay:${probe.overlay}`, '', '', '']
    : [copy.title, copy.h1?.[0], copy.h2?.[0], copy.h3?.[0]];
  return [
    ...head,
    n('buttons'), n('inputs'), n('checkboxes'), n('radios'), n('selects'),
    n('ports'), picked,
  ].join('|');
}
