// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Walk the application, not just its front door.
 *
 * `init` probes one URL in one state, which is why a scaffolded video is always
 * a tour of a single screen. This visits the places the app's own navigation
 * points at — nav links, sidebar entries, tabs — and probes each one, so a
 * planner has real screens to build a video out of.
 *
 * ── What it will and will not press ────────────────────────────────────────
 *
 * It follows LINKS and TABS. It does not press buttons.
 *
 * That is not timidity, it is the only defensible default: this is someone's
 * running application, and a button is where the verbs live. "Delete", "Deploy",
 * "Send", "Run all agents" are all one click from a nav bar, and an explorer
 * that pressed them to see what happened would be a data-loss bug with a video
 * attached. Links and tabs are how an app says "here is another view of your
 * data"; buttons are how it says "do something to it".
 *
 * On top of that, anything whose label reads destructive or terminal is skipped
 * outright — logging the tour out halfway through would end it, and would leave
 * every later screen a login page.
 */

import { chromium } from 'playwright-core';
import { resolveExecutable } from '../pipeline/browser.mjs';
import { probePage, DEFAULT_SETTLE_MS } from './probe.mjs';
import { digestEvidence } from './evidence.mjs';
import { dismissConsent } from '../pipeline/consent.mjs';
import { assertOpenDoor } from '../pipeline/access.mjs';
import { judgeTarget, isAdvance } from './explore-nav.mjs';
import { findHelpLink, readHelp } from '../../ui/cli/help-page.mjs';
import { walkRoute } from './explore-walk.mjs';
import { signature } from './explore-screen.mjs';
import { readNav, walkBreadth } from './explore-breadth.mjs';

// Re-exported: these were this module's surface before the rules moved into
// their own files, and a split should not break anyone's import.
export { judgeTarget, isAdvance };
export { signature, screenName } from './explore-screen.mjs';
export { targetKey, targetQueue, ownStep, routeTo, routeKey, needsReplay, needsHome,
  preferDirected, skipSiblingPicker } from './explore-route.mjs';

export const DEFAULT_MAX_SCREENS = 12;

/**
 * Tour the application.
 *
 * @param url   where to start
 * @param opts  { maxScreens, settleMs, storageState, followButtons, width,
 *                height, log }
 * @returns { screens, skipped } — screens[0] is always the start URL, and each
 *          carries { name, kind, url, selector, probe, digest }
 * @throws if the start URL cannot be reached; anything after that is reported
 *         and skipped, because one dead link should not end the tour.
 */
