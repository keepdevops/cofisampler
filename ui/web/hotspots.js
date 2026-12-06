// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The pure half of the hotspot layer: what may be drawn over a probe
 * screenshot, and what each box is called.
 *
 * It is a separate module from connect.js because connect.js reaches for
 * `document` at import time and cannot be loaded under `node --test`. These
 * two rules are exactly the part that was wrong, so they are the part that
 * needs a test.
 */

// The probe's own defaults (compute/explore/probe.mjs). A probe that did not report a
// viewport is not licence to draw anywhere — it is the same 1600×900 shot.
const SHOT = { width: 1600, height: 900 };

// Below a few pixels there is no box worth looking at, only a label. Gradio's
// 1px aria-hidden tab strip is the reason this rule exists at all.
const MIN = 6;

/**
 * Does this control have picture under it?
 *
 * `shot` is the VIEWPORT: compute/explore/probe.mjs calls `page.screenshot()` without
 * `fullPage`, while `rect` is a viewport-relative client rect taken for every
 * control the probe found — and on a docs page most of them are below the
 * fold. Drawing those put boxes on the dialog form beneath the picture, which
 * reads as the probe having found controls in cofisample's own UI.
 *
 * Intersection, not containment: half a button at the bottom edge IS in the
 * shot, and `.shotwrap { overflow: hidden }` clips the overhang. Requiring the
 * whole rect would hide a control the operator can see in the screenshot.
 */
export function drawable(rect, viewport) {
  if (!rect) return false;
  if (rect.w < MIN || rect.h < MIN) return false;
  const w = viewport?.width || SHOT.width;
  const h = viewport?.height || SHOT.height;
  return rect.x < w && rect.x + rect.w > 0 && rect.y < h && rect.y + rect.h > 0;
}

/**
 * What the box is called on the picture.
 *
 * A selector is never a label. A landmark's innerText is its whole section so
 * the collector leaves it untexted, and a chevron has no text at all; both fell
 * through to `selector`, which on a page with no ids is an nth-child chain
 * running off the right edge of the dialog. The selector is still in the
 * tooltip, which is where a string that long belongs.
 */
export function hotLabel(item) {
  return (item.text || item.ariaLabel || item.tag || '?').slice(0, 24);
}

/** The hover text: the whole selector, and whether a beat could drive it. */
export function hotTitle(kind, item) {
  return `${kind}: ${item.selector || item.tag}`
    + (item.disabled ? ' (disabled — not clickable)' : '');
}

/**
 * How many controls the probe found that the picture cannot show.
 *
 * The summary line counts what the PROBE found; the boxes show what fits in a
 * viewport screenshot, and on a long page those are very different numbers —
 * 53 found, 19 drawn on the Bootstrap docs. Left unsaid, the gap reads as the
 * picker having missed the controls, which is the opposite of the truth: they
 * were found, and there is simply no picture under them to point at.
 *
 * `tiny` is separated from `offshot` because they mean different things to the
 * operator. Off the shot is "scroll down and it is there"; too small to box is
 * Gradio's 1px decoy strip, which is a thing worth knowing about the app.
 * A descriptor with no rect at all counts as off the shot — it has no geometry,
 * so it is not on the picture either.
 */
export function hiddenCounts(probe, kinds) {
  const counts = { offshot: 0, tiny: 0 };
  for (const kind of kinds) {
    for (const item of probe[kind] || []) {
      if (drawable(item.rect, probe.viewport)) continue;
      if (item.rect && (item.rect.w < MIN || item.rect.h < MIN)) counts.tiny++;
      else counts.offshot++;
    }
  }
  return counts;
}

/** The clause appended to the summary. Empty when the picture shows it all. */
export function hiddenNote({ offshot, tiny }) {
  const parts = [];
  if (offshot) parts.push(`${offshot} outside the screenshot`);
  if (tiny) parts.push(`${tiny} too small to box`);
  return parts.length ? ` — ${parts.join(', ')}` : '';
}

/**
 * Is the box wide enough to wear its label without hiding the control?
 *
 * A control at the top of the shot wears its label INSIDE the box, because
 * above it the wrapper clips it away. On a navbar — 30px buttons in a row —
 * that annotation covers exactly the thing it is naming. Those go without,
 * and keep the tooltip, which carries more than the label ever did.
 */
export function roomForLabel(widthPx) {
  return widthPx >= 40;
}
