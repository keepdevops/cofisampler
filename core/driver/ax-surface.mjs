/**
 * The live half of the accessibility tour.
 *
 * `native-explore.mjs` holds the rules and is pure over plain objects; this
 * holds the three operations those rules need against a real application, and
 * nothing else. The split is what lets the whole walk — refusals, depth,
 * identity, the decision to stop — be tested with no app, no window server and
 * no swiftc.
 *
 * Deliberately NOT merged with `imgui-surface.mjs`. The two differ in exactly
 * one thing — how the application is FOUND, a bridge port versus a bundle id —
 * and a single version parameterised by that one difference would be harder to
 * read than two short files. The duplication that matters in this codebase is
 * duplicated RULES, which both files avoid by importing the same walk.
 */

import { probe as probeAx, resolveTarget } from './ax.mjs';
import { openCursor } from './native-session.mjs';
import { revealFor } from './ax-walk.mjs';
import { exploreNative } from './native-explore.mjs';
import { observe, refusalsFrom, derivePatterns } from '../learned.mjs';
import {
  loadLearned, saveLearned, loadAllLearned, loadPatterns, savePatterns,
} from '../learned-store.mjs';

/** Long enough for a menu to be open in the next tree the shim walks. */
const SETTLE_MS = 350;

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Tour a running macOS application through accessibility.
 *
 * @param opts { config: {bundleId, pid}, refuse, maxScreens, maxDepth, name, log }
 * @returns the same { screens, skipped } planTour reads
 */
export async function exploreLive(opts = {}) {
  const log = opts.log || (() => {});
  const config = opts.config || {};

  // resolveTarget refuses a dead pid and refuses two instances of one bundle
  // id, so by here the pid is a process that exists. Filming the wrong one of
  // two is silent and total, which is why that is a refusal and not a guess.
  const { pid, from } = resolveTarget(config);
  if (!pid) {
    throw new Error(
      `ax: ${config.bundleId || 'that application'} is not running, so there is nothing to tour.\n`
      + '  Start it and leave its window on screen — herocap films a live UI.');
  }
  log(`  touring pid ${pid} (found by ${from})`);

  const cursor = await openCursor(log);
  const reveal = revealFor(pid, log);
  try {
    const surface = {
      probe: () => probeAx(null, { config, log: () => {} }),

      async press(control) {
        // Raised before EVERY press, not just the first: the app can lose focus
        // mid-tour, and the next click would then be eaten activating the
        // window while the control merely highlights — which films as a press
        // that did nothing.
        await cursor.raise(pid);
        await cursor.click(control.screen.x, control.screen.y);
        await pause(SETTLE_MS);
      },

      // Escape via System Events rather than a synthetic key posted to the HID
      // tap: the latter did not reach the app, the former did. Proven in the
      // ImGui spike and relied on by capture ever since.
      async escape() {
        cursor.dismiss();
        await pause(SETTLE_MS);
      },

      // Optional, and expected to fail more often than not — see revealFor.
      reveal,
    };

    // What earlier tours of this app found out. Learned labels join the
    // operator's own --refuse rather than going anywhere new: refusals.mjs owns
    // the list, and mayOperate cannot tell a learned label from a typed one.
    const before = loadLearned(opts.name, opts.learnedOpts);
    const patterns = loadPatterns(opts.learnedOpts);
    const known = refusalsFrom(before, patterns);
    for (const label of known) log(`  · leaving "${label}" alone — herocap learned it the hard way`);

    const out = await exploreNative(surface, {
      ...opts,
      refuse: [...(opts.refuse || []), ...known],
    });

    remember(before, out.lessons, known);
    return out;
  } finally {
    // A tour that threw must not leave the shim running: it holds the cursor.
    cursor.close();
  }

  /**
   * Fold this walk's lessons into the store and say what changed.
   *
   * Written without asking, by design. The guard against a one-off failure
   * blinding herocap for ever is in learned.mjs — two CONSECUTIVE observations
   * before anything is refused, and any success clears the streak — not in
   * whether the evidence is saved.
   */
  function remember(prior, lessons = [], alreadyKnown = []) {
    if (!lessons.length) return;
    const at = new Date().toISOString().slice(0, 10);
    let store = prior;
    for (const lesson of lessons) store = observe(store, { ...lesson, at });

    for (const label of refusalsFrom(store)) {
      if (alreadyKnown.includes(label)) continue;
      // Never a surprise: a refusal that appears in a later run is explained in
      // the run that decided it.
      log(`  · learned: "${label}" — refusing it from now on `
        + `(${store.controls[label].streak.outcome}, ${store.controls[label].streak.count} in a row)`);
    }

    try {
      saveLearned(store, opts.learnedOpts);
      savePatterns(derivePatterns(loadAllLearned(opts.learnedOpts)), opts.learnedOpts);
    } catch (err) {
      // A tour that produced a video must not fail because a cache could not be
      // written. Loud, though — silence here is how herocap would appear to
      // stop learning with nobody able to say when it started.
      log(`  ⚠ could not write what this tour learned: ${err.message}`);
    }
  }
}
