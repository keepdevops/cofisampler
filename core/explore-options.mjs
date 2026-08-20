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

import { otherOptions } from './plan-controls.mjs';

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
    if (!s?.selector || s.disabled) continue;
    for (const option of otherOptions(s)) {
      out.push({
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
  return optionTargets(probe).map((t) => ({
    label: t.text,
    kind: 'option',
    selector: t.selector,
    tag: 'select',
  }));
}

const collectOpenOptions = () => Array.from(document.querySelectorAll('[role="option"]'))
  .map((o) => (o.innerText || o.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim())
  .filter(Boolean);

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
      const options = await page.evaluate(collectOpenOptions);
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
 * Capture later uses actions/interact.mjs; this is the walk, which has no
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
