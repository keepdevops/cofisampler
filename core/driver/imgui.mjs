/**
 * The native ImGui driver — herocap looking at an application that has no DOM.
 *
 * A vendored header (`herocap_bridge.cpp` in the app) implements Dear ImGui's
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
 * core/ naming an application.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bareLabel } from '../refusals.mjs';
import { aimAt, calibrate, timelineFrom, effectOf, expectsChange, matches } from './native-aim.mjs';
import { openCursor, windowFrame } from './native-session.mjs';
import { startRecording, sampleActivation, toWebm } from './native-record.mjs';
import { offeredControls } from '../repair.mjs';
import { findPid } from './native-preflight.mjs';

export const name = 'imgui';

export const kind = 'native';

export const scaffold = {
  startupSteps: (driver = {}, name) => {
    const port = driver.port || 7788;
    // The command that was actually running when this profile was made. Falling
    // back to the bare name is a last resort and usually wrong — it is what made
    // the first version of this hint unrunnable.
    const cmd = driver.command || name;
    return [
      `start ${name} with the herocap bridge enabled:  HEROCAP_BRIDGE_PORT=${port} ${cmd}`,
      `wait for http://127.0.0.1:${port}/widgets to answer`,
      'leave its window on screen and not minimised — herocap films what is visible',
    ];
  },
  block: (driver = {}) => ({ name: 'imgui', ...(driver.port ? { port: Number(driver.port) } : {}) }),
};

/** Where the bridge listens. Set by the app, so its absence is the signal. */
const port = (config = {}) => config.port || process.env.HEROCAP_BRIDGE_PORT || null;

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
    + 'HEROCAP_BRIDGE_PORT=7788, or set driver.port in the profile';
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
    // so the labels themselves are the only copy there is — `herocap script`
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
      + '  Is the app running with HEROCAP_BRIDGE_PORT set? herocap films a live '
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
 * `session` carries the live cursor and a way to re-probe. The re-probe per
 * beat is deliberate and is what `aimAt` needs: ImGui rects move, and a stale
 * coordinate clicks whatever has since slid into that spot.
 */
