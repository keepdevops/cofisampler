// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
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
import { findPid } from './imgui-preflight.mjs';
import { exploreNative } from './native-explore.mjs';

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
      + '  Start it with COFISAMPLE_BRIDGE_PORT set, and leave its window on screen.');
  }

  const cursor = await openCursor(log);
  try {
    // Clicking cofisample (:4180) sends this window to Stage Manager's strip.
    // Pull it back before the first probe, not only before the first press.
    await cursor.raise(pid);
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

    // Must await: `return exploreNative(...)` runs this finally as soon as the
    // inner promise is *returned*, which SIGTERMs the shim during the first
    // click (`native: cursor shim exited (signal SIGTERM)` at lap 1).
    return await exploreNative(surface, opts);
  } finally {
    // A tour that threw must not leave the shim running: it holds the cursor.
    cursor.close();
  }
}
