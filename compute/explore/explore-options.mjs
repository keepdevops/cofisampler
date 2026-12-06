// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Dropdowns as discovery, not just as later beats.
 *
 * collectNav never sees a <select>: it looks for links, tabs and cards. A graph
 * picker is therefore never a walk target, and every graph after the first is
 * dropped as "pressing it changed nothing" because signature() used to ignore
 * the selected value. This module turns a probed select into navigation targets
 * the explorer can walk, and the LLM can choose, with the same refusal rules
 * everything else already uses.
 */

import { pageHelpers } from './page-helpers.mjs';
import { operable } from './descriptor.mjs';
import { otherOptions } from '../plan/plan-controls.mjs';

/** A combobox whose options are not in the DOM until it is opened. */
export function needsHarvest(s) {
  return Boolean(s?.selector) && !(s.options || []).length;
}

/**
 * One target per real option other than the one already showing.
 *
 * `text` is the option to pick (what the capture must replay); `selector` is
 * the picker. Kind is `option` so explore.mjs drives selectOption, not click.
 */
export function optionTargets(probe = {}) {
  const out = [];
  for (const s of probe.selects || []) {
    if (!s?.selector || !operable(s)) continue;
    for (const option of otherOptions(s)) {
      out.push({
        // The SELECT's own descriptor, with the option's label over the top.
        //
        // These targets are synthesised in Node — there is no `<option>`
        // element on the far side of a collector to read — so they were the one
        // producer that never carried the schema, and `mayOperate` judged
        // "$200,000+" on the verb list alone. Inheriting is not a workaround: an
        // option is operated BY its select, so a price band inside a
        // lead-capture form has to be refused for the same reason that form's
        // button is, and only the select knows that.
        ...s,
        kind: 'option',
        selector: s.selector,
        text: option,
        option,
      });
    }
  }
  return out;
}

/** Same options, as controls the navigator may name. */
export function optionControls(probe = {}) {
  // Spread the target, do not rebuild it. Re-listing four keys here threw away
  // the select's descriptor that optionTargets carries, so every option the LLM
  // navigator could choose reached mayOperate incomplete — the same flattening,
  // one function further along.
  return optionTargets(probe).map((t) => ({ ...t, label: t.text, kind: 'option' }));
}

const collectOpenOptions = ({ deepQuerySrc }) => {
  // Rebuilt the same way; the definition lives in compute/explore/page-helpers.mjs. The
  // menu a custom picker opens is frequently inside the widget's own shadow
  // root, where `document.querySelectorAll` cannot see it — and an empty list
  // here is indistinguishable from a picker that did not open.
  const deepQueryAll = new Function(`return (${deepQuerySrc})`)();
  return deepQueryAll(document, '[role="option"]')
    .map((o) => (o.innerText || o.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
};

/**
 * Open empty comboboxes, read the options that appear, close them.
 *
 * Native <select> already carries `el.options`. Custom pickers do not, so a
 * probe that never clicks them reports an empty list and discovery has nowhere
 * to go. Escape (then a body click) is how a person dismisses the menu without
 * choosing — leaving the page on the screen we came to probe.
 */
export async function harvestSelectOptions(page, selects = []) {
  for (const s of selects) {
    if (!needsHarvest(s)) continue;
    try {
      await page.locator(s.selector).first().click({ timeout: 2000 });
      await page.waitForTimeout(200);
      const options = await page.evaluate(collectOpenOptions, pageHelpers());
      if (options.length) s.options = [...new Set(options)].slice(0, 12);
      await page.keyboard.press('Escape').catch(() => {});
      await page.locator('body').click({ position: { x: 2, y: 2 }, timeout: 500 }).catch(() => {});
    } catch {
      // A picker that will not open is not a reason to abandon the probe.
    }
  }
  return selects;
}

/**
 * Choose an option during exploration — native select or custom listbox.
 *
 * Capture later uses compute/actions/interact.mjs; this is the walk, which has no
 * cursor and must not import the action table (circular with the CLI).
 */
export async function pickOption(page, target) {
  const wanted = target.option || target.text;
  const loc = page.locator(target.selector).first();
  await loc.waitFor({ state: 'visible', timeout: 8000 });
  const native = await loc.evaluate((el) => el.tagName === 'SELECT').catch(() => false);
  if (native) {
    await loc.selectOption({ label: wanted }).catch(() => loc.selectOption({ value: wanted }));
    return;
  }
  await loc.click({ timeout: 8000 });
  await page.waitForTimeout(250);
  await page.locator('[role="option"], li, .option')
    .filter({ hasText: String(wanted) }).first()
    .click({ timeout: 8000 });
}
