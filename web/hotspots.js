/**
 * The pure half of the hotspot layer: what may be drawn over a probe
 * screenshot, and what each box is called.
 *
 * It is a separate module from connect.js because connect.js reaches for
 * `document` at import time and cannot be loaded under `node --test`. These
 * two rules are exactly the part that was wrong, so they are the part that
 * needs a test.
 */

// The probe's own defaults (core/probe.mjs). A probe that did not report a
// viewport is not licence to draw anywhere — it is the same 1600×900 shot.
const SHOT = { width: 1600, height: 900 };

// Below a few pixels there is no box worth looking at, only a label. Gradio's
// 1px aria-hidden tab strip is the reason this rule exists at all.
const MIN = 6;

/**
 * Does this control have picture under it?
 *
 * `shot` is the VIEWPORT: core/probe.mjs calls `page.screenshot()` without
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
