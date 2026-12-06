// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The handful of things every non-trivial action needs before it can act:
 * where the beat's selector lives, whether it resolved, and moving the cursor
 * onto it so the video reads as someone doing something.
 *
 * Shared rather than copied because the error text is the interesting part. A
 * beat that names a selector inside a frame and a beat that names one that never
 * appeared are different faults, and a profile author only ever sees the string
 * — two copies of these drift, and then the same mistake reports differently
 * depending on which action hit it.
 */

import { glideTo, centerOf } from '../pipeline/cursor.mjs';

export const settle = (page, pacing) => (
  page.waitForTimeout(Math.round((pacing?.settle ?? 0.45) * 1000))
);

/** Where the beat's selector lives — mirrors builtin.mjs's frame handling. */
export function scopeFor(page, beat) {
  if (!beat.frame) return page;
  return [].concat(beat.frame).reduce((scope, sel) => scope.frameLocator(sel), page);
}

export function needSelector(beat, action) {
  if (!beat.selector) {
    throw new Error(`beat "${beat.id}": action "${action}" requires a "selector" field in beats.json`);
  }
  return beat.selector;
}

export async function visible(page, sel, beat, timeout = 20000) {
  const loc = scopeFor(page, beat).locator(sel).first();
  try {
    await loc.waitFor({ state: 'visible', timeout });
  } catch (err) {
    const where = beat.frame ? ` inside frame ${[].concat(beat.frame).join(' » ')}` : '';
    throw new Error(`beat "${beat.id}": ${sel}${where} never became visible — ${err.message}`);
  }
  return loc;
}

/** Move the visible cursor onto a target before acting, so the video reads. */
export async function approach(page, cursor, loc, label) {
  const at = await centerOf(loc, label);
  await glideTo(page, cursor, at.x, at.y);
}
