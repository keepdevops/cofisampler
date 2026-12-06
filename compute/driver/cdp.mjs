// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The browser driver — today's Playwright path, behind the driver contract.
 *
 * Everything here already existed and already worked; this file is the point at
 * which the rest of the pipeline stops naming Playwright. `probe`, `act` and
 * `record` delegate to the modules that own each job, so this extraction moves
 * no logic: if `npm test` is green with no test edited to accommodate it, and a
 * real capture is byte-for-byte the run it was before, the seam is cut in the
 * right place. That is the whole test of T7, and a shim that delegates proves it
 * exactly as well as a mass file move would — without the hazard this codebase
 * has already been bitten by, where moving code by line ranges silently dropped
 * a `return` and left valid syntax, passing tests and wrong behaviour.
 *
 * The Playwright imports stay in the modules that do the work (`probe.mjs`,
 * `capture.mjs`, `actions/`). What matters for a second driver is that nothing
 * ABOVE this line knows which of them is running.
 */

import { probeUrl } from '../explore/probe.mjs';
import { runCapture } from '../pipeline/capture.mjs';
import { resolveActions } from '../actions/builtin.mjs';
import { resolveExecutable } from '../pipeline/browser.mjs';

export const name = 'cdp';

/**
 * Browser or native — the distinction eight call sites outside this directory
 * used to make by comparing names. Coarse on purpose: `hasUrl`,
 * `drawsOwnCursor` and `needsRaise` would each have exactly one consumer today.
 * Split it when a driver actually disagrees with it.
 */
export const kind = 'browser';

/**
 * The browser has its own explorer: exploreApp identifies screens by URL and
 * needs no live cursor. Declared as null rather than omitted so every driver
 * carries the same properties and a missing one is an absence you can see.
 */
export const surface = null;

/**
 * The browser's own checks live in doctor's main flow (a Chromium, a URL that
 * answers). Declared null so every driver carries the same properties and a
 * missing one is an absence you can see rather than a runtime surprise.
 */
export const observe = null;
export const checks = null;

/** How a profile for this driver is written. Owned here so adding a driver
 *  edits nothing in data/scaffold.mjs. */
export const scaffold = {
  startupSteps: (_driver, name, url) => [`start ${name} and wait for ${url} to answer`],
  block: () => null,          // the browser is the default; a profile says nothing
};

/**
 * A Chromium cofisample can drive — the Playwright cache or a local Chrome.
 *
 * Checked at call time rather than at import: a machine that grows a browser
 * between two runs should not need a restart to be noticed.
 */
export function available() {
  try {
    return !!resolveExecutable();
  } catch (err) {
    // Not a silent false: the reason is what unavailableReason will print, and
    // losing it here would leave the user with "not usable" and no fix.
    lastReason = err.message;
    return false;
  }
}

let lastReason = null;

export function unavailableReason() {
  return lastReason
    || 'no Chromium found. Install one with: npx playwright install chromium, '
    + 'or point HERO_CHROME at a Chrome binary';
}

/**
 * Look at the application.
 *
 * @param target a URL. The ImGui driver's target is a bridge port instead, which
 *        is why this parameter is not called `url` in the contract.
 */
export function probe(target, opts = {}) {
  return probeUrl(target, opts);
}

/**
 * Drive one beat against an open session.
 *
 * The session IS the Playwright page here. A profile's own actions are merged
 * OVER the built-ins by `resolveActions`, and that stays true through the seam —
 * it is the escape hatch for anything declarative actions cannot express.
 */
export async function act(session, beat, ctx = {}) {
  const actions = resolveActions(ctx.actions);
  const run = actions[beat.action];
  if (!run) {
    throw new Error(
      `cdp: unknown action "${beat.action}". Available: ${Object.keys(actions).sort().join(', ')}`);
  }
  return run(session, { ...ctx, beat });
}

/** Record the whole beat list and return the timeline. */
export function record(profile, opts = {}) {
  return runCapture(profile, opts);
}
