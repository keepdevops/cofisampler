// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Leave an overlay the last click opened.
 *
 * Edit / Add opens a dialog whose Save and Cancel are not on the screen the
 * planner probed. Capture then clicks the next beat *through* the overlay and
 * every later selector times out. Prefer Cancel so leaving does not rewrite
 * the roster; Save only if Cancel cannot be pressed. Selectors come from the
 * live dialog, not from beats.json.
 */

import { pageHelpers } from '../explore/page-helpers.mjs';
import { pickDialogLeave, isFormOpener } from '../plan/refusals.mjs';
import { glideClick } from './cursor.mjs';

/** Visible buttons in an open dialog, or [] if there is none. */
export function collectDialogButtons({ visibleSrc, deepQuerySrc } = {}) {
  // Rebuilt from the source that arrived with the arguments — the definition
  // lives in compute/explore/page-helpers.mjs. Eight copies of this had drifted into three
  // variants, two of them missing the aria-hidden guard entirely.
  const visible = new Function(`return (${visibleSrc})`)();
  // Rebuilt the same way; the definition lives in compute/explore/page-helpers.mjs.
  // `document.querySelectorAll` stops at every shadow boundary, and a Bokeh
  // or Panel app puts every widget behind one.
  const deepQueryAll = new Function(`return (${deepQuerySrc})`)();
  const roots = deepQueryAll(document, '[role="dialog"], dialog, [aria-modal="true"]')
    .filter(visible);
  if (!roots.length) return [];
  const out = [];
  for (const root of roots) {
    for (const el of deepQueryAll(root, 'button, [role="button"]')) {
      if (!visible(el)) continue;
      out.push({
        text: (el.innerText || '').split('\n')[0].replace(/\s+/g, ' ').trim(),
        disabled: !!(el.disabled || el.getAttribute('aria-disabled') === 'true'),
      });
    }
  }
  return out.filter((b) => b.text);
}

/**
 * After a form-opener's hold, press Cancel (or Save) if a dialog is still up.
 * Capture calls this after the hold so the form is on film. No-op when nothing
 * opened, so ordinary clicks are unchanged.
 */
export async function leaveOpenDialog(page, { beat, cursor, log } = {}) {
  const label = beat?.text || beat?.label || '';
  if (!isFormOpener(label)) return null;
  await page.waitForTimeout(400);
  let buttons = [];
  try {
    buttons = await page.evaluate(collectDialogButtons, pageHelpers());
  } catch {
    return null;
  }
  const hit = pickDialogLeave(buttons);
  if (!hit) return null;
  const loc = page.locator('[role="dialog"] button, dialog button, [aria-modal="true"] button, [role="dialog"] [role="button"]')
    .filter({ hasText: hit.text }).first();
  try {
    if (await loc.count() === 0) return null;
    if (cursor) await glideClick(page, cursor, loc, hit.text, beat?.glideMs ?? 500);
    else await loc.click({ timeout: 4000 });
  } catch {
    return null;
  }
  log?.(`  left dialog via ${hit.text}`);
  return hit;
}
