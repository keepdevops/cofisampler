// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The native ImGui driver — cofisample looking at an application that has no DOM.
 *
 * A vendored header (`cofisample_bridge.cpp` in the app) implements Dear ImGui's
 * four test-engine hook symbols, so `ItemAdd()` reports every widget's id,
 * label, bounding box and status flags without a single line of instrumentation
 * in the application's own UI code. It serves that over HTTP as
 * `GET /widgets`. This module is the other half: it turns that JSON into the
 * probe object `plan.mjs`, `plan-controls.mjs` and `scaffold.mjs` already read,
 * so everything downstream of the probe works unchanged.
 *
 * ── Nothing here knows what the application is ────────────────────────────
 *
 * The rules below are about SHAPES — how big a rect is relative to the window,
 * whether an item draws any text at all — never about names. `WindowOverViewport`
 * is filtered because it is the size of the window, not because of what it is
 * called. A branch naming a widget would be the same mistake as a branch in
 * the engine naming an application.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bareLabel } from '../plan/refusals.mjs';
import { calibrate, timelineFrom } from './native-aim.mjs';
import { nativeAct } from './native-act.mjs';
import { openCursor, windowFrame } from './native-session.mjs';
import { startRecording, sampleActivation, toWebm } from './native-record.mjs';
import { recordNative } from './native-capture.mjs';
import { findPid } from './imgui-preflight.mjs';

export const name = 'imgui';

export const kind = 'native';

/** How this driver is toured. See the note on ax.mjs's `surface`. */
export const surface = () => import('./imgui-surface.mjs');

/** Doctor's per-layer checks for this driver. See ax.mjs for the contract. */
export { observe, nativeChecks as checks } from './imgui-preflight.mjs';

export const scaffold = {
  startupSteps: (driver = {}, name, url) => {
    const port = driver.port || portFromUrl(url) || 7788;
    // The command that was actually running when this profile was made. Falling
    // back to the bare name is a last resort and usually wrong — it is what made
    // the first version of this hint unrunnable.
    const cmd = driver.command || name;
    return [
      `start ${name} with the cofisample bridge enabled:  COFISAMPLE_BRIDGE_PORT=${port} ${cmd}`,
      `wait for http://127.0.0.1:${port}/widgets to answer`,
      'leave its window on screen and not minimised — cofisample films what is visible',
    ];
  },
  block: (driver = {}) => ({ name: 'imgui', ...(driver.port ? { port: Number(driver.port) } : {}) }),
};

/** Where the bridge listens. Set by the app, so its absence is the signal. */
const portFromUrl = (url) => {
  try {
    const p = new URL(url).port;
    return p ? Number(p) : null;
  } catch {
    return null;
  }
};

const port = (config = {}) => config.port || process.env.COFISAMPLE_BRIDGE_PORT || null;

const endpoint = (config = {}) => `http://127.0.0.1:${port(config)}/widgets`;

export function available(config = {}) {
  // Deliberately only "is a port configured": whether the app is actually up is
  // a question probe() answers with a real error, and a driver that reported
  // itself unavailable because the app had not been started yet would send
  // `auto` silently to the browser — which would then film a web page instead
  // of the native app someone asked for.
  return !!port(config);
}

export function unavailableReason() {
  return 'no ImGui bridge port configured. Start the app with '
    + 'COFISAMPLE_BRIDGE_PORT=7788, or set driver.port in the profile';
}

/**
 * A rect this large is a window, a dock space or a child region.
 *
 * Dear ImGui's hook fires for containers exactly as it does for widgets, and a
 * container has a real id and a real rect — so it plans perfectly and then
 * clicks empty space. Half the window is far above any real button and far
 * below any panel.
 */
const CONTAINER_AREA = 0.5;

/**
 * Turn one bridge response into the probe object.
 *
 * Exported separately from `probe()` so the mapping is testable against a
 * recorded response with no app running — the bridge is C++ in another process
 * and `npm test` can never execute it.
 */
