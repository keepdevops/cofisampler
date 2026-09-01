/**
 * Stage 1 of the cofisample pipeline: record a REAL application UI.
 *
 *   cofisample capture --profile <dir> [--url ...] [--out work] [--only id,id]
 *
 * Produces, in the work directory:
 *   base.webm      — smooth screen recording of the whole run (Chromium's own)
 *   timeline.json  — per-beat { start, end } seconds + measured highlight boxes,
 *                    plus `gaps`: stretches worth cutting (see degap.mjs)
 *
 * timeline.json is what overlay.mjs anchors its callouts to, and what the player
 * turns into chapter markers. Nothing downstream re-derives timing.
 *
 * Everything application-specific — the URL, the readiness check, the DOM
 * handles, the custom actions — comes from the profile. This file knows only
 * how to run beats and account for the time they took.
 */

import { pageHelpers } from './page-helpers.mjs';
import { writeFileSync, mkdirSync, renameSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { markFailedBeat, markPreroll } from './gaps.mjs';
import { launchRecorder } from './browser.mjs';
import { startApp } from './serve-app.mjs';
import { installCursor } from './cursor.mjs';
import { resolveActions } from '../actions/builtin.mjs';
import { collectCopy } from './evidence.mjs';
import { collectControls } from './probe-controls.mjs';
import { offeredControls } from './repair.mjs';
import { timelineFields } from './beats-schema.mjs';
import { fingerprint, compareFingerprint, hasEvidence } from './fingerprint.mjs';
import { leaveOpenDialog } from './dialog.mjs';
import { isCancel, isCommit } from './refusals.mjs';
import { dismissConsent } from './consent.mjs';
import { assertOpenDoor } from './access.mjs';

/**
 * One recorded beat, as timeline.json holds it: the authored half plus what the
 * run measured.
 *
 * The authored half is `timelineFields` in core/beats-schema.mjs, beside the
 * table that says which fields exist at all. It used to be written out here and
 * AGAIN, shorter, in core/driver/native-capture.mjs — so `presenter: false`
 * worked in a browser recording and did nothing in a native one.
 *
 * @param beat  the authored beat from beats.json
 * @param at    { start, end, box, fromBox, toBox, error } measured during the run
 */
/** The clean-UI hold before the first beat — kept in the cut, see markPreroll. */
const LEADER_MS = 1200;

const roundBox = (box) => box ? {
  x: Math.round(box.x), y: Math.round(box.y),
  width: Math.round(box.width), height: Math.round(box.height),
} : null;

export function timelineBeat(beat, at) {
  return {
    ...timelineFields(beat),
    start: Number(at.start.toFixed(3)),
    end: Number(at.end.toFixed(3)),
    box: roundBox(at.box),
    fromBox: roundBox(at.fromBox),
    toBox: roundBox(at.toBox),
    error: at.error,
  };
}

/**
 * Record one run.
 *
 * @param profile loaded profile (see profile.mjs)
 * @param opts    { url, out, only, keepOpen, log }
 * @returns the timeline that was written
 */
export async function runCapture(profile, opts = {}) {
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const { video, pacing } = profile.spec;
  const url = opts.url || video.url;
  const out = opts.out || profile.work;

  const beats = opts.only
    ? profile.spec.beats.filter((b) => opts.only.includes(b.id))
    : profile.spec.beats;
  if (beats.length === 0) {
    throw new Error(`--only matched no beats (${opts.only})`);
  }

  const actions = resolveActions(profile.actions);
  // Fail before opening a browser: an unknown action is a beats.json typo, and
  // finding out 40s into a recording wastes the whole run.
  const unknown = [...new Set(beats.map((b) => b.action))].filter((a) => !actions[a]);
  if (unknown.length > 0) {
    throw new Error(
      `cofisample: unknown action(s) ${unknown.join(', ')} in ${profile.beatsPath}. ` +
      `Available: ${Object.keys(actions).sort().join(', ')}`);
  }

  mkdirSync(out, { recursive: true });

  // Bring the app up, if this profile knows how — before preflight, which is
  // allowed to talk to it. `--no-serve` attaches to whatever is already running,
  // which is the loop while writing beats: leave the dev server up, re-capture.
  const app = await startApp(opts.serve === false ? null : profile.serve, { log });

  // The profile decides what "the app is ready to film" means. Throwing here
  // aborts before any recording — a blank video is worse than an error.
  if (profile.preflight) await profile.preflight({ url, log });

  // The url goes in because launchRecorder navigates before the first beat, and
  // its fallback is the web UI's own port — a profile filmed without it records
  // cofisample's dashboard instead of the application under test.
  // Launched inside a guard because the try/finally that owns the rest of this
  // function starts below it: a browser that fails to start would otherwise
  // leave the app we just spawned holding its port, for the next run to "reuse".
  let recorder;
  try {
    recorder = await launchRecorder(
    video, out, log, { storageState: profile.storageState, url },
    );
  } catch (err) {
    await app.stop();
    throw err;
  }
  const { browser, context, page, startedAt } = recorder;

  // `gaps` collects unwatchable stretches (a beat that had to wait on the app,
  // not on anything worth watching) as { from, to, reason } in recording
  // seconds. degap.mjs cuts them and re-times every beat, so no action here has
  // to shorten a wait for the sake of the edit.
  const timeline = { video, profile: profile.name, beats: [], gaps: [], failures: [] };
  const cursor = { x: video.width / 2, y: video.height / 2 };
  const since = () => (Date.now() - startedAt) / 1000;
  // Scratch shared across beats, for a handoff one beat sets up for a later one
  // — e.g. arming a response watcher BEFORE the click that triggers it.
  const state = {};

  // Write the timeline after EVERY beat, not only at the end. A capture is a
  // multi-minute process; if it is killed (a signal, a closed terminal, an
  // OS sleep) a finally-only write loses the whole run — the recording survives
  // as an unnamed file with no beat timings, which is unusable. Rewriting a few
  // KB per beat is nothing against re-shooting.
  const timelinePath = join(out, 'timeline.json');
  const flush = () => {
    try {
      writeFileSync(timelinePath, `${JSON.stringify(timeline, null, 2)}\n`);
    } catch (err) {
      log(`  ⚠ could not write ${timelinePath}: ${err.message}`);
    }
  };

  try {
    log(`▸ loading ${url}`);
    // The response is kept for its status: a 403 is the clearest signal a site
    // is refusing us, and it is only readable here.
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    // Before the ready check: a consent wall can cover the very element the
    // ready selector is waiting on, and a 30s timeout there reads like a broken
    // selector rather than a cookie banner. Outside the beat system on purpose —
    // see core/consent.mjs; the allowlist would refuse "Accept all cookies" and
    // then every frame would film through the wall.
    if (profile.kind === 'third-party') {
      await dismissConsent(page, log);
      // After the consent dismissal and before the ready wait — see
      // core/access.mjs for why both ends of that window matter. It THROWS: a
      // captcha captures perfectly, and forty seconds of "Are you a human?" is
      // the same class of silent success render.sh refuses a stale cut for.
      await assertOpenDoor(page, { response, url });
    }
    if (profile.ready) {
      await page.locator(profile.ready).first()
        .waitFor({ state: 'visible', timeout: 30000 });
    }
    // Is this the application the profile was built for? Two apps in one
    // repository can share a port, and the wrong one runs every beat perfectly
    // — a complete, confident recording of something nobody asked for. Checked
    // here rather than in doctor because doctor is deliberately browser-free
    // and this needs a rendered page; throwing now costs a few seconds of
    // discarded video instead of the whole take.
    if (profile.fingerprint) {
      // Wait for the page to say something about itself before judging it. The
      // ready selector can be visible while the tabs and document.title are
      // still to come, and an empty page reads as "no evidence" — which let the
      // wrong application through the first time this shipped.
      let seen = null;
      for (let i = 0; i < 10; i += 1) {
        seen = fingerprint({ copy: await page.evaluate(collectCopy, pageHelpers()), ready: profile.ready });
        if (hasEvidence(seen)) break;
        await page.waitForTimeout(300);
      }
      if (!hasEvidence(seen)) {
        // Say so rather than pass quietly: "I could not check" and "I checked
        // and it was fine" must never look the same in the log.
        log('  ⚠ the page says nothing about itself yet — cannot confirm this is the right app');
      } else {
        const verdict = compareFingerprint(profile.fingerprint, seen);
        for (const w of verdict.warnings) log(`  ⚠ ${w}`);
        // No "cofisample:" prefix — cli.mjs adds one, and two reads like a bug in
        // the tool rather than a problem with the run.
        if (verdict.refuse) throw new Error(verdict.reason);
      }
    }

    if (profile.assertSelectors) await profile.assertSelectors(page, log);
    await installCursor(page);
    // Leader: a beat of clean UI before anything moves, so the encoded video
    // never opens on a half-painted frame.
    await page.waitForTimeout(LEADER_MS);

    // Everything before this point — launch, load, settle — is on film and
    // belongs to no beat, which is why no beat ever marked it. The leader above
    // is kept; the load in front of it is not.
    markPreroll(timeline.gaps, { until: since(), leader: LEADER_MS / 1000, log });

    for (let i = 0; i < beats.length; i++) {
      const beat = beats[i];
      const start = since();
      let error = null;
      log(`▸ ${beat.id}  (${beat.action})`);
      try {
        await actions[beat.action](page, {
          beat, cursor, log, pacing, since, gaps: timeline.gaps, state,
        });
      } catch (err) {
        // A failed beat does not abort the run: the rest of the flow is still
        // worth filming, and the failure is recorded so it cannot pass silently.
        error = err.message;
        log(`  ✗ ${beat.id} FAILED: ${error}`);
        // What the page was offering AT THIS MOMENT. It cannot be recovered
        // afterwards: a later probe sees a different screen, and the control
        // this beat wanted only exists on the tab that was open when it failed.
        // core/repair.mjs will accept a new selector only from this list, which
        // is what stops a repair inventing a plausible one that matches nothing.
        let offers = [];
        try {
          offers = offeredControls(await page.evaluate(collectControls, 8));
        } catch (probeErr) {
          log(`  ⚠ could not read what the page offers: ${probeErr.message}`);
        }
        // `candidates` is the whitelist applyRepair checks against; `offers` is
        // the same evidence with each control's name, which is what a proposal
        // needs to know WHICH of them this beat meant.
        timeline.failures.push({
          id: beat.id, error, offers, candidates: offers.map((o) => o.selector),
        });
        // The film it burned. A beat that cannot find its control waits out the
        // full locator timeout with the picture rolling, and that stretch is the
        // definition of dead air: nothing on screen changed while it waited.
        // Marked, not shortened — degap cuts it and re-times every later beat.
        markFailedBeat(timeline.gaps, { from: start, to: since(), id: beat.id, log });
      }

      // OUTSIDE the catch, matching core/driver/native-capture.mjs. A failed beat
      // still occupies film: the recording keeps rolling either way, so holding
      // only on success gave a failed beat a near-zero slot in the timeline while
      // the picture sat there for its full length. Every later stage reads the
      // timeline, so the captions after it drifted out of sync with the video.
      await page.waitForTimeout(Math.round((beat.hold || 3) * 1000));

      // Form-opener clicks leave the overlay up for the hold (that is the shot).
      // Dismiss afterwards unless the next beat is already Cancel or Save.
      const nextLabel = beats[i + 1]?.text || beats[i + 1]?.label || '';
      if (!(isCancel(nextLabel) || isCommit(nextLabel))) {
        await leaveOpenDialog(page, { beat, cursor, log });
      }

      // Measure the highlight target IN ITS FINAL STATE, after the action ran —
      // this is what overlay.mjs draws its ring around.
      let box = null;
      if (beat.highlight) {
        try {
          const loc = page.locator(beat.highlight).first();
          if (await loc.count() > 0) box = await loc.boundingBox();
          if (!box) log(`  ⚠ highlight ${beat.highlight} not measurable — ring skipped`);
        } catch (err) {
          log(`  ⚠ highlight ${beat.highlight} failed to measure: ${err.message}`);
        }
      }

      // Same idea for a graph connection: measure both ports so overlay.mjs can
      // draw the edge between them, on top of whatever wire the app itself drew
      // while the drag ran.
      let fromBox = null;
      let toBox = null;
      if (beat.from && beat.to) {
        try {
          const fLoc = page.locator(beat.from).first();
          const tLoc = page.locator(beat.to).first();
          if (await fLoc.count() > 0) fromBox = await fLoc.boundingBox();
          if (await tLoc.count() > 0) toBox = await tLoc.boundingBox();
          if (!fromBox || !toBox) log(`  ⚠ connect ${beat.from} → ${beat.to} not fully measurable — edge skipped`);
        } catch (err) {
          log(`  ⚠ connect endpoints failed to measure: ${err.message}`);
        }
      }

      timeline.beats.push(timelineBeat(beat, { start, end: since(), box, fromBox, toBox, error }));
      flush();
    }

    timeline.duration = Number(since().toFixed(3));
    // Beats that discarded content already on screen. `state` has been passed to
    // every action since the beginning and written by nothing; this is the first
    // thing that needs it, and repair-propose.mjs is the only reader — see
    // destroyedBy() there for why an observation beats an inference.
    if (state.overwrote?.length) timeline.overwrote = state.overwrote;
    if (opts.keepOpen) {
      log('▸ --keep-open: leaving the browser up. Ctrl-C to finish and write the video.');
      await page.waitForTimeout(600000);
    }
  } finally {
    // The video file is only finalized on context.close(); path() resolves after.
    const vid = page.video();
    await context.close();
    await browser.close();
    // Stopped here, not after the file shuffling below: a failed capture must
    // not leave a server holding the port that the next run would then "reuse".
    await app.stop();

    if (vid) {
      const raw = await vid.path();
      const dest = join(out, 'base.webm');
      // Put the new recording in place FIRST, then rotate the old one. Renaming
      // dest → .prev up front leaves a window where an interrupted run has no
      // base.webm at all; doing it in this order means the worst case is a
      // stale .prev, never a missing base.
      const staged = `${dest}.new`;
      renameSync(raw, staged);
      if (existsSync(dest)) renameSync(dest, `${dest}.prev`);
      renameSync(staged, dest);
      log(`✓ base video → ${dest}`);
    } else {
      log('⚠ no video was recorded — recordVideo did not attach to the page');
    }

    flush();
    log(`✓ timeline → ${timelinePath}`);
    log(`  ${timeline.beats.length} beats, ${timeline.duration ?? '?'}s, ` +
        `${timeline.failures.length} failed`);
    if (timeline.gaps.length > 0) {
      const dead = timeline.gaps.reduce((a, g) => a + (g.to - g.from), 0);
      log(`  ${timeline.gaps.length} dead-air gap(s), ${dead.toFixed(1)}s total ` +
          '— run: cofisample degap  (before overlay)');
    }
    if (timeline.failures.length > 0) {
      log('  failed beats: ' + timeline.failures.map((f) => f.id).join(', '));
    }
  }

  return timeline;
}

/**
 * Last word of a `build` that encoded anyway after a beat failed on camera.
 *
 * Overlay, narrate and render still run — the video is in dist/ — but the
 * process exits 1 so a missing scene is not a clean run. Without this, the last
 * lines were render.sh's "preview: cofisample serve" plus the manifest tick, and
 * the UI's "exited 1" looked like the player had failed to start.
 */
export function reportUncleanBuild(log, failures) {
  const ids = (failures || []).map((f) => f.id || f).filter(Boolean);
  if (ids.length) {
    log(`✗ ${ids.length} beat(s) missed on camera: ${ids.join(', ')}`);
    log('  dist/ has the video anyway. Exit 1 is those missing scenes, not cofisample serve.');
    return;
  }
  log('✗ the run is not clean (a beat never worked). dist/ has the video anyway.');
}