export async function act(session, beat, ctx = {}) {
  const log = ctx.log || (() => {});

  // Wait for a control to exist, pressing nothing.
  //
  // Some things a walkthrough films are not the app reacting to a click but the
  // app finishing work it was already doing, and how long that takes is not a
  // property of the beat list. aigui streams a model's reply into its chat, and
  // the "Forge Code" button beside a code block does not exist until enough
  // tokens have arrived to close the fence — 8s on one take, past 38s on the
  // next, because a graph run was competing for the same engine. Padding a hold
  // to cover the slow case buys dead air on every fast one and still loses
  // whenever the machine is busier than the day the number was chosen.
  if (beat.action === 'waitFor') {
    if (!beat.selector) {
      throw new Error(`beat "${beat.id}": action "waitFor" needs a selector to wait for`);
    }
    const timeoutMs = Math.max(1, Number(beat.timeout) || 30) * 1000;
    const started = Date.now();
    for (;;) {
      const probe = await session.probe();
      const found = ['buttons', 'checkboxes', 'tabs', 'inputs', 'radios', 'selects', 'ports']
        .some((k) => (probe?.[k] || []).some((c) => matches(c, beat.selector)));
      if (found) {
        log(`  ${beat.id}: ${beat.selector} appeared after ${((Date.now() - started) / 1000).toFixed(1)}s`);
        return;
      }
      if (Date.now() - started >= timeoutMs) {
        // Loudly, and naming the wait. A waitFor that gave up quietly would hand
        // the next beat an app that is not ready and blame it for the failure.
        throw new Error(
          `beat "${beat.id}": waited ${(timeoutMs / 1000).toFixed(0)}s for ${beat.selector} `
          + 'and it never appeared');
      }
      await pause(WAIT_POLL_MS);
    }
  }

  const fresh = await session.probe();
  const aim = aimAt(beat, fresh);

  if (!aim) return;                       // a title card operates nothing
  if (aim.skip) {
    log(`  ${beat.id}: "${aim.control.text}" is already ${beat.action === 'check' ? 'ticked' : 'clear'}`);
    return;
  }

  // Entering a panel that does not hold ImGui's focus costs a click. Raising the
  // macOS window is not enough: focus INSIDE the window is ImGui's own, and the
  // first press on an unfocused panel is spent focusing it while the control
  // still draws its hover highlight — the same picture as a press that worked.
  // aigui's node-editor palette hides its "More..." button behind exactly this.
  //
  // The cure has to land somewhere OTHER than the target. Clicking the target
  // twice would work only when focus was elsewhere; when it was already here the
  // second press undoes the first, and a beat that opens a menu would close it.
  // So this names a harmless control in the same panel, and the target is
  // pressed exactly once either way.
  if (beat.focusFirst) {
    const focus = aimAt({ id: beat.id, action: 'click', selector: beat.focusFirst }, fresh);
    await session.cursor.raise(session.pid);
    await session.cursor.click(focus.point.x, focus.point.y);
    await pause(SETTLE_MS);
    log(`  ${beat.id}: focused "${focus.control.text}" first`);
  }

  // Every press, not just the first. The app can lose focus mid-capture — a
  // notification, a Dock click — and the next click would then be eaten
  // activating the window while the cursor still hovers and the control still
  // highlights, which films as a press that did nothing.
  await session.cursor.raise(session.pid);
  await session.cursor.click(aim.point.x, aim.point.y);
  log(`  ${beat.id}: clicked "${aim.control.text}" at ${Math.round(aim.point.x)},${Math.round(aim.point.y)}`);

  if (beat.action === 'type') {
    // The click above only put the caret in the box. Without this the beat
    // films a cursor landing in an empty field and nothing being written —
    // and, because clicking a text box IS a change ImGui reports, the
    // verification below would pass and call it a success.
    if (!beat.text) {
      throw new Error(`beat "${beat.id}": action "type" requires a "text" field`);
    }
    await session.cursor.type(beat.text);
    log(`  ${beat.id}: typed ${beat.text.length} chars`);
    // Enter submits, matching the browser action's default. `submit: false` is
    // for a box whose content is the point and whose submission is not.
    if (beat.submit !== false) {
      await session.cursor.enter();
      log(`  ${beat.id}: submitted with Enter`);
    }
  }

  if (!expectsChange(beat)) return;

  // Prove it. The pointer arriving is not the app responding, and the
  // difference once cost a complete, confident video of an application nobody
  // touched — hover highlight and all, reported as 0 failed.
  await pause(SETTLE_MS);
  let effect = effectOf(fresh, await session.probe());
  if (!effect.changed) {
    // One retry, because a single dropped click is the common case and a whole
    // re-capture is the alternative.
    log(`  ${beat.id}: nothing happened — pressing once more`);
    await session.cursor.raise(session.pid);
    await session.cursor.click(aim.point.x, aim.point.y);
    await pause(SETTLE_MS);
    effect = effectOf(fresh, await session.probe());
  }
  if (!effect.changed) {
    throw new Error(
      `beat "${beat.id}": pressed "${aim.control.text}" twice and ${effect.how}. `
      + 'The pointer reached it and the control highlighted, so the click is being '
      + 'swallowed rather than missed. If this control genuinely changes nothing on '
      + 'screen, mark the beat verify: false');
  }
  log(`  ${beat.id}: ${effect.how}`);
}

/** How many controls the app is showing, for the "is anything open?" check. */
const countControls = (probe) => ['buttons', 'checkboxes', 'tabs', 'inputs', 'radios', 'selects', 'ports']
  .reduce((n, k) => n + (probe?.[k] || []).length, 0);

/** How long to let ImGui repaint before asking whether anything changed. */
const SETTLE_MS = 350;

/** How often waitFor re-probes. Cheap: the bridge serves a cached snapshot. */
const WAIT_POLL_MS = 400;

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Record the whole beat list.
 *
 * The order is the calibration: the recorder starts while the app is still in
 * the background, and only then is the app raised. That transition is the only
 * thing tying the driver's clock to the picture — see calibrate().
 */
