/**
 * Hotspot labels: short enough to read, and never on top of each other.
 *
 *   node --test web/hotspot-labels.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labelText, labelWidth, placeLabels, LABEL_H } from './hotspot-labels.js';

test('a control is named by its own words', () => {
  assert.equal(labelText({ text: 'Deploy', selector: 'button' }), 'Deploy');
});

test('a long name is clipped to something readable', () => {
  const out = labelText({ text: 'Generate the quarterly revenue report now' });
  assert.equal(out.length, 24);
  assert.ok(out.endsWith('…'));
});

test('an unlabelled control shows the last selector segment, not the whole path', () => {
  // Uncapped, this was 61 characters and rendered a 375px streak across the
  // picture — wider than most of the controls it was naming.
  assert.equal(
    labelText({ selector: 'main:nth-child(2) > section:nth-child(1) > input:nth-child(3)' }),
    'input:nth-child(3)');
});

test('a selector with no ancestry is left alone', () => {
  assert.equal(labelText({ selector: '#ask' }), '#ask');
});

test('the tag is the last resort, and nothing at all is null', () => {
  assert.equal(labelText({ tag: 'textarea' }), 'textarea');
  assert.equal(labelText({ text: '   ' }), null);
  assert.equal(labelText(null), null);
});

test('width matches the measured typography', () => {
  // Measured in a headless Chromium against the real .hotlabel rule
  // (10px/1.4 var(--mono), padding 0 4px): width = 6.02 * columns + 8, exact
  // to 0.1px over ASCII, accents, Cyrillic and ellipses. It is a monospace
  // face, so W and i cost the same and there is nothing to average.
  assert.ok(Math.abs(labelWidth('Run') - 26.1) < 0.2, `${labelWidth('Run')}`);
  assert.ok(Math.abs(labelWidth('Invoice #1001') - 86.3) < 0.2);
  assert.ok(Math.abs(labelWidth('Здравствуйте') - 80.2) < 0.2);
});

test('an empty or absent label has only its padding', () => {
  assert.equal(labelWidth(''), 8);
  assert.equal(labelWidth(null), 8);
});

test('CJK is reserved wider, or labels overlap on a Japanese UI', () => {
  // 請求書を作成 really renders 69.1px; an ASCII model predicts 44.1 and
  // under-reserves by 25px — and under-reserving is exactly what puts labels
  // back on top of each other. Reserved at 2 columns (measured ~1.69x) because
  // the face that renders CJK here is a fallback we do not choose, and the two
  // errors are not symmetrical: over-reserving hides one more label than it
  // needed to, under-reserving reopens the bug.
  assert.ok(labelWidth('請求書を作成') >= 69.1, `${labelWidth('請求書を作成')}`);
  assert.ok(labelWidth('创建发票') >= 48.9);
  assert.ok(labelWidth('請求書を作成') > labelWidth('Deploy'));
});

const FRAME = { width: 800, height: 450 };
const box = (left, top, width = 40, height = 20) => ({ left, top, width, height });

test('labels that clear each other are all kept', () => {
  const out = placeLabels([
    { box: box(10, 100), text: 'One' },
    { box: box(400, 300), text: 'Two' },
  ], FRAME);
  assert.deepEqual(out.map((o) => o.visible), [true, true]);
});

test('labels that would collide are dropped, smallest control first', () => {
  // A section and a button inside it sharing a top-left — the demo app case,
  // where 4 of 7 labels landed on each other with nothing longer than
  // "Invoice #1001". The button is the useful thing to name; the section's
  // own outline is unmistakable without a caption.
  const out = placeLabels([
    { box: box(10, 100, 700, 300), text: 'Reports' },
    { box: box(10, 100, 60, 20), text: 'Run' },
  ], FRAME);
  assert.deepEqual(out.map((o) => o.visible), [false, true]);
});

test('the output is parallel to the input, so the caller can zip it back', () => {
  const out = placeLabels([
    { box: box(10, 100), text: null },
    { box: box(300, 200), text: 'Run' },
  ], FRAME);
  assert.equal(out.length, 2);
  assert.equal(out[0].visible, false, 'no text is not a label');
  assert.equal(out[1].visible, true);
});

test('placement is stable across redraws', () => {
  const entries = [
    { box: box(10, 100, 50, 20), text: 'A' },
    { box: box(10, 100, 50, 20), text: 'B' },
    { box: box(300, 200, 50, 20), text: 'C' },
  ];
  assert.deepEqual(placeLabels(entries, FRAME), placeLabels(entries, FRAME));
});

test('a label at the top of the frame flips below its box instead of escaping', () => {
  // Pinned above, a control flush with the top of the screenshot captioned
  // itself outside the picture — which is where these got onto the dialog.
  const out = placeLabels([{ box: box(10, 0, 40, 20), text: 'Run' }], FRAME);
  assert.equal(out[0].visible, true);
  assert.ok(out[0].top >= 20, `flipped below the box, got ${out[0].top}`);
});

test('a label wider than the frame is pinned to the left edge, not hung off it', () => {
  const out = placeLabels([{ box: box(780, 200), text: 'a long name here' }], FRAME);
  assert.ok(out[0].left + labelWidth(out[0].text) <= FRAME.width);
  assert.ok(out[0].left >= 0);
});

test('no label is placed below the bottom of the frame', () => {
  // A control on the last row cannot flip down into the form underneath.
  const out = placeLabels([{ box: box(10, 445, 40, 5), text: 'bottom' }], FRAME);
  if (out[0].visible) assert.ok(out[0].top + LABEL_H <= FRAME.height);
});

test('an unknown frame draws no labels rather than guessing a size', () => {
  assert.equal(placeLabels([{ box: box(10, 100), text: 'Run' }], {})[0].visible, false);
  assert.equal(placeLabels([{ box: box(10, 100), text: 'Run' }], null)[0].visible, false);
});
