/**
 * The live half of the native tour.
 *
 * `native-explore.mjs` holds the rules and is pure over plain objects; this
 * holds the three operations those rules need against a real application, and
 * nothing else. The split is what lets the whole walk — refusals, depth,
 * identity, the decision to stop — be tested with no app, no window server and
 * no swiftc.
 */

import { probe as probeBridge } from './imgui.mjs';
import { openCursor } from './native-session.mjs';
import { findPid } from './native-preflight.mjs';
import { exploreNative } from './native-explore.mjs';
import { observe, refusalsFrom, derivePatterns } from '../learned.mjs';
import {
  loadLearned, saveLearned, loadAllLearned, loadPatterns, savePatterns,
} from '../learned-store.mjs';

/** Long enough for an ImGui menu to be open in the NEXT frame the bridge serves. */
const SETTLE_MS = 350;

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Tour a running ImGui application.
 *
 * @param opts { url, port, refuse, maxScreens, maxDepth, name, log }
 * @returns the same { screens, skipped } planTour reads
 */
export async function exploreLive(opts = {}) {
  const log = opts.log || (() => {});
  const url = opts.url;
  const port = opts.port || new URL(url).port;

  // The app is already serving the bridge, so whoever listens on that port IS
  // the app — the same discovery doctor and capture use, rather than asking
  // for a pid nobody has to hand.
  const pid = opts.pid || findPid(port);
  if (!pid) {
    throw new Error(
      `imgui: nothing is listening on :${port}, so there is no application to tour.\n`
      + '  Start it with HEROCAP_BRIDGE_PORT set, and leave its window on screen.');
  }

  const cursor = await openCursor(log);
  try {
    const surface = {
      probe: () => probeBridge(url, { log: () => {} }),

      async press(control) {
        // Raised before every press, not just the first: the app can lose focus
        // mid-tour, and the next click would then be eaten activating the
        // window while the control merely highlights.
        await cursor.raise(pid);
        await cursor.click(control.screen.x, control.screen.y);
        await pause(SETTLE_MS);
      },

      // NOT the shim's own `esc` verb. A synthetic key posted to the HID tap
      // did not reach the app; System Events did, which is what `dismiss` uses
      // and what capture already relies on.
      async escape() {
        cursor.dismiss();
        await pause(SETTLE_MS);
      },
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
  function remember(before, lessons = [], alreadyKnown = []) {
    if (!lessons.length) return;
    const at = new Date().toISOString().slice(0, 10);
    let store = before;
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
