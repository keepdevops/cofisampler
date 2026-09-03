/**
 * Hotspots stay inside the screenshot, and what is not drawn is said honestly.
 *
 * core/probe.mjs screenshots the VIEWPORT but reports UNCLIPPED element rects,
 * so a tall or below-the-fold element was drawn outside the picture — on top of
 * the connect dialog's own fields, where it ate the clicks.
 *
 *   node --test web/hotspots.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hotspotBox, hotspotPlan, hotspotNote, probeFrame, MIN_PX } from './hotspots.js';

const VIEW = { width: 1600, height: 900 };
const boxOf = (r, frame = VIEW, scale = 1) => hotspotBox(r, frame, scale).box;
const whyOf = (r, frame = VIEW, scale = 1) => hotspotBox(r, frame, scale).reason;

test('a control inside the shot is scaled, not moved', () => {
  assert.deepEqual(boxOf({ x: 100, y: 200, w: 80, h: 40 }, VIEW, 0.5),
    { left: 50, top: 100, width: 40, height: 20 });
});

test('a control at the origin scales to the origin', () => {
  assert.deepEqual(boxOf({ x: 0, y: 0, w: 200, h: 100 }, VIEW, 0.25),
    { left: 0, top: 0, width: 50, height: 25 });
});

test('a landmark taller than the viewport is clipped to the shot', () => {
  // <main> on a long page: 4000px tall, of which 900 were photographed.
  const b = boxOf({ x: 0, y: 0, w: 1600, h: 4000 });
  assert.equal(b.top + b.height, 900);
});

test('a landmark wider than the viewport is clipped too', () => {
  const b = boxOf({ x: 0, y: 10, w: 4000, h: 40 }, VIEW, 0.5);
  assert.equal(b.left + b.width, 1600 * 0.5);
});

test('a rect straddling two edges clips to the whole frame', () => {
  assert.deepEqual(boxOf({ x: -100, y: -100, w: 2000, h: 2000 }),
    { left: 0, top: 0, width: 1600, height: 900 });
});

test('a section below the fold is dropped, not drawn over the form', () => {
  assert.equal(whyOf({ x: 0, y: 3000, w: 1600, h: 200 }), 'offshot');
  assert.equal(boxOf({ x: 0, y: 3000, w: 1600, h: 200 }), null);
});

test('a control scrolled above, or off the right, is dropped', () => {
  assert.equal(whyOf({ x: 0, y: -400, w: 200, h: 40 }), 'offshot');
  assert.equal(whyOf({ x: 2000, y: 100, w: 120, h: 40 }), 'offshot');
});

test('the minimum size is exact, and a sliver says so separately', () => {
  assert.ok(boxOf({ x: 10, y: 10, w: MIN_PX, h: MIN_PX }), 'exactly MIN_PX is kept');
  assert.equal(whyOf({ x: 10, y: 10, w: MIN_PX - 1, h: 40 }), 'tiny');
  assert.equal(whyOf({ x: 1598, y: 100, w: 400, h: 40 }), 'tiny', '2px of it is in shot');
});

test('the size threshold measures the control, not the layout width', () => {
  assert.equal(whyOf({ x: 10, y: 10, w: 200, h: 3 }, VIEW, 1), 'tiny');
  assert.equal(whyOf({ x: 10, y: 10, w: 200, h: 3 }, VIEW, 0.4), 'tiny');
});

test('an unknown frame draws nothing rather than guessing one', () => {
  // core/driver/ax-map.mjs really returns { width: 0, height: 0 } when it
  // found no window to measure, and p.viewport is truthy, so a caller's
  // `|| default` never fires. Guessing 1600x900 misplaces every box.
  assert.equal(whyOf({ x: 10, y: 10, w: 80, h: 40 }, {}), 'no-frame');
  assert.equal(whyOf({ x: 10, y: 10, w: 80, h: 40 }, { width: 0, height: 0 }), 'no-frame');
  assert.equal(whyOf({ x: 10, y: 10, w: 80, h: 40 }, VIEW, 0), 'no-frame');
});

test('a rect with a missing field is refused, not turned into NaNpx', () => {
  // core/probe.mjs builds rects with Math.round(r.x), and Math.round(undefined)
  // is NaN. Math.max(0, NaN) is NaN and `NaN < MIN_PX` is false, so a size
  // guard never fires: the caller writes `left: NaNpx`, the browser drops the
  // declaration, and an absolute div falls back to its static position —
  // below the image, on top of the form. The original bug, by another door.
  for (const bad of [null, undefined, {}, { x: 0, y: 0, w: 40 },
    { x: NaN, y: 0, w: 40, h: 40 }, { x: 0, y: undefined, w: 40, h: 40 }]) {
    assert.equal(whyOf(bad), 'bad-rect', `${JSON.stringify(bad)}`);
  }
});

test('a browser probe has no window origin', () => {
  assert.deepEqual(probeFrame({ viewport: VIEW }), { width: 1600, height: 900, x: 0, y: 0 });
});

test('a native probe places rects against the window origin, not the screen', () => {
  // core/driver/ax-map.mjs takes rects straight from the accessibility API in
  // SCREEN coordinates — its `screen` field is derived from `rect` with no
  // offset added, which is what gives it away — while reporting `viewport` as
  // the window's SIZE. A window at screen x=400 offsets every control by 400
  // against a frame starting at 0: misplaced before clipping existed, and
  // silently dropped after it. probe.window carries that origin.
  const probe = { viewport: { width: 800, height: 600 }, window: { x: 400, y: 100 } };
  assert.deepEqual(probeFrame(probe), { width: 800, height: 600, x: 400, y: 100 });
  assert.deepEqual(
    hotspotBox({ x: 420, y: 140, w: 80, h: 40 }, probeFrame(probe), 1).box,
    { left: 20, top: 40, width: 80, height: 40 },
    'a control 20px into a window at screen x=400 is 20px into the picture');
});

test('a clip against an offset frame uses the frame, not the screen', () => {
  const frame = { width: 800, height: 600, x: 400, y: 100 };
  const b = hotspotBox({ x: 400, y: 100, w: 2000, h: 2000 }, frame, 1).box;
  assert.deepEqual(b, { left: 0, top: 0, width: 800, height: 600 });
});

test('the plan counts every drop by its own reason', () => {
  const probe = { viewport: VIEW, buttons: [
    { rect: { x: 10, y: 10, w: 80, h: 30 }, text: 'Run' },      // drawn
    { rect: { x: 0, y: 3000, w: 100, h: 30 }, text: 'Deep' },   // offshot
    { rect: { x: 10, y: 500, w: 2, h: 2 }, text: 'Dot' },       // tiny
    { rect: { x: 0, y: 0, w: 40 }, text: 'Broken' },            // bad-rect
  ] };
  const { spots, dropped } = hotspotPlan(probe, ['buttons'], 1);
  assert.deepEqual(spots.map((s) => s.text), ['Run']);
  assert.deepEqual(dropped, { offshot: 1, tiny: 1, 'bad-rect': 1, 'no-frame': 0 });
});

test('the plan gives every drawn spot a placed label', () => {
  const probe = { viewport: VIEW,
    buttons: [{ rect: { x: 10, y: 100, w: 80, h: 30 }, text: 'Run' }],
    landmarks: [{ rect: { x: 10, y: 100, w: 1500, h: 700 }, text: 'Main' }] };
  const { spots } = hotspotPlan(probe, ['buttons', 'landmarks'], 1);
  const named = Object.fromEntries(spots.map((s) => [s.text, s.label.visible]));
  assert.deepEqual(named, { Run: true, Main: false }, 'the smaller keeps its caption');
});

test('the smallest control is painted last, so hover reaches it', () => {
  // KINDS puts landmarks last, which laid a page-sized box over every button:
  // the only tooltip reachable anywhere in the picture was `main`.
  const probe = { viewport: VIEW,
    buttons: [{ rect: { x: 20, y: 20, w: 80, h: 30 }, text: 'Run' }],
    landmarks: [{ rect: { x: 0, y: 0, w: 1600, h: 900 }, text: 'Main' }] };
  const { spots } = hotspotPlan(probe, ['buttons', 'landmarks'], 1);
  assert.deepEqual(spots.map((s) => s.text), ['Main', 'Run'],
    'the landmark is appended first and so sits underneath');
});

test('the note names the reason rather than asserting one', () => {
  assert.match(hotspotNote({ offshot: 6 }), /^6 below the fold or off-screen/);
  assert.match(hotspotNote({ offshot: 2, tiny: 3 }), /2 below the fold.*, 3 too small/);
  // Saying "below the fold" here would send the operator looking for a
  // scrollbar that was never the problem: ax-map.mjs reports no frame size at
  // all when it found no window, which drops every control for that reason.
  assert.match(hotspotNote({ 'no-frame': 9, offshot: 0 }), /no frame size/);
  assert.equal(hotspotNote({}), null, 'nothing dropped, nothing said');
  assert.equal(hotspotNote(null), null);
});