export async function record(profile, opts = {}) {
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const config = { ...(profile.spec?.driver || {}), ...(opts.config || {}) };
  // Whoever is listening on the bridge port IS the application, so the common
  // case needs no pid at all. Being told still wins, for the machine running two
  // builds of the same app.
  let pid = Number(config.pid || process.env.HEROCAP_APP_PID) || null;
  if (!pid) pid = findPid(port(config));
  if (!pid) {
    throw new Error(
      `imgui: nothing is listening on the bridge port (:${port(config)}), so there is no `
      + 'process to film. Start the app with HEROCAP_BRIDGE_PORT set, or name it '
      + 'explicitly with driver.pid / HEROCAP_APP_PID');
  }

  const out = opts.out || profile.work;
  mkdirSync(out, { recursive: true });
  // Recorded as h264 for speed, then handed over as base.webm — the name every
  // later stage reads. See toWebm().
  const capturePath = join(out, 'base.capture.mp4');
  const videoPath = join(out, 'base.webm');
  const beats = opts.only
    ? profile.spec.beats.filter((b) => opts.only.includes(b.id))
    : profile.spec.beats;

  const frame = windowFrame(pid, log);
  log(`▸ filming pid ${pid} at ${frame.w}x${frame.h} (${frame.x},${frame.y})`);

  const cursor = await openCursor(log);
  const session = {
    pid,
    cursor,
    probe: () => probe(null, { config }),
  };

  const rec = startRecording(frame, {
    out: capturePath, fps: profile.spec?.video?.fps || 30, screenWidth: config.screenWidth, log,
  });
  const marks = [];
  const failures = [];
  let raisedAt = null;

  try {
    const lag = await rec.ready();
    log(`  first frame after ${lag.toFixed(2)}s`);
    const began = Date.now();
    const since = () => (Date.now() - began) / 1000;

    // The marker. Raised AFTER the recorder is running so the transition is on
    // camera; calibrate() refuses a recording where it was already frontmost.
    raisedAt = since();
    await cursor.raise(pid);
    await new Promise((r) => setTimeout(r, 600));

    // Start every take from the same place, and PROVE it rather than assuming.
    // A previous capture can leave a menu open, and the first beat's click then
    // CLOSES it instead of opening it — a real state change, so verification
    // passes while the video shows the opposite of what the caption says.
    // Consecutive runs alternated, which reads as flakiness and is not.
    //
    // Verified by item count, because the first version sent Escape and carried
    // on: the key never reached the app, the menu stayed open, and the run was
    // as wrong as before while looking fixed.
    for (let i = 0; i < 3; i += 1) {
      const before = countControls(await session.probe());
      await cursor.dismiss();
      await pause(300);
      const after = countControls(await session.probe());
      if (after >= before) break;
      log(`  dismissed a popup left open (${before} → ${after} controls)`);
    }

    for (const beat of beats) {
      const start = since();
      let error = null;
      log(`▸ ${beat.id}  (${beat.action})`);
      try {
        await act(session, beat, { log });
      } catch (err) {
        // A failed beat does not abort the run — same contract as the browser
        // path, and what makes `--repair` possible.
        error = err.message;
        log(`  ✗ ${beat.id} FAILED: ${error}`);
        failures.push({ id: beat.id, error, offers: offeredControls(await session.probe()) });
      }
      await new Promise((r) => setTimeout(r, Math.round((beat.hold || 3) * 1000)));
      marks.push({ ...timelineFields(beat), start, end: since(), error });
    }
  } finally {
    cursor.close();
    await rec.stop();
  }

  // Now find out when all of that actually happened on screen.
  const fps = profile.spec?.video?.fps || 30;
  const offset = calibrate(sampleActivation(capturePath, fps), raisedAt);
  log(`  calibrated: the picture lags the driver by ${offset.toFixed(2)}s`);
  toWebm(capturePath, videoPath);

  const timeline = {
    video: { ...profile.spec.video, width: frame.w, height: frame.h },
    profile: profile.name,
    driver: 'imgui',
    beats: timelineFrom(marks, offset),
    gaps: [],
    failures: failures.map((f) => ({ ...f, candidates: f.offers.map((o) => o.selector) })),
    offset,
  };
  writeFileSync(join(out, 'timeline.json'), `${JSON.stringify(timeline, null, 2)}\n`);
  log(`✓ base video → ${videoPath}`);
  log(`✓ timeline → ${join(out, 'timeline.json')}`);
  log(`  ${timeline.beats.length} beats, ${failures.length} failed`);
  return timeline;
}

/** The authored fields a later stage can still see. Mirrors capture.mjs. */
const timelineFields = (beat) => ({
  id: beat.id,
  chapter: beat.chapter,
  caption: beat.caption,
  ...(beat.narration !== undefined ? { narration: beat.narration } : {}),
  position: beat.position || 'bottom',
});
