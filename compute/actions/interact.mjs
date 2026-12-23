// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Driving the controls that are not buttons.
 *
 * The built-ins in builtin.mjs cover navigation and text. These cover the rest
 * of how applications are actually operated:
 *
 *   check         tick a checkbox or flip a switch
 *   choose        pick one radio out of a group
 *   selectOption  choose from a <select> or listbox
 *   connect       drag a wire from one graph port to another
 *
 * The fifth, `awaitResult`, lives in await-result.mjs and is re-exported from
 * here so a profile still sees one set of actions. It is the important one:
 * every action in THIS file makes something happen instantly, and real
 * applications do not.
 *
 * Same contract as the built-ins: async (page, ctx), never swallow a failure,
 * name the beat and the field when a profile is wrong.
 */

import { glideTo, centerOf } from '../pipeline/cursor.mjs';
import { settle, scopeFor, needSelector, visible, approach } from './dom.mjs';
import { timeoutMs } from '../../data/beats-schema.mjs';
import { awaitResult } from './await-result.mjs';
import { resolveConnectPort } from './connect-port.mjs';

/**
 * Which option of a native <select> a beat means, as a value selectOption can
 * act on. Exact label, then exact value, then a uniquely-contained label.
 *
 * The contained match is last and must be UNIQUE: a decorated label
 * ("demo-app · 0:36, 5 screens") is the common case and a beat has to be able to
 * say the name a person would say, but two matches means the beat is ambiguous
 * and taking the first would quietly film the wrong one.
 *
 * Options are frequently populated by a fetch, so this waits for the list to
 * exist before judging it — otherwise a slow registry reads as "no such option".
 */
export async function optionValue(loc, wanted, timeout) {
  const started = Date.now();
  let opts = [];
  do {
    opts = await loc.evaluate((el) => Array.from(el.options)
      .map((o) => ({ value: o.value, label: (o.label || o.textContent || '').trim() })));
    if (opts.length) break;
    await loc.page().waitForTimeout(150);
  } while (Date.now() - started < timeout);

  const labels = opts.map((o) => o.label);
  const exact = opts.find((o) => o.label === wanted) || opts.find((o) => o.value === wanted);
  if (exact) return { value: exact.value, labels };

  const near = opts.filter((o) => o.label.includes(wanted));
  if (near.length === 1) return { value: near[0].value, labels };
  return { value: null, labels, why: near.length ? `${near.length} options match` : 'no option matches' };
}