export async function exploreApp(url, opts = {}) {
  const log = opts.log || (() => {});
  const maxScreens = Math.max(1, Number(opts.maxScreens ?? DEFAULT_MAX_SCREENS));
  const settleMs = opts.settleMs ?? DEFAULT_SETTLE_MS;
  // Labels the person running this has explicitly permitted despite the refusal
  // rules. Never inferred: only the owner of an application knows that pressing
  // "Launch Agent Swarm" is acceptable today.
  const refuse = (opts.refuse || []).map((a) => String(a).trim()).filter(Boolean);
  // Which press policy this walk runs under. Threaded rather than read from a
  // profile here: exploreApp is handed a URL, not a profile, and a walk that
  // silently assumed own-app on someone else's site would press the controls
  // the whole mode exists to leave alone.
  const kind = opts.kind || 'own-app';

  const exe = resolveExecutable();
  const browser = await chromium.launch({ executablePath: exe.path, headless: true });
  const screens = [];
  const skipped = [];
  let tail = [];
  // Prose from the app's own Help page, when --read-help asked for it. Not a
  // screen — evidence the writers reason from. See ui/cli/help-page.mjs.
  let help = null;

  try {
    const ctxOpts = { viewport: { width: opts.width || 1600, height: opts.height || 900 } };
    if (opts.storageState) ctxOpts.storageState = opts.storageState;
    const page = await (await browser.newContext(ctxOpts)).newPage();

    let response = null;
    try {
      response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: opts.timeoutMs || 30000 });
    } catch (err) {
      throw new Error(
        `explore: cannot reach ${url} — ${err.message}\n`
        + '  Is the app running? cofisample films a live UI; there is nothing to tour otherwise.');
    }

    // A tour is where third-party mode is actually entered — `capture` runs much
    // later, at build time — so the door has to be checked HERE too, or a
    // blocked site is toured, scaffolded and reported as a success, and the
    // captcha is only discovered by watching the finished video.
    //
    // Consent first, then the door, in that order and for the same reason
    // capture uses it: a consent wall reads like an interstitial, so judging
    // before dismissal would refuse an ordinary GDPR banner as bot detection.
    // probePage dismisses again a moment later and finds nothing — cheap, and
    // far better than making the door check depend on probePage's internals.
    if (kind === 'third-party') {
      await dismissConsent(page, log);
      await assertOpenDoor(page, { response, url });
    }

    const home = await probePage(page, { ...opts, url, log });
    screens.push({
      name: home.copy?.h1?.[0] || home.copy?.title || 'Home',
      kind: 'home', url, selector: null, probe: home, digest: digestEvidence(home),
    });
    const seen = new Set([signature(home)]);

    // Read the app's own Help page first, when asked to.
    //
    // First for two reasons. What that page says is the vocabulary every later
    // line is written in, and this is the one moment the walk is certainly on the
    // front door — readHelp returns here, and nothing has moved yet. Doing it
    // after the route walk would also skip it entirely under --path-only, which
    // returns before discovery starts.
    //
    // Its own collectNav rather than the one below: that call feeds the queue and
    // ranks by which screens have been visited, so moving it up here would change
    // the order the tour walks in as a side effect of reading documentation.
    //
    // The help page never becomes a screen. See ui/cli/help-page.mjs.
    if (opts.readHelp) {
      const link = findHelpLink({ nav: await readNav(page) });
      if (link) help = await readHelp(page, link, { url, settleMs, log });
      else log('  · --read-help: this app exposes no Help, Docs or About link');
    }

    // What this walk found out about individual controls, in the shape
    // learned.mjs folds. The browser path already DECIDED all three of these —
    // it reports them in `skipped` — it just threw the judgement away, so a
    // second tour of the same app walked into the same dead control.
    const lessons = [];

    // A named route runs first and unconditionally: it is the one thing the
    // person running this has actually told us about their application.
    if (opts.route?.length) {
      const routed = await walkRoute(page, opts.route, {
        settleMs, refuse, kind, seen, log, taken: new Set(screens.map((s) => s.name)),
      });
      screens.push(...routed.found);
      tail = routed.tail;
      if (opts.routeOnly) return { screens, skipped, tail, lessons, help };
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
        await page.waitForTimeout(settleMs);
      } catch (err) {
        // The route's screens and its closing press are already in hand, and
        // are the part the operator asked for. Keep them — this used to return
        // without `tail`, which dropped the route's "Launch" from the video
        // without a word — and say why discovery never ran.
        const why = String(err?.message || err).split('\n')[0];
        log(`  ⚠ could not return to ${url} after the route (${why}) — no further discovery`);
        skipped.push(`discovery after --path — could not return to ${url} (${why})`);
        return { screens, skipped, tail, lessons, help };
      }
    }

    const queue = await walkBreadth(page, {
      url, opts, screens, skipped, lessons, seen, home, settleMs, refuse, kind, maxScreens, log,
    });

    // ── And then, if a model is available, whatever the patterns missed ──────
    // Strictly additive: the pattern pass has already produced a usable tour,
    // and this only spends the screen budget it left over.
    if (opts.useLLM && screens.length < maxScreens) {
      const { walkWithLLM } = await import('./explore-llm.mjs');
      const more = await walkWithLLM(page, {
        startUrl: url,
        budget: maxScreens - screens.length,
        // Everything the pattern pass already pressed. Without this the model
        // spends its whole budget re-suggesting controls that have been tried,
        // and every one comes back "led somewhere already toured".
        tried: queue.tried().map(({ t: x }) => x.text).filter(Boolean),
        refuse,
        kind,
        settleMs,
        seen,
        llm: opts.llm,
        config: opts.llmConfig,
        engines: opts.engines,
        knowledge: opts.knowledge,
        // The screens the pattern pass reached, in order — the prefix a learned
        // flow is matched against, exactly as flowRankBoost uses it above.
        visited: screens.map((s) => s.name).filter(Boolean),
        log,
      });
      screens.push(...more.screens);
      skipped.push(...more.skipped);
    }

    return { screens, skipped, tail, lessons, help };
  } finally {
    await browser.close();
  }
}
