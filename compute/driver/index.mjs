// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The driver registry — the seam that makes "any application" true rather than
 * planned.
 *
 * This is the fifth instance of a shape this codebase already repeats four
 * times (`compute/tts/`, `compute/asr/`, `compute/llm/`, `compute/script/`), and
 * deliberately so: a reader who has understood one has understood this.
 *
 * A driver module exports:
 *   name                       identifier used by --driver
 *   available(config)          boolean, checked at call time
 *   unavailableReason(config)  a sentence naming the fix, printed when it is not
 *   probe(target, opts)        → the probe object every planner reads
 *   act(session, beat, ctx)    → drive ONE beat against an open session
 *   record(profile, opts)      → run the whole beat list, return the timeline
 *
 * ── Why probe/act/record and not one big open() ───────────────────────────
 *
 * Because those three are what the pipeline actually asks for at different
 * times, and they have different requirements. `probe` and `act` are clean —
 * they are "look at the app" and "operate one control". `record` is not, and
 * pretending otherwise is what would have made this seam wrong:
 *
 * - the browser cursor is drawn IN the page (`compute/pipeline/cursor.mjs` injects it), and
 *   a native window has no page to inject into. ImGui films the real macOS
 *   pointer with avfoundation's `-capture_cursor` instead.
 * - a native press needs the app RAISED first. A click on an inactive macOS
 *   window is consumed activating it and never reaches the widget, while the
 *   cursor still hovers and the control still highlights — so the frame looks
 *   like the press landed. `page.click()` has no equivalent, so no amount of
 *   sharing would have given the browser path anything.
 * - a native recording's clock needs calibrating against its own picture.
 *   ffmpeg's `-progress` file time ran ~2.2s ahead of what was on screen; a
 *   browser recording has no such offset.
 *
 * Three things `record` must do that `probe` and `act` never do. That is the
 * evidence the cut is in the right place, and it came out of the T1 spike
 * rather than out of taste.
 *
 * ── The rule ──────────────────────────────────────────────────────────────
 *
 * `resolveDriver` THROWS naming the fix rather than falling back. A tour that
 * quietly used the browser driver because the ImGui bridge was not answering
 * would film the wrong application entirely — the same class of quiet
 * substitution `resolveProvider` refuses for voices, and worse, because there
 * is no URL to eyeball afterwards.
 */

import * as cdp from './cdp.mjs';
import * as imgui from './imgui.mjs';
import * as ax from './ax.mjs';

/**
 * Order matters: 'auto' takes the first available.
 *
 * `cdp` is first: it needs only a Chromium, so it is the right default for the
 * overwhelmingly common case of a web application. Both native drivers report
 * themselves available only on an explicit act — a configured bridge port, a
 * named bundle — so `auto` can never wander onto one by accident.
 */
export const DRIVERS = [cdp, imgui, ax];

export const DRIVER_NAMES = DRIVERS.map((d) => d.name);

/** A driver by name, or undefined. For callers that hold a name and need the
 *  module — scaffold.mjs writing a profile, doctor deciding which checks to run. */
export function driverNamed(name) {
  return DRIVERS.find((d) => d.name === String(name ?? ''));
}

/**
 * How a profile for this driver is written.
 *
 * Defaults to the browser's, because a missing or unknown name means the
 * common case and scaffolding must never be the thing that fails a run.
 */
export function scaffoldFor(name) {
  return (driverNamed(name) || DRIVERS[0]).scaffold;
}

/**
 * The driver KIND a name will run under, without resolving availability.
 *
 * Absent and 'auto' both mean the browser here — DRIVERS[0] is `cdp`, and both
 * `resolveDriver` and `walkKindFor` already treat "nothing named" as the common
 * web case. Returns null only for a name no driver answers to, so a caller that
 * collects problems rather than throwing (doctor) can tell "not chosen yet"
 * apart from "typo".
 *
 * Extracted because doctor needed exactly this and the alternative was either a
 * fourth copy of the auto-means-cdp rule or importing tour-command — and with
 * it explore, plan and fit — into a module whose whole value is being fast and
 * browser-free.
 */
export function kindFor(name) {
  const want = name && name !== 'auto' ? String(name) : null;
  if (!want) return DRIVERS[0].kind;
  return driverNamed(want)?.kind ?? null;
}

/**
 * Pick a driver.
 *
 * @param requested  a driver name, or 'auto'/null to choose by availability.
 * @param config     whatever the driver needs to judge itself usable — the
 *                   profile's `driver` block. Passed rather than held as module
 *                   state, so availability is a question about a given
 *                   configuration and not about whichever one was set last.
 * @throws naming the fix.
 */
export function resolveDriver(requested, config = {}) {
  const want = requested && requested !== 'auto' ? String(requested) : null;

  if (want) {
    const chosen = DRIVERS.find((d) => d.name === want);
    if (!chosen) {
      throw new Error(
        `driver: unknown driver "${want}". One of: ${DRIVER_NAMES.join(', ')}, auto`);
    }
    if (!chosen.available(config)) {
      throw new Error(
        `driver: "${want}" is not usable here — ${chosen.unavailableReason(config)}`);
    }
    return chosen;
  }

  const found = DRIVERS.find((d) => d.available(config));
  if (found) return found;
  throw new Error(
    'driver: no usable driver.\n'
    + DRIVERS.map((d) => `  ${d.name}: ${d.unavailableReason(config)}`).join('\n'));
}