export function probeFromBridge(payload, opts = {}) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('imgui: the bridge returned nothing usable — expected {window, items}');
  }
  const { window, items } = payload;
  if (!window || !Number.isFinite(window.w) || !Number.isFinite(window.h)) {
    throw new Error('imgui: the bridge response has no window rect');
  }
  if (!Array.isArray(items)) {
    throw new Error('imgui: the bridge response has no items array');
  }

  const windowArea = Math.max(1, window.w * window.h);
  const buttons = [];
  const checkboxes = [];
  const inputs = [];

  for (const item of items) {
    const rect = item?.rect;
    if (!rect || !Number.isFinite(rect.w) || !Number.isFinite(rect.h)) continue;

    // ImGuiItemStatusFlags_Inputable — a box that takes typing. A checkable
    // item is never one of these: ImGui reports MenuItem as Checkable, and an
    // item in two lists gets filmed twice with two different actions.
    //
    // The flag also covers SliderXXX and DragXXX, which ImGui considers
    // text-inputable too. Nothing in the payload separates them from an
    // InputText, so a screen full of sliders will offer one as the typing
    // target; `--refuse` the label, or anchor the beat by hand.
    const inputable = !!item.inputable && !item.checkable;

    // What is DRAWN. `##delete_all` displays nothing at all, so it can neither
    // be filmed (the viewer sees an unexplained click) nor refused (the refusal
    // list matches on the bare label and would see ""). Both reasons point the
    // same way: drop it.
    //
    // Except a text box, which legitimately draws no label of its own —
    // aigui's chat prompt is InputText("##ChatInput"). Dropping it threw away
    // the one control a "type a prompt" beat needs. The exemption is scoped to
    // inputs on purpose: typing into a box is neither an unexplained click nor
    // destructive, while an unlabelled BUTTON is both, so that stays dropped.
    const text = bareLabel(item.label || '');
    if (!text && !inputable) continue;

    if ((rect.w * rect.h) / windowArea >= CONTAINER_AREA) continue;

    // Dear ImGui names a child region "Parent/Child", and a child can easily be
    // small enough to slip under the area rule — probing a real app turned up
    // "Code Editor/" and "Node Editor/NodeEditorBody_1CCF0F05" sitting in the
    // button list. A slash is the shape of a path, and no control a viewer can
    // name has one.
    if (String(item.label).includes('/')) continue;

    const control = {
      // The ImGuiID, which is unique by construction. This is the whole answer
      // to the identity bug that has bitten this codebase in three costumes:
      // two buttons drawing the same word in different windows are two
      // controls here, and no dedupe key can collapse them.
      selector: `imgui:${item.id}`,
      id: item.id,
      text,
      disabled: !!item.disabled,
      rect,
      // Where a real cursor must be moved to. Measured against a live app:
      // `window` is global screen space, `rect` is relative to it, both in
      // points, with no scaling term on a 2x display.
      screen: {
        x: window.x + rect.x + rect.w / 2,
        y: window.y + rect.y + rect.h / 2,
      },
    };

    if (item.checkable) checkboxes.push({ ...control, checked: !!item.checked });
    else if (inputable) inputs.push(control);
    else buttons.push(control);
  }

  return {
    url: opts.url || null,
    ready: null,
    viewport: { width: window.w, height: window.h },
    window,
    // The words the app is showing. A native app has no <title> or meta tags,
    // so the labels themselves are the only copy there is — `cofisample script`
    // writes dialogue from this.
    copy: {
      title: opts.title || null,
      brand: opts.title || null,
      h1: [], h2: [], h3: [],
      description: null,
      text: buttons.map((b) => b.text).slice(0, 40),
    },
    buttons,
    checkboxes,
    // Every kind the planners read must exist even when empty: `undefined` here
    // becomes a crash deep inside plan-controls, a long way from the cause.
    // ImGui has no equivalent of a <select> or a radio group the hook can see as
    // such today, so these are honestly empty rather than guessed at. `inputs`
    // is populated when the bridge reports ImGuiItemStatusFlags_Inputable.
    tabs: [],
    inputs,
    radios: [],
    selects: [],
    ports: [],
    scrollables: [],
    landmarks: [],
  };
}

/** Look at the application through the bridge. */
export async function probe(target, opts = {}) {
  const url = target || endpoint(opts.config || {});
  let payload;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(opts.timeoutMs || 5000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    payload = await res.json();
  } catch (err) {
    // Name the fix. "fetch failed" on its own sends people to the network stack
    // when the answer is almost always that the app is not running.
    throw new Error(
      `imgui: cannot reach the bridge at ${url} — ${err.message}\n`
      + '  Is the app running with COFISAMPLE_BRIDGE_PORT set? cofisample films a live '
      + 'UI; there is nothing to probe otherwise.');
  }
  const found = probeFromBridge(payload, { ...opts, url });
  (opts.log || (() => {}))(
    `  probed ${url} — ${found.buttons.length} buttons, ${found.checkboxes.length} checkboxes`);
  return found;
}

/**
 * Drive one beat.
 *
 * Delegated: the logic is driver-blind — re-probe, aim, raise, click, type,
 * verify by diff — and a second native driver (macOS accessibility) needs
 * every line of it. See native-act.mjs.
 */
export const act = nativeAct;

/** How many controls the app is showing, for the "is anything open?" check. */
const countControls = (probe) => ['buttons', 'checkboxes', 'tabs', 'inputs', 'radios', 'selects', 'ports']
  .reduce((n, k) => n + (probe?.[k] || []).length, 0);

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Record the whole beat list.
 *
 * The order is the calibration: the recorder starts while the app is still in
 * the background, and only then is the app raised. That transition is the only
 * thing tying the driver's clock to the picture — see calibrate().
 */
/**
 * Record the whole beat list.
 *
 * Delegated: the calibration marker, the popup sweep, the per-beat loop and the
 * failure contract are identical for any native driver, and subtle enough that
 * a second copy would drift. Only the three things this driver alone can answer
 * are passed in.
 */
export function record(profile, opts = {}) {
  return recordNative(profile, opts, {
    name: 'imgui',
    resolvePid: (config) => {
      // Whoever is listening on the bridge port IS the application, so the
      // common case needs no pid at all. Being told still wins, for the machine
      // running two builds of the same app.
      const pid = Number(config.pid || process.env.COFISAMPLE_APP_PID) || findPid(port(config));
      if (!pid) {
        throw new Error(
          `imgui: nothing is listening on the bridge port (:${port(config)}), so there is no `
          + 'process to film. Start the app with COFISAMPLE_BRIDGE_PORT set, or name it '
          + 'explicitly with driver.pid / COFISAMPLE_APP_PID');
      }
      return pid;
    },
    probeFor: (config) => () => probe(null, { config }),
  });
}

/** The authored fields a later stage can still see. Mirrors capture.mjs. */
const timelineFields = (beat) => ({
  id: beat.id,
  chapter: beat.chapter,
  caption: beat.caption,
  ...(beat.narration !== undefined ? { narration: beat.narration } : {}),
  position: beat.position || 'bottom',
});