export const interactActions = {
  /**
   * Tick a checkbox, or flip a switch.
   *
   * `checked` states the DESIRED end state rather than toggling, so re-running
   * a capture is idempotent — a toggle would leave the second run showing the
   * opposite of the first, and captions that no longer match the picture.
   */
  async check(page, { beat, cursor, pacing, log }) {
    const sel = needSelector(beat, 'check');
    const loc = await visible(page, sel, beat);
    await approach(page, cursor, loc, beat.id);

    const want = beat.checked !== false;
    const isNative = await loc.evaluate((el) => el.tagName === 'INPUT').catch(() => false);
    const now = isNative
      ? await loc.isChecked()
      : (await loc.getAttribute('aria-checked')) === 'true';

    if (now === want) {
      log(`  ${beat.id}: already ${want ? 'checked' : 'unchecked'} — left as it is`);
    } else {
      await loc.click();
      log(`  ${beat.id}: ${want ? 'checked' : 'unchecked'} ${beat.label || sel}`);
    }
    await settle(page, pacing);
  },

  /** Pick one radio. Radios are exclusive, so this only ever turns one ON. */
  async choose(page, { beat, cursor, pacing, log }) {
    const sel = needSelector(beat, 'choose');
    const scope = scopeFor(page, beat);
    // `text` disambiguates within a group, which is how a person describes it:
    // "choose Weekly", not "choose the third radio".
    //
    // But a native <input type="radio"> CONTAINS no text — the words belong to
    // the wrapping <label>. hasText on the input therefore matches nothing, and
    // the beat times out on a radio that is plainly right there. So: try the
    // control, then the label around it, then the bare selector.
    let loc = scope.locator(sel).first();
    if (beat.text) {
      const direct = scope.locator(sel).filter({ hasText: beat.text });
      const viaLabel = scope.locator('label').filter({ hasText: beat.text }).locator(sel);
      if (await direct.count() > 0) loc = direct.first();
      else if (await viaLabel.count() > 0) loc = viaLabel.first();
    }
    try {
      await loc.waitFor({ state: 'visible', timeout: 20000 });
    } catch (err) {
      throw new Error(`beat "${beat.id}": no radio matching ${sel}`
        + `${beat.text ? ` with text "${beat.text}"` : ''} — ${err.message}`);
    }
    await approach(page, cursor, loc, beat.id);
    await loc.click();
    log(`  ${beat.id}: chose ${beat.label || beat.text || sel}`);
    await settle(page, pacing);
  },

  /**
   * Choose from a <select>, or from a listbox/combobox.
   *
   * A native <select> opens an OS menu that no screen recorder can film, so it
   * is set programmatically; a custom listbox is a real DOM menu and is driven
   * by clicking, because that is what looks right on screen.
   */
  async selectOption(page, { beat, cursor, pacing, log }) {
    const sel = needSelector(beat, 'selectOption');
    const loc = await visible(page, sel, beat);
    const wanted = beat.option ?? beat.text;
    if (!wanted) {
      throw new Error(`beat "${beat.id}": action "selectOption" requires an "option" field`);
    }
    await approach(page, cursor, loc, beat.id);

    const native = await loc.evaluate((el) => el.tagName === 'SELECT').catch(() => false);
    if (native) {
      // Resolve the wanted option to a VALUE here rather than handing the string
      // to Playwright and letting it retry: label and value matching are both
      // EXACT, and each miss costs the beat a full 30s timeout while the camera
      // is rolling. Two of those in a row recorded a minute of a select that
      // never changed, and the run reported one failed beat rather than the real
      // fault — the label was decorated ("demo-app · 0:36, 5 screens") and no
      // beat could name it.
      const found = await optionValue(loc, String(wanted), timeoutMs(beat.timeout, 10, beat));
      if (found.value == null) {
        throw new Error(`beat "${beat.id}": ${found.why} in ${sel} for "${wanted}"`
          + ` — options are: ${found.labels.map((l) => JSON.stringify(l)).join(', ') || '(none)'}`);
      }
      await loc.selectOption(found.value);
    } else {
      await loc.click();
      await page.waitForTimeout(250);
      const option = scopeFor(page, beat)
        .locator('[role="option"], li, .option').filter({ hasText: String(wanted) }).first();
      try {
        await option.click({ timeout: 8000 });
      } catch (err) {
        throw new Error(`beat "${beat.id}": no option "${wanted}" appeared after opening ${sel} — ${err.message}`);
      }
    }
    log(`  ${beat.id}: selected "${wanted}"`);
    await settle(page, pacing);
  },

  /**
   * Drag a connection between two graph ports.
   *
   * Node editors listen for pointer events rather than clicks, and they need
   * the intermediate moves — a jump straight from A to B leaves most of them
   * without a drag at all. So this glides, which is also what makes it readable
   * on screen: the wire is drawn while the viewer watches.
   */
  async connect(page, { beat, cursor, pacing, log }) {
    if (!beat.from || !beat.to) {
      throw new Error(`beat "${beat.id}": action "connect" requires "from" and "to" selectors`);
    }
    const scope = scopeFor(page, beat);
    const from = await resolveConnectPort(page, scope, beat, 'from');
    const to = await resolveConnectPort(page, scope, beat, 'to');
    // A port below the fold is still "visible" to Playwright, and a drag to
    // coordinates outside the viewport never lands. Scroll the destination
    // first so both ends can share the frame when the graph is taller than
    // the window — the same reason click-cover scrolls before it hit-tests.
    await to.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
    await from.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});

    const a = await centerOf(from, `${beat.id} from`);
    const b = await centerOf(to, `${beat.id} to`);

    await glideTo(page, cursor, a.x, a.y);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    // Several intermediate points: editors that validate a drop need to have
    // seen the pointer travel, and it films as a wire being drawn.
    const steps = 24;
    for (let i = 1; i <= steps; i++) {
      const x = a.x + ((b.x - a.x) * i) / steps;
      const y = a.y + ((b.y - a.y) * i) / steps;
      await page.mouse.move(x, y);
      await glideTo(page, cursor, x, y, 0);
      await page.waitForTimeout(12);
    }
    await page.mouse.up();
    log(`  ${beat.id}: connected ${beat.fromLabel || beat.from} → ${beat.toLabel || beat.to}`);
    await settle(page, pacing);
  },

  awaitResult,
};
