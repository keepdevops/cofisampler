// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Clearing the stage before the camera rolls.
 *
 * A consent wall is not a beat. It is an overlay that sits on every frame of
 * every shot, and a video of a cookie banner is not a video of a website — so
 * this runs BEFORE the ready check in both capture and probe, and outside the
 * beat system entirely.
 *
 * Outside the beat system is the load-bearing part. `mayOperate` in third-party
 * mode refuses almost everything, and "Accept all cookies" is emphatically not a
 * view-only control — so if this ran as a beat, the allowlist would correctly
 * refuse it and every frame would film through the wall. Stage-clearing is not
 * a press for the camera, so it does not ask. Nothing here calls mayOperate, and
 * nothing here should start to.
 *
 * Reject is preferred to accept. Both clear the overlay, which is all the video
 * needs, and one of them declines tracking on the operator's behalf.
 */

import { pageHelpers } from '../explore/page-helpers.mjs';

/** CMP handles, exact. A known id beats any amount of text matching. */
export const CMP_SELECTORS = [
  '#onetrust-reject-all-handler',
  '#onetrust-accept-btn-handler',
  '.qc-cmp2-summary-buttons button[mode="secondary"]',   // Quantcast
  '#didomi-notice-disagree-button',
  '#didomi-notice-agree-button',
  '#CybotCookiebotDialogBodyButtonDecline',              // Cookiebot
  '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',
  '#truste-consent-required',                            // TrustArc
  '#truste-consent-button',
];

// Anchored, and word-bounded on purpose. `/^accept/` matches "Accepted orders",
// which is a nav link, not a consent button — and the generic pass below looks
// inside fixed full-width bars, which is precisely where a site's own header
// lives. An unanchored or unbounded match here does not fail loudly; it presses
// something on a stranger's site and films the result.
const REJECT = /^(reject|decline|refuse|only necessary|necessary only|essential only|continue without)\b/i;
const ACCEPT = /^(accept|agree|allow|got it|i understand|ok|okay|continue)\b/i;

// How long to let the wall's exit transition finish. Most CMPs fade out; the
// ready check that follows would otherwise race a still-painted overlay.
const SETTLE_AFTER_MS = 500;

/**
 * Which control clears the wall, or null if there is no wall.
 *
 * Pure, so every rule here is testable from plain objects — the same reason
 * refusals.mjs is pure.
 */
export function pickConsent(controls = []) {
  const inDialog = (controls || []).filter((x) => x && x.inDialog && x.selector);
  const byRule = (re) => inDialog.find((x) => re.test(String(x.text || '').trim()));
  // Reject is tried first, not merely preferred in a tie: "Continue without
  // accepting" satisfies both regexes, and the order is what decides it.
  const reject = byRule(REJECT);
  if (reject) return { ...reject, label: reject.text, why: 'declined tracking' };
  const accept = byRule(ACCEPT);
  if (accept) return { ...accept, label: accept.text, why: 'accepted to clear the overlay' };
  return null;
}

/**
 * The in-page collector for the generic pass.
 *
 * Serialised into the browser by page.evaluate, where module scope DOES NOT
 * EXIST — every constant and helper it uses is declared inside it. A
 * module-level `const` referenced from here is a ReferenceError at probe time,
 * which `npm test` will never catch because this body never runs under the test
 * runner.
 *
 * It stamps the candidates it returns with a marker attribute rather than
 * deriving a selector: a consent wall is generated markup, its buttons routinely
 * share a class and carry no id, and this module must not re-litigate the
 * uniqueness problem probe-controls.mjs already solves. Only controls that look
 * like they are inside a wall are stamped, so a page with no banner leaves the
 * probe with a DOM it never touched.
 */
