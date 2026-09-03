/**
 * Where a probe's hotspots go on the screenshot.
 *
 * The two coordinate systems do not agree. `page.screenshot()` in core/probe.mjs
 * takes the VIEWPORT; `getBoundingClientRect()` next to it reports the whole
 * element, unclipped — a `<main>` on a long page comes back 4000px tall, and a
 * `<section>` below the fold comes back at y=3000.
 */

import { labelText, placeLabels } from './hotspot-labels.js';

/**
 * The screenshot's own coordinate space: its size, and where its origin sits in
 * the numbers the probe reported.
 *
 * Zero for a browser probe, which reports viewport-relative rects. Not zero for
 * the native AX path — see the test that pins it.
 */
export function probeFrame(probe) {
  const v = probe?.viewport;
  const origin = probe?.window || probe?.reference;
  return {
    width: v?.width, height: v?.height,
    x: Number.isFinite(origin?.x) ? origin.x : 0,
    y: Number.isFinite(origin?.y) ? origin.y : 0,
  };
}

/** Below this, a box is an edge artefact rather than something to point at. */
export const MIN_PX = 6;

/**
 * @param {{x:number,y:number,w:number,h:number}} rect - as the probe reported it
 * @param {{width:number,height:number}} frame - the shot's own size
 * @param {number} scale - laid-out image width / frame width
 * @returns {{box:{left,top,width,height}|null, reason:string|null}}
 *   `reason` is why nothing is drawn: 'no-frame', 'bad-rect', 'offshot', 'tiny'.
 */
export function hotspotBox(rect, frame, scale) {
  const fw = frame?.width, fh = frame?.height;
  // An unknown shot size cannot be clipped against, and a zero scale is a
  // layout that has not happened yet. Refuse rather than guess a default.
  if (!Number.isFinite(fw) || !Number.isFinite(fh) || fw <= 0 || fh <= 0
    || !Number.isFinite(scale) || scale <= 0) {
    return { box: null, reason: 'no-frame' };
  }
  // Every field, not merely a non-null rect: see the NaNpx case in the tests.
  if (!rect || ![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)) {
    return { box: null, reason: 'bad-rect' };
  }
  const ox = frame.x || 0, oy = frame.y || 0;
  const left = Math.max(0, rect.x - ox);
  const top = Math.max(0, rect.y - oy);
  const right = Math.min(fw, rect.x - ox + rect.w);
  const bottom = Math.min(fh, rect.y - oy + rect.h);
  const width = right - left;
  const height = bottom - top;
  if (width <= 0 || height <= 0) return { box: null, reason: 'offshot' };
  // Measured before scaling: the threshold is about the control, not about how
  // wide the operator's window happens to be.
  if (width < MIN_PX || height < MIN_PX) return { box: null, reason: 'tiny' };
  return {
    box: {
      left: left * scale,
      top: top * scale,
      width: width * scale,
      height: height * scale,
    },
    reason: null,
  };
}

/**
 * Everything the picker needs to draw, from the plain probe object.
 *
 * Pure on purpose: the counting and the reason attribution are the half that
 * gets the honesty requirement wrong, and they are worth pinning in a test.
 * What is left for the DOM is a loop that sets styles.
 */
export function hotspotPlan(probe, kinds, scale) {
  const frame = probeFrame(probe);
  const dropped = { offshot: 0, tiny: 0, 'bad-rect': 0, 'no-frame': 0 };
  const spots = [];
  for (const kind of kinds) {
    for (const item of probe?.[kind] || []) {
      const { box, reason } = hotspotBox(item.rect, frame, scale);
      if (!box) { dropped[reason] += 1; continue; }
      spots.push({ kind, item, box, text: labelText(item) });
    }
  }
  // Largest first, so the smallest control ends up on top of the stack — the
  // most specific control wins the contested pixel, as with the labels.
  spots.sort((a, b) => (b.box.width * b.box.height) - (a.box.width * a.box.height));
  // Labels are laid out in the finished picture's pixels, not the probe's: the
  // font is a fixed 10px and does not shrink with the image, so two labels that
  // clear each other at full width can collide at half of it.
  const laid = placeLabels(spots, { width: frame.width * scale, height: frame.height * scale });
  spots.forEach((s, i) => { s.label = laid[i]; });
  return { spots, dropped, frame };
}

/**
 * What to say about the controls that were found but not drawn.
 *
 * Each reason gets its own words. "Below the fold" is a fact about the app;
 * "no frame size" is a fact about the capture and has a different remedy.
 */
export function hotspotNote(dropped) {
  const d = dropped || {};
  if (d['no-frame'] > 0) {
    return `${d['no-frame']} not outlined — this capture reported no frame size to place them in.`;
  }
  const parts = [];
  if (d.offshot > 0) parts.push(`${d.offshot} below the fold or off-screen`);
  if (d.tiny > 0) parts.push(`${d.tiny} too small to outline`);
  if (d['bad-rect'] > 0) parts.push(`${d['bad-rect']} with no readable position`);
  if (!parts.length) return null;
  return `${parts.join(', ')} — found, but not drawn on this frame.`;
}
