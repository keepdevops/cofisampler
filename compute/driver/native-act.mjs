// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Drive one beat against a native application.
 *
 * This is ~90% driver-blind: re-probe, aim, raise, click, type, verify by
 * diff. Only the error-message prefixes used to differ between drivers — the
 * logic itself never knew it was ImGui. Extracted so both native drivers
 * (ImGui's bridge and the macOS accessibility tree) call one copy, and so it
 * can finally be unit-tested against a fake session instead of a live cursor
 * and a live bridge.
 */

import { aimAt, effectOf, expectsChange, matches } from './native-aim.mjs';
// The same seconds-to-ms reading every action uses, so `timeout` means one
// thing on the native path and the browser path alike.
import { timeoutMs } from '../../data/beats-schema.mjs';

/**
 * Refuse to click at coordinates that are not on screen.
 *
 * The ImGui bridge reported a FRAME: whatever was not drawn was not in the
 * payload, so an offscreen control could not be aimed at because it did not
 * exist. Accessibility reports the WHOLE TREE — rows scrolled out of a table,
 * controls behind a collapsed disclosure, items of menus that are shut — and
 * their rects are stale. Clicking one operates whatever occupies those
 * coordinates NOW: a successful press of the wrong control, filmed as a win.
 * That is the worst failure this codebase has, so it is refused here.
 *
 * A driver may offer `reveal(control)` to try to bring the control into view.
 * It is optional, and expected to FAIL more often than not: `AXScrollToVisible`
 * is advertised by none of the 660 nodes across three real applications, and
 * succeeded on 1 of 12 elements tried inside real scroll areas. So the useful
 * work here is the refusal and its message, not the recovery.
 *
 * A probe with no `reference` rect (the ImGui path never sets one) skips the
 * check entirely — there is nothing to be outside of.
 */
async function ensureOnScreen(session, beat, aim, probe, log) {
  const bounds = probe?.reference;
  const r = aim.control?.rect;
  // No reference rect, or a control with no rect at all: nothing to be outside
  // of. The ImGui path never sets `reference`, so it is unaffected by all of
  // this — which is the point of leaving the check here rather than in ax.mjs.
  if (!bounds || !r) return;
  const visible = r.x < bounds.x + bounds.w && r.x + r.w > bounds.x
    && r.y < bounds.y + bounds.h && r.y + r.h > bounds.y;
  if (visible) return;

  const revealed = session.reveal ? await session.reveal(aim.control) : false;
  if (revealed) {
    log(`  ${beat.id}: scrolled "${aim.control.text}" into view`);
    return;
  }
  throw new Error(
    `beat "${beat.id}": "${aim.control.text}" is outside the window `
    + `(at ${Math.round(r.x)},${Math.round(r.y)}; the window is `
    + `${Math.round(bounds.w)}x${Math.round(bounds.h)} at ${Math.round(bounds.x)},${Math.round(bounds.y)}) `
    + 'and would not scroll into view, so clicking its coordinates would operate '
    + 'whatever is there instead.\n'
    + '  Anchor the beat to a control that is visible, or arrange for the app to be '
    + 'showing this one before the beat runs.');
}

/** How long to let the app repaint before asking whether anything changed. */
export const SETTLE_MS = 350;

/** How often waitFor re-probes. Cheap: probing a cached snapshot. */
export const WAIT_POLL_MS = 400;

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Drive one beat.
 *
 * `session` carries the live cursor and a way to re-probe: `{pid, cursor,
 * probe()}`. The re-probe per beat is deliberate and is what `aimAt` needs:
 * native rects move, and a stale coordinate clicks whatever has since slid
 * into that spot.
 */
export async function nativeAct(session, beat, ctx = {}) {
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
    const waitMs = timeoutMs(beat.timeout, 30, beat);
    const started = Date.now();
    for (;;) {
      const probe = await session.probe();
      const found = ['buttons', 'checkboxes', 'tabs', 'inputs', 'radios', 'selects', 'ports']
        .some((k) => (probe?.[k] || []).some((c) => matches(c, beat.selector)));
      if (found) {
        log(`  ${beat.id}: ${beat.selector} appeared after ${((Date.now() - started) / 1000).toFixed(1)}s`);
        return;
      }
      if (Date.now() - started >= waitMs) {
        // Loudly, and naming the wait. A waitFor that gave up quietly would hand
        // the next beat an app that is not ready and blame it for the failure.
        throw new Error(
          `beat "${beat.id}": waited ${(waitMs / 1000).toFixed(0)}s for ${beat.selector} `
          + 'and it never appeared');
      }
      await pause(WAIT_POLL_MS);
    }
  }

  // Wait for the app to produce something, then film it.
  //
  // Every other action makes something happen at once; real applications do
  // not. Held for a fixed few seconds after pressing Run, a walkthrough films a
  // spinner and calls it a demo.
  //
  // No selector is the NORMAL case, and the reason this works on an application
  // cofisample has never seen: whatever "done" looks like, it looks like the app
  // settling down. `selector` and `text` narrow it when you do know. The browser
  // path answers the same three questions against the DOM (compute/actions/await-result.mjs);
  // this answers them against the probe, which is the only thing a native app
  // offers — and effectOf already knows how to tell two probes apart.
  //
  // A timeout is REPORTED, never thrown. A result that did not come is a fact
  // about the run worth seeing in the video, not a reason to discard the take.
  if (beat.action === 'awaitResult') {
    const waitMs = timeoutMs(beat.timeout, 30, beat);
    const quietMs = Math.max(0, Number(beat.quiet ?? 1.5)) * 1000;
    const began = Date.now();
    const waitFrom = ctx.since ? ctx.since() : null;
    let prev = await session.probe();
    let stableSince = Date.now();

    for (;;) {
      await pause(WAIT_POLL_MS);
      const now = await session.probe();

      if (beat.selector && ['buttons', 'checkboxes', 'tabs', 'inputs', 'radios', 'selects', 'ports']
        .some((k) => (now[k] || []).some((c) => matches(c, beat.selector)))) {
        log(`  ${beat.id}: ${beat.selector} arrived after ${((Date.now() - began) / 1000).toFixed(1)}s`);
        break;
      }
      if (beat.text && (now.copy?.text || []).some((t) => String(t).includes(beat.text))) {
        log(`  ${beat.id}: "${beat.text}" appeared after ${((Date.now() - began) / 1000).toFixed(1)}s`);
        break;
      }

      if (effectOf(prev, now).changed) stableSince = Date.now();
      prev = now;

      if (!beat.selector && !beat.text && Date.now() - stableSince >= quietMs) {
        log(`  ${beat.id}: the app settled after ${((Date.now() - began) / 1000).toFixed(1)}s`);
        break;
      }
      if (Date.now() - began >= waitMs) {
        log(`  ${beat.id}: nothing arrived in ${(waitMs / 1000).toFixed(0)}s — filming what is there`);
        break;
      }
    }

    // The waiting itself is not worth watching. Handed to degap the way the
    // browser's awaitResult does, rather than trimmed here: degap re-times every
    // beat onto the shorter cut, which this would otherwise have to reimplement.
    if (ctx.gaps && waitFrom != null && ctx.since) {
      const until = ctx.since();
      if (until - waitFrom > 1) {
        ctx.gaps.push({ from: waitFrom, to: until - 0.6, reason: `waiting in ${beat.id}` });
      }
    }
    return;
  }

  const fresh = await session.probe();
  const aim = aimAt(beat, fresh);

  if (!aim) return;                       // a title card operates nothing
  if (aim.skip) {
    log(`  ${beat.id}: "${aim.control.text}" is already ${beat.action === 'check' ? 'ticked' : 'clear'}`);
    return;
  }

  await ensureOnScreen(session, beat, aim, fresh, log);

  // Scroll a region rather than pressing it.
  //
  // plan-screen emits one of these per screen when the app has a scrollable:
  // a region that scrolls shows VOLUME, which a static hold cannot. The browser
  // path scrolls the element; here the shim moves the real pointer over the
  // region and sends line-scroll events, because a scroll event goes to whatever
  // is under the cursor rather than to whatever is focused.
  //
  // Not verified by effectOf afterwards. A scroll legitimately changes no
  // control's identity or state — the same widgets are simply in different
  // places — so demanding a change would fail every scroll beat that worked.
  if (beat.action === 'scroll') {
    if (!session.cursor.scroll) {
      throw new Error(
        `beat "${beat.id}": this driver cannot scroll. Anchor the beat to a control instead, `
        + 'or drop it.');
    }
    const seconds = Math.max(0.5, Number(beat.scrollSeconds ?? 6));
    // The shim paces its own ticks (~40ms each), so the count IS the duration.
    const ticks = Math.max(1, Math.round(seconds * 25));
    await session.cursor.raise(session.pid);
    await session.cursor.scroll(aim.point.x, aim.point.y, -ticks);
    log(`  ${beat.id}: scrolled "${aim.control.text}" for ${seconds}s`);
    return;
  }

  // Entering a panel that does not hold the app's focus costs a click. Raising
  // the window is not enough: focus INSIDE the window is the app's own, and the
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
    // and, because clicking a text box IS a change the probe reports, the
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