/* c8 ignore start — executes in the page, not under the test runner */
function collectConsentControls({ visibleSrc, deepQuerySrc } = {}) {
  const MARK = 'data-cofisample-consent';
  const DIALOG = '[role="dialog"], dialog, [aria-modal="true"]';
  const CLICKABLE = 'button, a[href], [role="button"], input[type="button"], input[type="submit"]';
  const MAX = 40;

  // Rebuilt from the source that arrived with the arguments — the definition
  // lives in compute/explore/page-helpers.mjs. Eight copies of this had drifted into three
  // variants, two of them missing the aria-hidden guard entirely.
  const visible = new Function(`return (${visibleSrc})`)();
  // Rebuilt the same way; the definition lives in compute/explore/page-helpers.mjs.
  // `document.querySelectorAll` stops at every shadow boundary, and a Bokeh
  // or Panel app puts every widget behind one.
  const deepQueryAll = new Function(`return (${deepQuerySrc})`)();

  // "Inside a wall" is two shapes. The declared one — a dialog role — is what
  // well-built CMPs use. The undeclared one is far more common: a fixed bar or
  // full-screen sheet with no ARIA at all, identifiable only by the fact that it
  // is pinned to the viewport and spans most of its width.
  const inWall = (el) => {
    if (el.closest(DIALOG)) return true;
    let node = el;
    while (node && node !== document.body) {
      const s = getComputedStyle(node);
      if (s.position === 'fixed' || s.position === 'sticky') {
        const r = node.getBoundingClientRect?.() || { width: 0, height: 0, top: 0, left: 0 };
        if (r.width >= window.innerWidth * 0.6 && r.height >= 40) return true;
      }
      node = node.parentElement;
    }
    return false;
  };

  const label = (el) => {
    const raw = (el.innerText || el.value || el.getAttribute('aria-label') || '').trim();
    return raw.split('\n')[0].trim().slice(0, 60);
  };

  const out = [];
  for (const el of deepQueryAll(document, CLICKABLE)) {
    if (out.length >= MAX) break;
    if (!visible(el) || !inWall(el)) continue;
    const text = label(el);
    if (!text) continue;
    const i = out.length;
    el.setAttribute(MARK, String(i));
    out.push({ text, selector: `[${MARK}="${i}"]`, inDialog: true });
  }
  return out;
}
/* c8 ignore stop */

/** Click a selector if it is present and visible. Returns what it clicked. */
async function clickIfThere(page, selector) {
  const loc = page.locator(selector).first();
  if (await loc.count() === 0) return null;
  if (!await loc.isVisible()) return null;
  // A short timeout on purpose: this is a best-effort tidy-up before the real
  // work, and a wall whose button will not accept a click is a fact to report,
  // not eight seconds to spend.
  await loc.click({ timeout: 4000 });
  return selector;
}

/**
 * Dismiss a consent wall if one is up. Returns true if something was clicked.
 *
 * Never throws: a failure here must not lose a capture that would otherwise have
 * worked, because plenty of sites have no wall at all and the wall is not the
 * subject of the video. But it must not be SILENT either — "there was no banner"
 * and "dismissing the banner blew up" are different facts, and a run that
 * confuses them leaves you debugging a ready-selector timeout that was really a
 * click that never landed.
 */
export async function dismissConsent(page, log) {
  const say = typeof log === 'function' ? log : () => {};
  try {
    // Known CMPs first. A vendor's published handle is worth more than any
    // amount of text matching: it is exact, it survives translation into a
    // language none of the regexes above are written in, and each vendor's
    // reject handle is listed ahead of its accept handle.
    for (const selector of CMP_SELECTORS) {
      // eslint-disable-next-line no-await-in-loop
      const hit = await clickIfThere(page, selector);
      if (!hit) continue;
      say(`  · consent: dismissed a known CMP banner (${hit})`);
      await page.waitForTimeout(SETTLE_AFTER_MS);
      return true;
    }

    const controls = await page.evaluate(collectConsentControls, pageHelpers());
    const pick = pickConsent(controls);
    if (!pick) return false;

    await page.locator(pick.selector).first().click({ timeout: 4000 });
    say(`  · consent: clicked "${pick.label}" — ${pick.why}`);
    await page.waitForTimeout(SETTLE_AFTER_MS);
    return true;
  } catch (err) {
    say(`  ⚠ consent: could not check for a cookie wall — ${err.message}`);
    say('    The page may still be covered. If the ready selector then times out,'
      + ' that is the wall, not the selector.');
    return false;
  }
}
