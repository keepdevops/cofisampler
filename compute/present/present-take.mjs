// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The browser side of a take: the fullscreen page, and what the presenter did to it.
 *
 * Split out of present.mjs because this is the part with a person in the loop —
 * start, restart, finish, abandon — and its whole job is to reduce four page
 * callbacks to one answer about what was recorded, which is testable without a
 * camera in a way that the rest of `present` is not.
 */

import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { resolveExecutable } from '../pipeline/browser.mjs';
import { BEEP_SECONDS } from './camera.mjs';
import { presentHtml } from './present-page.mjs';

/**
 * Wire the page's callbacks to the state a take is judged by.
 *
 * `cofisampleStarted` is called once per attempt and the LAST value is the one that
 * counts: a restart leaves the abandoned take earlier in the same raw file, and
 * syncOffset looks for the beep nearest this estimate, so overwriting is exactly
 * what makes the trim land on the take that was kept.
 */
export function bindTake(page, log = () => {}) {
  const state = { startedAt: null, attempts: 0, aborted: null };
  const finished = new Promise((resolve) => {
    page.exposeBinding('cofisampleStarted', (_s, at) => { state.startedAt = at; state.attempts++; });
    page.exposeBinding('cofisampleEnded', (_s, at) => resolve({ endedAt: at }));
    page.exposeBinding('cofisampleAbort', (_s, why) => { state.aborted = why; resolve({}); });
    page.exposeBinding('cofisampleRestart', (_s, n) => log(`  ↻ take ${n} — starting over`));
  });
  return { state, finished };
}

/** Chromium, opened the way a take needs it: fullscreen, autoplaying, file-trusting. */
export async function launchPresenterBrowser() {
  return chromium.launch({
    executablePath: resolveExecutable().path,
    headless: false,
    args: [
      '--start-fullscreen',
      '--autoplay-policy=no-user-gesture-required',
      // The page is a file:// document and the cut it plays is a file:// video.
      // Without this Chromium refuses the video as a cross-origin local resource
      // and the take aborts with "the video could not be decoded".
      '--allow-file-access-from-files',
      '--hide-scrollbars',
      '--disable-extensions',
      '--disable-features=TranslateUI,MediaRouter',
    ],
  });
}

/**
 * Play the cut and wait for the presenter to be done with it.
 *
 * @param opts { page, video, pagePath, countdown, takes, prompter, guardMs, log }
 * @returns { startedAt, attempts, aborted }
 */
export async function runTake(opts) {
  const log = opts.log || (() => {});
  const { state, finished } = bindTake(opts.page, log);

  // Wait for every permitted attempt, plus slack, then give up rather than hang
  // a terminal forever on a page that silently stopped. The timer is cleared on
  // the way out — an uncleared one holds the event loop open for the whole
  // budget after a take that finished in seconds.
  let timer = null;
  const guard = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ timeout: true }), opts.guardMs);
  });

  // Written to disk and navigated to, rather than handed to setContent.
  // setContent leaves the page on about:blank, and Chromium will not let an
  // about:blank document load a file:// video — the take then aborts with "the
  // video could not be decoded" before anyone has said a word.
  writeFileSync(opts.pagePath, presentHtml(pathToFileURL(opts.video).href, {
    countdown: opts.countdown,
    beepSeconds: BEEP_SECONDS,
    takes: opts.takes,
    prompter: opts.prompter,
  }));

  try {
    await opts.page.goto(pathToFileURL(opts.pagePath).href, { waitUntil: 'load' });
    const result = await Promise.race([finished, guard]);
    if (result.timeout) state.aborted = state.aborted || 'the page stopped responding';
  } finally {
    clearTimeout(timer);
  }
  return state;
}
