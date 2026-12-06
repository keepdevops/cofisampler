// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What may be drawn over the probe screenshot, and what each box is called.
 *
 * The shot is the VIEWPORT (compute/explore/probe.mjs takes `page.screenshot()` with no
 * fullPage), while `rect` is `getBoundingClientRect()` on every control the
 * probe found — including everything below the fold. Nothing reconciled the
 * two, and `.shotwrap` has no overflow, so a long page's boxes painted down
 * over the dialog form underneath the picture.
 *
 *   node --test web/hotspots.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawable, hotLabel, hotTitle, hiddenCounts, hiddenNote, roomForLabel } from './hotspots.js';

const VIEW = { width: 1600, height: 900 };
const at = (x, y, w = 100, h = 30) => ({ x, y, w, h });

test('a control below the fold has no picture under it and is not drawn', () => {
  assert.equal(drawable(at(40, 1300), VIEW), false);
  assert.equal(drawable(at(40, 900), VIEW), false);
});

test('a control off the shot sideways is not drawn either', () => {
  assert.equal(drawable(at(1600, 40), VIEW), false);
  assert.equal(drawable(at(-140, 40), VIEW), false);
});

// Straddlers stay: half a button at the bottom edge IS in the picture, and the
// wrapper clips the overhang. Dropping them would hide a control the operator
// can plainly see in the shot.
test('a control straddling the fold is drawn, and the wrapper clips it', () => {
  assert.equal(drawable(at(40, 880), VIEW), true);
  assert.equal(drawable(at(-20, 40), VIEW), true);
});

test('a control in the shot is drawn', () => {
  assert.equal(drawable(at(40, 40), VIEW), true);
});

test('a hairline decoy is not worth a box', () => {
  assert.equal(drawable(at(40, 40, 100, 1), VIEW), false);
  assert.equal(drawable(at(40, 40, 2, 30), VIEW), false);
});

test('a missing rect is not drawn rather than drawn at the origin', () => {
  assert.equal(drawable(null, VIEW), false);
  assert.equal(drawable(undefined, VIEW), false);
});

test('a viewport the probe did not report falls back to the probe default', () => {
  assert.equal(drawable(at(40, 1300), null), false);
  assert.equal(drawable(at(40, 40), null), true);
});

test('a box is called what the control says', () => {
  assert.equal(hotLabel({ text: 'Deploy', selector: 'button.btn' }), 'Deploy');
});

// A landmark's innerText is the whole section, so it is not the label; a
// chevron has no text at all. Both used to fall through to `selector`, which
// on a docs page is a nth-child chain wider than the dialog.
test('an untexted control falls back to its aria-label, then its tag — never a selector', () => {
  assert.equal(hotLabel({ ariaLabel: 'Next page', tag: 'a', selector: 'div > a:nth-child(4)' }),
    'Next page');
  assert.equal(hotLabel({ tag: 'main', selector: 'div div:nth-child(4) > main:nth-child(2)' }),
    'main');
  assert.equal(hotLabel({ selector: 'div div:nth-child(4) > main:nth-child(2)' }), '?');
});

test('a long label is cut short — the box is 10px type over a screenshot', () => {
  assert.equal(hotLabel({ text: 'x'.repeat(60) }).length, 24);
});

// The full selector is still one hover away: it is what the operator needs when
// a beat cannot be anchored, and it never fitted on the picture.
test('the tooltip keeps the whole selector, and says when a control is dead', () => {
  assert.equal(hotTitle('buttons', { selector: 'button.btn-primary', tag: 'button' }),
    'buttons: button.btn-primary');
  assert.equal(hotTitle('buttons', { tag: 'button' }), 'buttons: button');
  assert.match(hotTitle('buttons', { selector: 'button.x', disabled: true }),
    /disabled — not clickable/);
});

// ── What the summary line owes the operator ────────────────────────────────
//
// The header counts what the PROBE found; the boxes show what fits in a
// viewport screenshot. On a docs page those are 53 and 19. Two numbers that
// disagree with nothing between them read as the picker having missed things.

const PROBE = {
  viewport: VIEW,
  buttons: [
    { rect: at(40, 40) },        // drawn
    { rect: at(40, 1300) },      // below the fold
    { rect: at(40, 1400) },      // below the fold
    { rect: at(40, 40, 100, 1) },// hairline decoy
    { },                         // no geometry at all
  ],
  landmarks: [{ rect: at(0, 0, 1600, 4000) }],  // straddles: drawn
};

test('the ones with no picture under them are counted, by reason', () => {
  assert.deepEqual(hiddenCounts(PROBE, ['buttons', 'landmarks']), { offshot: 3, tiny: 1 });
});

test('a probe that fits entirely in the shot owes no note', () => {
  assert.deepEqual(hiddenCounts({ viewport: VIEW, buttons: [{ rect: at(40, 40) }] }, ['buttons']),
    { offshot: 0, tiny: 0 });
  assert.equal(hiddenNote({ offshot: 0, tiny: 0 }), '');
});

test('the note says what is missing and why, and only the halves that apply', () => {
  assert.equal(hiddenNote({ offshot: 30, tiny: 4 }),
    ' — 30 outside the screenshot, 4 too small to box');
  assert.equal(hiddenNote({ offshot: 30, tiny: 0 }), ' — 30 outside the screenshot');
  assert.equal(hiddenNote({ offshot: 0, tiny: 4 }), ' — 4 too small to box');
});

// ── Labels on a dense strip ────────────────────────────────────────────────
//
// A navbar's controls are ~30px wide and their labels are drawn INSIDE the box
// when they sit at the top of the shot (above it, the wrapper clips them away).
// On a tight row that means the annotation covers the thing it names.

test('a box too narrow to hold its label goes without one', () => {
  assert.equal(roomForLabel(30), false);
  assert.equal(roomForLabel(120), true);
});
