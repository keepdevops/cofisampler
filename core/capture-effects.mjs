// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What each state-changing beat did, recorded while it is filmed.
 *
 * The script used to be written before capture, from what the page looked like
 * before anything was pressed — so the narration over "Launch" could only
 * paraphrase the button. This reads the page around every beat that changes
 * state and keeps the difference in work/effects.json, so a writer can say what
 * pressing it actually did.
 *
 * Reads cost wall-clock time on film. Every read is recorded as a gap, which is
 * exactly what degap.mjs exists to cut — so a take is no longer on screen than
 * it was before. Hovers, scrolls and holds change nothing and are never read.
 *
 * A failed read never costs the take: it is logged and stored as { error }.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { diffDigests } from './effect.mjs';

export const EFFECTS_FILE = 'effects.json';
const CHANGES = new Set(['click', 'check', 'choose', 'selectOption', 'connect', 'awaitResult']);

// `type` submits unless told not to (builtin.type presses Enter when
// `submit !== false`), so a type beat is a press unless it says otherwise —
// testing `submit === true` skipped the default case, which is the common one.
export function changesState(beat) {
  return CHANGES.has(beat?.action) || (beat?.action === 'type' && beat.submit !== false);
}

/**
 * Short visible text that is not a heading or a control — a status line, a
 * result block, a row. In-page: handed to page.evaluate with pageHelpers(), so
 * every constant is declared inside and visible()/deepQueryAll arrive as source.
 *
 * Exists because a result is usually plain text. The demo's "Run report" turns
 * `<div id="out">Ready.</div>` into "Report generated for 40 invoices." and the
 * digest (headings, buttons, tabs, nav, lede) saw none of it: the press read as
 * inert and from-take called a working take broken.
 *
 * Structure only, never words: live regions first (the page SAYING this is a
 * result), then leaf blocks outside <main>, then inside it. Outside-main comes
 * before inside because a page with a <main> keeps its content there — rows,
 * often dozens — while a lone line beside it is a status; with main first, a
 * 40-row list fills the cap and the one line that changed is never read.
 * Chrome (nav, header, footer) is excluded as being about the site, not this
 * screen; headings and controls are excluded as the digest already has them.
 *
 * @param {{ visibleSrc?: string, deepQuerySrc?: string }} [helpers]  pageHelpers()
 * @returns {string[]}
 */
export function collectItems({ visibleSrc, deepQuerySrc } = {}) {
  const MAX_ITEMS = 60;
  const MIN_LEN = 2;
  const MAX_LEN = 160;
  const LIVE = '[role="status"], [role="alert"], [aria-live], output';
  const SKIP = 'h1, h2, h3, h4, h5, h6, a, button, input, select, textarea, label, summary, '
    + '[role="button"], [role="link"], [role="tab"], nav, header, footer, [role="navigation"], '
    + 'script, style, noscript, template';
  const visible = new Function(`return (${visibleSrc})`)();
  const deepQueryAll = new Function(`return (${deepQuerySrc})`)();
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const ownText = (el) => clean(Array.from(el.childNodes)
    .filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' '));

  const out = [];
  const take = (el, requireOwn) => {
    if (out.length >= MAX_ITEMS || el.closest(SKIP) || !visible(el)) return;
    if (requireOwn && !ownText(el)) return;
    const t = clean(el.innerText ?? el.textContent);
    if (t.length < MIN_LEN || t.length > MAX_LEN || out.includes(t)) return;
    out.push(t);
  };
  const main = document.querySelector('main, [role="main"]');
  const all = deepQueryAll(document.body, '*');
  for (const el of deepQueryAll(document.body, LIVE)) take(el, false);
  for (const el of all) if (!main || !main.contains(el)) take(el, true);
  if (main) for (const el of all) if (main.contains(el)) take(el, true);
  return out;
}

/**
 * @param {{
 *   read: () => Promise<any>,
 *   wait: (ms: number) => Promise<void>,
 *   settleMs?: number,
 *   since: () => number,
 *   gaps: any[],
 *   log: (m: string) => void,
 *   run: string,
 *   driver?: string,
 * }} o  read = one read of the page; since = seconds into the recording;
 *       gaps = the timeline's gaps array, reads are appended as dead air;
 *       run = the capture's run id, shared with timeline.json
 */
export function createEffectRecorder(o) {
  const settleMs = o.settleMs ?? 450;
  const file = { run: o.run, driver: o.driver || 'cdp', home: null, beats: {} };
  let pending = null;

  const fail = (beat, err) => {
    o.log(`  ⚠ effect for ${beat.id} not recorded: ${err.message}`);
    file.beats[beat.id] = { error: err.message };
  };

  return {
    file,
    async before(beat) {
      pending = null;
      if (!changesState(beat)) return;
      const from = o.since();
      try {
        // Twice, a settle apart: whatever moves on an untouched page is noise
        // (a clock, a spinner) and must not read as this beat's effect.
        const first = await o.read();
        await o.wait(settleMs);
        const second = await o.read();
        if (!file.home) file.home = second;
        pending = { first, second };
      } catch (err) {
        fail(beat, err);
      } finally {
        o.gaps.push({ from, to: o.since(), reason: `effect probe before ${beat.id}` });
      }
    },
    async after(beat) {
      if (!pending) return;
      const from = o.since();
      try {
        const now = await o.read();
        file.beats[beat.id] = {
          effect: diffDigests(pending.second, now, [pending.first, pending.second]),
          digest: now,
        };
      } catch (err) {
        fail(beat, err);
      } finally {
        pending = null;
        o.gaps.push({ from, to: o.since(), reason: `effect probe after ${beat.id}` });
      }
    },
  };
}

/** Written with the timeline after every beat, so a killed take leaves both agreeing. */
export function writeEffects(dir, file, log) {
  try {
    writeFileSync(join(dir, EFFECTS_FILE), `${JSON.stringify(file, null, 2)}\n`);
  } catch (err) {
    log(`  ⚠ could not write ${join(dir, EFFECTS_FILE)}: ${err.message}`);
  }
}
