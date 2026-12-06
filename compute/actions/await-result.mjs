// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * awaitResult — wait for the application to produce something, then film it.
 *
 * Every other action makes something happen instantly. Real applications do
 * not: you press Launch and a swarm starts thinking, you submit a query and
 * results stream in. A walkthrough that holds for a fixed three seconds after
 * the button press films a spinner and calls it a demo.
 *
 * Its own module because it is the action with a second job — deciding which
 * part of the wait was worth recording, and handing the rest to degap.
 */

import { scopeFor, settle } from './dom.mjs';
import { timeoutMs } from '../../data/beats-schema.mjs';

/**
 * Four ways to know the result arrived:
 *   selector   something matching appeared (or more of it than before)
 *   text       that string turned up anywhere on the page
 *   gone       a spinner (or other placeholder) was seen, then left
 *   quiet      the page's text stopped changing for `quiet` seconds
 *
 * `gone` is for the typing dots / "Starting servers" bar: those stay on screen
 * with a STABLE innerText length, so `quiet` treats them as the result. The
 * real answer is that node disappearing (or, after it, a quiet stretch of
 * streaming tokens).
 *
 * The last is the general one, and the reason this works on an application
 * cofisample knows nothing about: whatever "done" looks like, it looks like the
 * page settling down. `timeout` bounds it, and a timeout is REPORTED rather
 * than thrown — a result that never came is a fact about the run worth seeing
 * in the video, not a reason to throw the whole capture away.
 */
export async function awaitResult(page, { beat, pacing, log, since, gaps }) {
  const timeout = timeoutMs(beat.timeout, 30, beat);
  const quietFor = Number(beat.quiet ?? 1.5) * 1000;
  const scope = scopeFor(page, beat);
  const started = Date.now();
  const markWait = waitMarker(beat, since, gaps, log);

  const before = beat.selector ? await scope.locator(beat.selector).count() : 0;
  // Said up front, because the alternative is finding out at the timeout. This
  // beat waits for MORE than what is already there, and when the app answers
  // faster than the previous beat's hold, everything it was going to produce is
  // on screen before the wait begins — a beat that can then only ever time out.
  if (before > 0) {
    log(`  ${beat.id}: ${before} already match ${beat.selector} — waiting for more than that`);
  }

  if (beat.text) {
    try {
      await page.getByText(beat.text, { exact: false }).first()
        .waitFor({ state: 'visible', timeout });
      log(`  ${beat.id}: "${beat.text}" appeared after ${((Date.now() - started) / 1000).toFixed(1)}s`);
      markWait();
      await settle(page, pacing);
      return;
    } catch {
      log(`  ⚠ ${beat.id}: "${beat.text}" never appeared within ${timeout / 1000}s — filming what is there`);
      markWait();
      return;
    }
  }

  if (beat.selector) {
    // Polled from HERE, not with page.waitForFunction. A recording window is
    // never focused — it is driven, not used — and an unfocused window's timers
    // and animation frames are throttled hard, which is where in-page polling
    // lives. This waited out its whole 120s timeout on hotspots that are
    // plainly there in the footage five seconds in, and then reported "nothing
    // new matched" about an element anyone can see. A count over the protocol
    // asks the browser directly and does not care whether the page is running.
    while (Date.now() - started < timeout) {
      /* eslint-disable no-await-in-loop */
      const now = await scope.locator(beat.selector).count().catch(() => before);
      if (now > before) {
        log(`  ${beat.id}: ${beat.selector} grew ${before} → ${now} after `
          + `${((Date.now() - started) / 1000).toFixed(1)}s`);
        markWait();
        await settle(page, pacing);
        return;
      }
      await page.waitForTimeout(250);
      /* eslint-enable no-await-in-loop */
    }
    log(`  ⚠ ${beat.id}: ${beat.selector} never grew past ${before} within ${timeout / 1000}s`);
    markWait();
    return;
  }

  if (beat.gone) {
    await waitForGone(page, beat.gone, {
      timeout, started, log, id: beat.id, scope,
    });
    // Fall through to quiet: streaming text often starts the moment the
    // placeholder leaves, and that stretch is what the hold should film.
  }

  // The general case: wait for the page to stop changing.
  let last = '';
  let stableSince = Date.now();
  while (Date.now() - started < timeout) {
    /* eslint-disable no-await-in-loop */
    const now = await page.evaluate(() => document.body.innerText.length).catch(() => 0);
    if (String(now) !== last) {
      last = String(now);
      stableSince = Date.now();
    } else if (Date.now() - stableSince >= quietFor) {
      log(`  ${beat.id}: settled after ${((Date.now() - started) / 1000).toFixed(1)}s`);
      markWait();
      return;
    }
    await page.waitForTimeout(250);
    /* eslint-enable no-await-in-loop */
  }
  log(`  ⚠ ${beat.id}: still changing after ${timeout / 1000}s — filming it as it is`);
  markWait();
}

/**
 * Wait until `sel` has been visible at least once, then until it is not.
 *
 * If it never appears, give up after `appearMs` rather than the full timeout —
 * a Launch that skipped the progress bar would otherwise sit for two minutes.
 * If it appears and never leaves, wait out `timeout` and film it anyway.
 */
export async function waitForGone(page, sel, {
  timeout, started, log, id, scope, appearMs = 8000, tick = 250,
} = {}) {
  const loc = (scope || page).locator(sel);
  let seen = false;
  const appearBy = started + Math.min(appearMs, timeout);
  while (Date.now() - started < timeout) {
    /* eslint-disable no-await-in-loop */
    const n = await loc.count().catch(() => 0);
    const vis = n > 0 && await loc.first().isVisible().catch(() => false);
    if (vis) seen = true;
    else if (seen) {
      log?.(`  ${id}: ${sel} gone after ${((Date.now() - started) / 1000).toFixed(1)}s`);
      return true;
    } else if (Date.now() >= appearBy) {
      log?.(`  ⚠ ${id}: ${sel} never appeared — continuing`);
      return false;
    }
    await page.waitForTimeout(tick);
    /* eslint-enable no-await-in-loop */
  }
  log?.(`  ⚠ ${id}: ${sel} still visible after ${timeout / 1000}s — filming it`);
  return false;
}

/**
 * Hand degap the stretch this beat spent WAITING, so it can be cut.
 *
 * capture.mjs has offered every action a `gaps` array since the beginning and
 * nothing ever pushed to it, which made `degap` a stage that reliably reported
 * "no dead-air gaps recorded". awaitResult is the action that produces dead air
 * by definition: filming cofisample's own connect dialog, a probe that normally
 * answers in two seconds took forty-five under a live recording, and the cut
 * carried forty-five seconds of an unchanged screen with a caption sitting on
 * it. The result was worth filming; the wait for it never is.
 *
 * Head and tail are kept deliberately. The first second shows the press causing
 * something, and the last half-second shows the result actually arriving — cut
 * flush to both and the video jumps from a click to a finished screen with no
 * cause and effect between them.
 */
export function waitMarker(beat, since, gaps, log) {
  if (typeof since !== 'function' || !Array.isArray(gaps)) return () => {};
  const from = since();
  const head = Number(beat.gapHead ?? 1);
  const tail = Number(beat.gapTail ?? 0.5);
  return () => {
    const to = since() - tail;
    // Below this there is nothing to gain and a cut costs a splice point.
    if (to - (from + head) < 1.5) return;
    gaps.push({ from: from + head, to, reason: `${beat.id}: waiting for the app` });
    log(`  ${beat.id}: ${(to - from - head).toFixed(1)}s of that wait is cuttable`);
  };
}
