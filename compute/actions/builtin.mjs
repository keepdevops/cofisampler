// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Actions every application gets for free.
 *
 * These are declarative: the beat carries the selector and the numbers, so a
 * simple walkthrough needs no app-specific JavaScript at all. A profile adds
 * custom actions only for behaviour the DOM cannot express — a deploy
 * handshake, a streamed answer, a drag-to-connect gesture.
 *
 * Contract, identical for built-ins and profile actions:
 *   async (page, ctx) => void
 *   ctx = { beat, cursor, log, pacing, since, gaps, state }
 *
 * Rules (same as the engine's):
 *  - Never swallow a failure. A beat that cannot reach its state throws, and
 *    capture.mjs records it as failed with the reason.
 *  - A missing `selector` on a beat that needs one is a profile bug: say so by
 *    name rather than timing out anonymously.
 */

import { clearCover } from '../pipeline/click-cover.mjs';
import { glideClick, glideTo, showCursor, centerOf } from '../pipeline/cursor.mjs';
import { isSpecific } from '../explore/selector-rank.mjs';
// Every `timeout` in a beats.json is in SECONDS. It used to be milliseconds
// here and seconds everywhere else — see timeoutMs for what that cost.
import { timeoutMs } from '../../data/beats-schema.mjs';
import { interactActions } from './interact.mjs';

const settle = (page, pacing) => page.waitForTimeout(Math.round((pacing?.settle ?? 0.45) * 1000));

/**
 * Where to look for the beat's selector.
 *
 * A page only sees its own document, so an element inside an <iframe> is
 * invisible to `page.locator` — the selector simply never matches. A beat can
 * name the frame it lives in:
 *
 *   { "action": "click", "frame": "iframe#checkout", "selector": "#pay" }
 *
 * `frame` is a selector for the iframe ELEMENT. Nested frames are supported by
 * giving an array, outermost first.
 */
function scopeFor(page, beat) {
  if (!beat.frame) return page;
  const chain = [].concat(beat.frame);
  return chain.reduce((scope, sel) => scope.frameLocator(sel), page);
}

/** The beat's selector, or a loud error naming the beat and the action. */
function needSelector(beat, action) {
  const sel = beat.selector;
  if (!sel) {
    throw new Error(
      `beat "${beat.id}": action "${action}" requires a "selector" field in beats.json`);
  }
  return sel;
}

async function visible(page, sel, beat, timeout = 20000) {
  const loc = scopeFor(page, beat).locator(sel).first();
  try {
    await loc.waitFor({ state: 'visible', timeout });
  } catch (err) {
    const where = beat.frame ? ` inside frame ${[].concat(beat.frame).join(' » ')}` : '';
    throw new Error(`beat "${beat.id}": ${sel}${where} never became visible — ${err.message}`);
  }
  return loc;
}

/**
 * Wait for a control to become clickable, and say plainly when it does not.
 *
 * Playwright already retries a click on a disabled element, but it does so
 * silently until the timeout and then reports "element is not enabled" with no
 * hint of which beat is at fault or what to do. A control that stays disabled is
 * usually a real authoring mistake — the beat clicks something that needs a
 * prior step (fill a field, pick an item) that the walkthrough never performs.
 */
async function clickable(loc, beat, sel, timeout = 5000, log = undefined) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (await loc.isEnabled()) {
      // Enabled is not the same as reachable. An overlay left open by an
      // earlier beat passes every check Playwright makes BEFORE the click and
      // then eats the whole 15s timeout — eleven beats of a Bootstrap tour
      // went missing to one un-dismissed search modal. See compute/pipeline/click-cover.mjs.
      await clearCover(loc.page(), loc, { beat, log });
      return loc;
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `beat "${beat.id}": ${sel} is disabled and stayed disabled for ` +
        `${Math.round(timeout / 1000)}s — clicking it can never succeed.\n` +
        '  Either target a control the app enables on load, or add a beat before ' +
        'this one that satisfies whatever the app is waiting for.');
    }
    await loc.page().waitForTimeout(100);
  }
}

/**
 * The text a click should insist on, or null when the selector already names
 * one element.
 *
 * A `#root > … > nth-child` path is not an id. Beats that only stored `label`
 * (the plan used to drop `text` on anything starting with `#`) still have to
 * click the named button, not whichever child currently occupies that index.
 */
export function clickNeedle(beat = {}) {
  if (beat.text) return beat.text;
  if (beat.label && !isSpecific(beat.selector || '')) return beat.label;
  return null;
}

