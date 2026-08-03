/**
 * Driving the controls that are not buttons — and waiting for what they produce.
 *
 * The built-ins in builtin.mjs cover navigation and text. These cover the rest
 * of how applications are actually operated:
 *
 *   check       tick a checkbox or flip a switch
 *   choose      pick one radio out of a group
 *   selectOption  choose from a <select> or listbox
 *   connect     drag a wire from one graph port to another
 *   awaitResult wait for the application to produce something, then film it
 *
 * ── awaitResult is the important one ──────────────────────────────────────
 *
 * Every other action makes something happen instantly. Real applications do
 * not: you press Launch and a swarm starts thinking, you submit a query and
 * results stream in. A walkthrough that holds for a fixed three seconds after
 * the button press films a spinner and calls it a demo.
 *
 * This waits for the page to actually CHANGE — new matching elements, or text
 * that stopped growing — and only then lets the beat's hold begin. What gets
 * filmed is the result, not the wait for it.
 *
 * Same contract as the built-ins: async (page, ctx), never swallow a failure,
 * name the beat and the field when a profile is wrong.
 */

import { glideTo, centerOf } from '../core/cursor.mjs';

const settle = (page, pacing) => page.waitForTimeout(Math.round((pacing?.settle ?? 0.45) * 1000));

/** Where the beat's selector lives — mirrors builtin.mjs's frame handling. */
function scopeFor(page, beat) {
  if (!beat.frame) return page;
  return [].concat(beat.frame).reduce((scope, sel) => scope.frameLocator(sel), page);
}

function needSelector(beat, action) {
  if (!beat.selector) {
    throw new Error(`beat "${beat.id}": action "${action}" requires a "selector" field in beats.json`);
  }
  return beat.selector;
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

/** Move the visible cursor onto a target before acting, so the video reads. */
async function approach(page, cursor, loc, label) {
  const at = await centerOf(loc, label);
  await glideTo(page, cursor, at.x, at.y);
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
      try {
        await loc.selectOption({ label: String(wanted) });
      } catch {
        await loc.selectOption(String(wanted));   // fall back to matching by value
      }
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
    const from = scope.locator(beat.from).first();
    const to = scope.locator(beat.to).first();
    for (const [loc, which] of [[from, 'from'], [to, 'to']]) {
      try {
        await loc.waitFor({ state: 'visible', timeout: 15000 });
      } catch (err) {
        throw new Error(`beat "${beat.id}": the "${which}" port ${beat[which]} never appeared — ${err.message}`);
      }
    }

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

  /**
   * Wait for the application to produce something.
   *
   * Three ways to know it arrived, tried together:
   *   selector   something matching appeared (or more of it than before)
   *   text       that string turned up anywhere on the page
   *   quiet      the page's text stopped changing for `quiet` seconds
   *
   * The last is the general one, and the reason this works on an application
   * herocap knows nothing about: whatever "done" looks like, it looks like the
   * page settling down. `timeout` bounds it, and a timeout is REPORTED rather
   * than thrown — a result that never came is a fact about the run worth
   * seeing in the video, not a reason to throw the whole capture away.
   */
  async awaitResult(page, { beat, pacing, log }) {
    const timeout = Number(beat.timeout ?? 30) * 1000;
    const quietFor = Number(beat.quiet ?? 1.5) * 1000;
    const scope = scopeFor(page, beat);
    const started = Date.now();

    const before = beat.selector ? await scope.locator(beat.selector).count() : 0;

    if (beat.text) {
      try {
        await page.getByText(beat.text, { exact: false }).first()
          .waitFor({ state: 'visible', timeout });
        log(`  ${beat.id}: "${beat.text}" appeared after ${((Date.now() - started) / 1000).toFixed(1)}s`);
        await settle(page, pacing);
        return;
      } catch {
        log(`  ⚠ ${beat.id}: "${beat.text}" never appeared within ${timeout / 1000}s — filming what is there`);
        return;
      }
    }

    if (beat.selector) {
      try {
        await page.waitForFunction(
          ({ sel, was }) => document.querySelectorAll(sel).length > was,
          { sel: beat.selector, was: before },
          { timeout },
        );
        log(`  ${beat.id}: ${beat.selector} grew past ${before} after `
          + `${((Date.now() - started) / 1000).toFixed(1)}s`);
        await settle(page, pacing);
        return;
      } catch {
        log(`  ⚠ ${beat.id}: nothing new matched ${beat.selector} within ${timeout / 1000}s`);
        return;
      }
    }

    // The general case: wait for the page to stop changing.
    let last = '';
    let stableSince = Date.now();
    while (Date.now() - started < timeout) {
      /* eslint-disable no-await-in-loop */
      const now = await page.evaluate(() => document.body.innerText.length).catch(() => 0);
      if (String(now) !== last) {
        last = String(now);
        stableSince = Date.now();
      } else if (Date.now() - stableSince >= quietFor) {
        log(`  ${beat.id}: settled after ${((Date.now() - started) / 1000).toFixed(1)}s`);
        return;
      }
      await page.waitForTimeout(250);
      /* eslint-enable no-await-in-loop */
    }
    log(`  ⚠ ${beat.id}: still changing after ${timeout / 1000}s — filming it as it is`);
  },
};
