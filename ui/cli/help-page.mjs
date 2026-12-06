// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Read the application's own Help page, to say what the product is for.
 *
 * Most applications carry one page written in full sentences about themselves —
 * Help, Docs, Getting Started — and it is the best description of the product
 * that exists anywhere cofisample can reach. Every other source is a fragment: a
 * heading is two words, a tooltip is a clause, a `meta description` is often
 * absent or a slogan from a previous version of the company.
 *
 * ── Read, never filmed ────────────────────────────────────────────────────
 *
 * The help page does not become a screen. A hero video of a product that spends
 * eight seconds on its documentation is a video about the documentation, and the
 * whole point of `plan.mjs` weighting screens is that the filmed ones are the
 * ones that show the product working. So this visits, harvests the words, and
 * goes back to where the tour was — the screens list is untouched.
 *
 * Because of that, the prose it returns is the one piece of evidence a viewer
 * cannot check against the picture, and both writers are told so: it sets the
 * vocabulary and the understanding, and a caption that quotes it would be
 * describing a page the video never shows.
 *
 * ── Opt-in ───────────────────────────────────────────────────────────────
 *
 * Behind `--read-help` because it costs a page load and a settle against
 * someone's running application before the tour has filmed anything.
 */

import { pageHelpers } from '../../compute/explore/page-helpers.mjs';
import { bareLabel } from '../../compute/plan/refusals.mjs';
import { collectCopy } from '../../compute/explore/evidence.mjs';

/**
 * A link that leads to prose about the product.
 *
 * Anchored, for the same reason every pattern in refusals.mjs is: unanchored,
 * `about` matches "About your subscription" and `guide` matches "Style guide for
 * contributors", and the tour spends its one help visit on the wrong page.
 *
 * Matched against `bareLabel()` and not the raw text, also for that file's
 * reason: `/^docs/` never matches "📖 Docs", and a leading icon is the normal
 * way this link is written.
 */
export const HELP_LINK = /^(help|help ?centre|help ?center|docs|documentation|guide|guides|getting started|quick ?start|about|support|manual|tutorial|learn)\b/i;

/**
 * Is this a link to the app's own help?
 *
 * Off-site is allowed and expected — documentation usually lives on another
 * host — but a `mailto:` or a bare `#` is not a page to read.
 */
export function isHelpLink(target = {}) {
  const text = String(target.text ?? '').trim();
  if (!text || !HELP_LINK.test(bareLabel(text))) return false;
  const href = String(target.href ?? '');
  if (/^(mailto:|tel:|javascript:)/i.test(href)) return false;
  return true;
}

/**
 * The best help link among the ones the probe saw, or null.
 *
 * First in DOM order rather than best-scoring: the patterns are already narrow,
 * and an application with both "Docs" and "Support" is served either way. A
 * ranking here would be a second opinion about what documentation means, kept in
 * a different file from HELP_LINK.
 */
export function findHelpLink(probe = {}) {
  const targets = [...(probe.links || []), ...(probe.nav || []), ...(probe.tabs || [])];
  return targets.find(isHelpLink) || null;
}

/**
 * The prose from a help page, as one block of text.
 *
 * Prose only: headings, the lede, the description and the section blurbs. Not
 * the controls, not the nav — this page's buttons are documentation furniture
 * ("On this page", "Was this helpful?") and nothing in the video will press them.
 */
export function helpProse(copy = {}) {
  const parts = [
    copy.description,
    copy.lede,
    ...(copy.h1 || []).slice(0, 1),
    ...(copy.sections || []).map((s) => `${s.heading}: ${s.text}`),
  ];
  const seen = new Set();
  const out = [];
  for (const part of parts) {
    const t = String(part ?? '').replace(/\s+/g, ' ').trim();
    if (!t || t.length < 12) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out.join(' ').slice(0, 1200) || null;
}

/**
 * Go and read it, then come back.
 *
 * @param page    a live page, sitting on the tour's starting screen
 * @param target  a link findHelpLink returned
 * @param o { url, settleMs, log } — `url` is where to return to
 * @returns { from, text } or null when there was nothing worth keeping
 */
export async function readHelp(page, target, o = {}) {
  const log = o.log || (() => {});
  const settleMs = o.settleMs ?? 1500;
  try {
    if (target.href) {
      await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: 20000 });
    } else if (target.selector) {
      await page.click(target.selector, { timeout: 8000 });
    } else {
      return null;
    }
    await page.waitForTimeout(settleMs);
    const copy = await page.evaluate(collectCopy, pageHelpers());
    const text = helpProse(copy);
    if (text) log(`  · read ${target.text} — ${text.length} characters about the product`);
    return text ? { from: target.text, text } : null;
  } catch (err) {
    // A help link that 404s, redirects to a login or opens a new tab must not end
    // the tour. Nothing filmed depends on this, and the run is still a run — the
    // same reason agent-command.mjs refuses to let a failed scaffold end a lap.
    log(`  ⚠ could not read ${target.text || 'the help page'}: ${err.message}`);
    return null;
  } finally {
    // Back to where the tour was, whatever happened. Skipping this on the error
    // path is the subtle version of the bug: exploration would carry on from a
    // documentation site, and every screen after it would be someone else's.
    try {
      if (o.url) {
        await page.goto(o.url, { waitUntil: 'domcontentloaded', timeout: 20000 });
        await page.waitForTimeout(settleMs);
      }
    } catch { /* the caller's next step reports an unreachable app better */ }
  }
}