/**
 * The element a click aims at, or null once the budget is spent.
 *
 * Two strategies, and BOTH are retried. The first is the beat's own selector
 * narrowed by its label; the second is any button carrying that label, for when
 * an nth-child path has gone stale (a toolbar reordered, a tab became `.on`) —
 * explore clicked by label, so capture must too, or Graph films as success and
 * the view never opens.
 *
 * The retrying is the point. `count()` is a snapshot, and a snapshot cannot
 * tell "absent" from "not rendered yet". A tour of Devin reloaded its signup
 * screen between two presses and the frame at the moment of the third shows
 * the heading with a spinner where the buttons go: "Sign up" was reported as
 * "nothing matches button.inline-flex" — a control 200ms from existing. `goto`
 * waits for domcontentloaded and, unless the beat carries a selector, nothing
 * beyond it; an SPA hydrates well after that.
 *
 * A control that is genuinely gone still fails, with the same message, one
 * budget later. That is the trade: five seconds of a capture against a beat
 * that films nothing and takes its dependants down with it.
 */
export async function findTarget(scope, { sel, needle, waitMs = 5000, step = 150 }) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const primary = needle
      ? scope.locator(sel).filter({ hasText: needle }).first()
      : scope.locator(sel).first();
    if (await primary.count() > 0) return primary;
    if (needle) {
      const byLabel = scope.locator('button, [role="button"]').filter({ hasText: needle }).first();
      if (await byLabel.count() > 0) return byLabel;
    }
    const left = deadline - Date.now();
    if (left <= 0) return null;
    await new Promise((r) => { setTimeout(r, Math.min(step, left)); });
  }
}

