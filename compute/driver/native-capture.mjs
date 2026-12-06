// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Recording a native application, for any native driver.
 *
 * `record` looked driver-specific and is almost entirely not. Reading the ImGui
 * version against what the accessibility driver needs, exactly three things
 * differ: how the process is FOUND, what a probe IS, and the name stamped into
 * the timeline. Everything else — the calibration marker, the popup sweep, the
 * per-beat loop, the failure contract — is identical, and subtle enough that two
 * copies would drift without anyone noticing which one was right.
 *
 * So the shape mirrors native-act.mjs: the logic lives here once, and a driver
 * hands in the three things only it can answer.
 *
 * ── Why record could not just be probe + act ──────────────────────────────
 *
 * Three things happen here that neither of those ever does, and they are the
 * reason the driver contract has a third member at all:
 *
 *  - the cursor is REAL. A browser injects one into the page; a native window
 *    has no page, so avfoundation films the actual macOS pointer.
 *  - the app must be RAISED, and raised on camera. A click on an inactive macOS
 *    window is consumed activating it and never reaches the widget — while the
 *    control still draws its hover highlight, so the frame looks exactly like a
 *    press that landed.
 *  - the clock needs calibrating against its own picture. ffmpeg's -progress
 *    time ran ~2.2s ahead of what was on screen.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openCursor, windowFrame } from './native-session.mjs';
import { startRecording, sampleActivation, sampleTransition, toWebm } from './native-record.mjs';
import { calibrate, timelineFrom } from './native-aim.mjs';
import { nativeAct } from './native-act.mjs';
import { offeredControls } from '../repair/repair.mjs';
// The same authored-field list the browser path uses. It was mirrored here by
// hand and had already drifted: this copy had no `presenter`, so hiding the pip
// worked in a browser recording and silently did nothing in a native one.
import { timelineFields } from '../../data/beats-schema.mjs';

/** How many controls the app is showing, for the "is anything open?" sweep. */
const countControls = (probe) => ['buttons', 'checkboxes', 'tabs', 'inputs', 'radios', 'selects', 'ports']
  .reduce((n, k) => n + (probe?.[k] || []).length, 0);


const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Film the whole beat list and return the timeline.
 *
 * @param spec what only the driver knows:
 *   name        stamped into the timeline, so a later stage can tell which drove
 *   resolvePid  (config) => pid — throws naming the fix when it cannot
 *   probeFor    (config) => () => Promise<probe>
 *   revealFor   optional (pid, log) => (control) => Promise<boolean>
 */
export async function recordNative(profile, opts = {}, spec = {}) {
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const config = { ...(profile.spec?.driver || {}), ...(opts.config || {}) };
  const pid = spec.resolvePid(config);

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
    probe: spec.probeFor(config),
    ...(spec.revealFor ? { reveal: spec.revealFor(pid, log) } : {}),
  };

  const rec = startRecording(frame, {
    out: capturePath, fps: profile.spec?.video?.fps || 30, screenWidth: config.screenWidth, log,
  });
  const marks = [];
  const failures = [];
  const gaps = [];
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
    await pause(600);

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
        // `since` and `gaps` let awaitResult hand its dead waiting to degap,
        // exactly as the browser path's awaitResult does.
        await nativeAct(session, beat, { log, since, gaps });
      } catch (err) {
        // A failed beat does not abort the run — same contract as the browser
        // path, and what makes `--repair` possible.
        error = err.message;
        log(`  ✗ ${beat.id} FAILED: ${error}`);
        failures.push({ id: beat.id, error, offers: offeredControls(await session.probe()) });
      }
      await pause(Math.round((beat.hold || 3) * 1000));
      marks.push({ ...timelineFields(beat), start, end: since(), error });
    }
  } finally {
    cursor.close();
    await rec.stop();
  }

  // Now find out when all of that actually happened on screen.
  const fps = profile.spec?.video?.fps || 30;
  //
  // Two markers, tried in order. The traffic-light test is exact where it
  // applies; it assumes the lights sit at a known offset from the window's
  // CGWindowList bounds, which is true of some apps and not others —
  // Calculator's sampled pixel never turned red at all. The transition test
  // asks only "when did the picture change", which is what calibration
  // actually needs, and needs to know nothing about the window.
  let offset;
  try {
    offset = calibrate(sampleActivation(capturePath, fps), raisedAt);
    log(`  calibrated on the title-bar marker: the picture lags the driver by ${offset.toFixed(2)}s`);
  } catch (precise) {
    offset = calibrate(sampleTransition(capturePath, fps), raisedAt);
    // Said out loud. The fallback is more general and less certain, and someone
    // looking at a video whose captions are slightly out should be able to see
    // from the log which marker produced the number.
    log(`  the title-bar marker could not calibrate (${precise.message.replace(/^native: could not calibrate — /, '')})`);
    log(`  calibrated on the raise transition instead: the picture lags the driver by ${offset.toFixed(2)}s`);
  }
  toWebm(capturePath, videoPath);

  const beatsOut = timelineFrom(marks, offset);
  const timeline = {
    video: { ...profile.spec.video, width: frame.w, height: frame.h },
    profile: profile.name,
    driver: spec.name,
    beats: beatsOut,
    // The browser path records this (capture.mjs) and the native path never
    // did, so every native timeline carried `duration: undefined`. Nothing
    // downstream broke — narrate and render both ffprobe the media instead —
    // but compute/plan/duration.test.mjs reads it, and a third driver would have
    // inherited the same hole. The last beat's end IS the recorded length.
    duration: beatsOut.length ? Number(beatsOut[beatsOut.length - 1].end.toFixed(3)) : 0,
    // The seconds before the raise are not the application: avfoundation films
    // the SCREEN cropped to the window's rect, so until the app comes forward
    // the picture is whatever else was sitting at those coordinates. Every
    // native video therefore opened with two-odd seconds of someone's terminal,
    // and render.sh's poster — a hardcoded 1.6s in, past the browser path's
    // brand plate — landed squarely in it.
    //
    // Recorded as a GAP rather than trimmed here, because dead air to cut is
    // exactly what degap.mjs is for: it removes the span AND re-times every
    // beat onto the shorter cut, which a trim in this file would have to
    // reimplement.
    gaps: [
      ...(offset > 0 ? [{ from: 0, to: Number(offset.toFixed(3)), reason: 'before the app was raised' }] : []),
      // Shifted onto the picture's clock like every beat time, for the same
      // reason: they were measured on the driver's clock.
      ...gaps.map((g) => ({
        from: Number(Math.max(0, g.from + offset).toFixed(3)),
        to: Number(Math.max(0, g.to + offset).toFixed(3)),
        reason: g.reason,
      })),
    ],
    failures: failures.map((f) => ({ ...f, candidates: f.offers.map((o) => o.selector) })),
    offset,
  };
  writeFileSync(join(out, 'timeline.json'), `${JSON.stringify(timeline, null, 2)}\n`);
  // The native drivers do not record effects yet. Said in the file, so
  // `script --from-take` refuses naming the driver rather than "no effects".
  writeFileSync(join(out, 'effects.json'),
    `${JSON.stringify({ driver: 'native', unsupported: true, beats: {} }, null, 2)}\n`);
  log(`✓ base video → ${videoPath}`);
  log(`✓ timeline → ${join(out, 'timeline.json')}`);
  log(`  ${timeline.beats.length} beats, ${failures.length} failed`);
  return timeline;
}