export const builtinActions = {
  /** Hold on the current view. The simplest beat: let a caption breathe. */
  async hold(page, { beat, pacing }) {
    if (beat.selector) await visible(page, beat.selector, beat);
    if (beat.hideCursor !== false) await showCursor(page, false);
    await settle(page, pacing);
  },

  /** Navigate to a URL (absolute, or relative to the page's origin). */
  async goto(page, { beat, log }) {
    if (!beat.url) throw new Error(`beat "${beat.id}": action "goto" requires a "url" field`);
    await page.goto(new URL(beat.url, page.url()).href,
      { waitUntil: 'domcontentloaded', timeout: timeoutMs(beat.timeout, 45, beat) });
    if (beat.selector) await visible(page, beat.selector, beat, 30000);
    log(`  navigated to ${beat.url}`);
  },

  /** Glide the cursor onto an element and click it. */
  async click(page, { beat, cursor, log }) {
    const sel = needSelector(beat, 'click');
    const scope = scopeFor(page, beat);
    const needle = clickNeedle(beat);
    const loc = await findTarget(scope, {
      sel,
      needle,
      waitMs: timeoutMs(beat.appearTimeout, 5, beat, 'appearTimeout'),
    });
    if (!loc) {
      if (beat.optional) {
        log(`  skipped ${beat.label || sel} — not on this screen`);
        return;
      }
      const where = beat.frame ? ` inside frame ${[].concat(beat.frame).join(' » ')}` : '';
      throw new Error(`beat "${beat.id}": nothing matches ${sel}${where}` +
        (needle ? ` with text "${needle}"` : ''));
    }
    // A menu's opener, planned by compute/plan/plan-disclosure.mjs ahead of a press
    // inside the menu. Open, never toggle: pressing an open one closes the menu
    // the next beat needs.
    if (beat.ensureExpanded && await loc.getAttribute('aria-expanded') === 'true') {
      log(`  ${beat.label || sel} is already open — not pressed`);
      return;
    }
    await clickable(loc, beat, sel, timeoutMs(beat.enableTimeout, 5, beat, 'enableTimeout'), log);
    await glideClick(page, cursor, loc, beat.label || sel, beat.glideMs ?? 650);
    if (beat.expect) await visible(page, beat.expect, beat, timeoutMs(beat.timeout, 20, beat));
    log(`  clicked ${beat.label || sel}`);
  },

  /** Move the cursor onto an element without clicking — for a callout shot. */
  async hover(page, { beat, cursor, pacing }) {
    const sel = needSelector(beat, 'hover');
    const loc = await visible(page, sel, beat);
    const { x, y } = await centerOf(loc, beat.label || sel);
    await glideTo(page, cursor, x + (beat.offsetX || 0), y + (beat.offsetY || 0),
      beat.glideMs ?? 700);
    await settle(page, pacing);
  },

  /** Type into a field at a human pace, optionally submitting with Enter. */
  async type(page, { beat, cursor, pacing, log, state }) {
    const sel = needSelector(beat, 'type');
    if (!beat.text) throw new Error(`beat "${beat.id}": action "type" requires a "text" field`);
    const input = await visible(page, sel, beat, timeoutMs(beat.timeout, 30, beat));
    await glideClick(page, cursor, input, beat.label || sel, 700);

    // What this beat is about to discard. `fill('')` is destructive by
    // construction, so this is a fact about what cofisample DID — not a theory
    // about the application — and it is the only evidence repair-propose.mjs
    // will accept for "this beat destroyed a later one's precondition". In an
    // app whose editor IS the document, typing a placeholder over it empties
    // every screen derived from it, and the beat that then fails is a graph
    // connection three scenes later with nothing to connect.
    const had = (await input.inputValue().catch(() => null))
      ?? (await input.innerText().catch(() => '')) ?? '';
    if (had.trim() && state) {
      (state.overwrote ||= []).push({ id: beat.id, selector: sel, chars: had.trim().length });
      log(`  ${beat.id}: replacing ${had.trim().length} chars already in ${beat.label || sel}`);
    }

    await input.fill('');
    await input.pressSequentially(beat.text, { delay: pacing?.typeDelay ?? 45 });
    log(`  typed ${beat.text.length} chars`);
    if (beat.submit !== false) {
      await settle(page, pacing);
      await input.press(beat.submitKey || 'Enter');
      log(`  submitted with ${beat.submitKey || 'Enter'}`);
    }
  },

  /** Wait for an element to appear. Useful as an explicit gate between beats. */
  async waitFor(page, { beat, log }) {
    const sel = needSelector(beat, 'waitFor');
    await visible(page, sel, beat, timeoutMs(beat.timeout, 30, beat));
    log(`  ${sel} is visible`);
  },

  /** Ease a scrollable container from top to bottom so long content is legible. */
  async scroll(page, { beat, log }) {
    const sel = needSelector(beat, 'scroll');
    const loc = await visible(page, sel, beat);
    // Measure and scroll THROUGH the locator, so a frame-scoped beat operates on
    // the element inside the frame rather than a same-named one in the top page.
    const metrics = await loc.evaluate((el) => (
      { scroll: el.scrollHeight, client: el.clientHeight }
    ));
    const overflow = metrics.scroll - metrics.client;
    if (overflow <= 8) {
      log(`  ${sel} fits on screen — no scroll needed`);
      return;
    }
    const seconds = beat.scrollSeconds ?? 6;
    const steps = beat.scrollSteps ?? 40;
    log(`  scrolling ${sel} over ${seconds}s (${Math.round(overflow)}px)`);
    const wait = Math.max(16, Math.round((seconds * 1000) / steps));
    for (let i = 0; i <= steps; i++) {
      // easeInOutSine: a linear crawl reads as a machine.
      const eased = 0.5 - Math.cos((i / steps) * Math.PI) / 2;
      await loc.evaluate((el, y) => { el.scrollTop = y; }, overflow * eased);
      await page.waitForTimeout(wait);
    }
  },

  /** Click a tab (or any element) matched by its visible text, then confirm. */
  async tabTo(page, { beat, cursor, pacing, log }) {
    const sel = needSelector(beat, 'tabTo');
    if (!beat.text) throw new Error(`beat "${beat.id}": action "tabTo" requires a "text" field`);
    const tab = scopeFor(page, beat).locator(sel).filter({ hasText: beat.text })
      .first();
    if (await tab.count() === 0) {
      throw new Error(`beat "${beat.id}": no ${sel} with text "${beat.text}"`);
    }
    await clickable(tab, beat, sel, timeoutMs(beat.enableTimeout, 5, beat, 'enableTimeout'), log);
    await glideClick(page, cursor, tab, `${beat.text} tab`, beat.glideMs ?? 700);
    if (beat.expect) await visible(page, beat.expect, beat, timeoutMs(beat.timeout, 15, beat));
    log(`  switched to ${beat.text}`);
    await settle(page, pacing);
  },
};

/**
 * Built-ins plus a profile's custom actions, with the profile winning on a name
 * clash so an app can override a built-in it needs to special-case.
 */
// Form controls, graph connections and result-waiting live in their own module
// — builtin.mjs is at its size budget, and those are a different kind of thing:
// navigation and text versus operating an application. Merged here so a profile
// sees one flat action set and `capture` needs no special case.
Object.assign(builtinActions, interactActions);

export function resolveActions(profileActions = {}) {
  return { ...builtinActions, ...profileActions };
}
