// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Where to click, and when it happened.
 *
 * Both are arithmetic, and both are wrong SILENTLY. A click at the wrong point
 * lands on empty chrome and the video looks like a person missing a button; a
 * beat timed against the wrong clock puts every caption two seconds off the
 * action. Neither throws, and neither is visible until someone watches the cut.
 *
 * So they live here, away from ffmpeg and CGEvent, where `npm test` can hold
 * them to account without a window, a cursor or a screen recording.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aimAt, calibrate, timelineFrom, effectOf, expectsChange, matches } from './native-aim.mjs';

const probe = {
  window: { x: 40, y: 92, w: 1400, h: 868 },
  buttons: [
    { selector: 'imgui:111', id: 111, text: 'Run', disabled: false, rect: { x: 10, y: 20, w: 30, h: 16 }, screen: { x: 65, y: 120 } },
    { selector: 'imgui:222', id: 222, text: 'Deconstruct', disabled: true, rect: { x: 50, y: 20, w: 80, h: 16 }, screen: { x: 130, y: 120 } },
  ],
  checkboxes: [
    { selector: 'imgui:333', id: 333, text: 'Verbose', disabled: false, checked: false, rect: { x: 10, y: 60, w: 60, h: 16 }, screen: { x: 80, y: 160 } },
  ],
};

/* ── Aiming ───────────────────────────────────────────────────────────────── */

test('a beat is aimed at the control the app is showing NOW, not where it was', () => {
  // The rects move: a docked panel resizes, a window is dragged. Aiming at the
  // coordinates recorded at scaffold time clicks whatever has since slid into
  // that spot, which is the worst outcome available — a confident video of the
  // wrong control being pressed.
  const moved = {
    ...probe,
    buttons: [{ ...probe.buttons[0], screen: { x: 900, y: 400 } }],
  };
  assert.deepEqual(aimAt({ selector: 'imgui:111', action: 'click' }, moved).point, { x: 900, y: 400 });
});

test('a control that has gone is a failed beat, never a click at the old spot', () => {
  assert.throws(() => aimAt({ id: '10-run', selector: 'imgui:999', action: 'click' }, probe),
    /imgui:999/);
  assert.throws(() => aimAt({ id: '10-run', selector: 'imgui:999', action: 'click' }, probe),
    /no longer|not on|gone/i);
});

test('a disabled control is refused rather than clicked at', () => {
  // Clicking a disabled widget does nothing and looks exactly like a broken
  // recording. Saying so puts it in timeline.failures, where --repair can act.
  assert.throws(() => aimAt({ id: '10-x', selector: 'imgui:222', action: 'click' }, probe),
    /disabled/i);
});

test('a beat with no selector says which beat, not "undefined"', () => {
  assert.throws(() => aimAt({ id: '10-x', action: 'click' }, probe), /10-x/);
});

test('a beat that operates nothing needs no aim at all', () => {
  // `hold` is the title card and the outro. Demanding a control for it would
  // make every profile carry a fake selector — which is where `selector: "body"`
  // came from on the browser side.
  assert.equal(aimAt({ id: '01-open', action: 'hold' }, probe), null);
});

test('a checkbox already in the wanted state is not clicked again', () => {
  // Ticking a ticked box UNTICKS it, and the video then demonstrates turning
  // the feature off while the caption says it is being turned on.
  const ticked = { ...probe, checkboxes: [{ ...probe.checkboxes[0], checked: true }] };
  assert.equal(aimAt({ id: '10-c', selector: 'imgui:333', action: 'check' }, ticked).skip, true);
  assert.equal(aimAt({ id: '10-c', selector: 'imgui:333', action: 'check' }, probe).skip, false);
});

/* ── Calibration ──────────────────────────────────────────────────────────── */

test('the offset is measured from the picture, not assumed to be zero', () => {
  // Measured on a real run: the driver raised the app at 1.77s by ffmpeg's own
  // -progress clock, and the window visibly activated at 3.95s in the file. Any
  // beat written at driver time would sit 2.2s early over the whole video.
  const samples = [
    { t: 3.60, active: false }, { t: 3.70, active: false },
    { t: 3.93, active: false }, { t: 4.00, active: true }, { t: 4.10, active: true },
  ];
  assert.equal(calibrate(samples, 1.77).toFixed(2), '2.23');
});

test('a marker that never appears refuses to guess an offset', () => {
  // "No activation found" and "offset is zero" must never look the same: one is
  // a correct video, the other is every caption two seconds out.
  assert.throws(() => calibrate([{ t: 1, active: false }, { t: 2, active: false }], 1.0),
    /never|no marker|could not/i);
});

test('a marker present from the very first frame is refused too', () => {
  // It means the app was already frontmost when recording began, so the
  // transition happened off-camera and there is nothing to measure against.
  assert.throws(() => calibrate([{ t: 0, active: true }, { t: 1, active: true }], 0.5),
    /already|before recording|first frame/i);
});

/* ── The timeline ─────────────────────────────────────────────────────────── */

test('every beat is shifted by the measured offset, not just the first', () => {
  const marks = [
    { id: '01-open', start: 0.2, end: 1.4 },
    { id: '10-run', start: 1.4, end: 3.0 },
  ];
  const out = timelineFrom(marks, 2.23);
  assert.deepEqual(out.map((b) => b.start), [2.43, 3.63]);
  assert.deepEqual(out.map((b) => b.end), [3.63, 5.23]);
});

test('a beat cannot start before the recording does', () => {
  // A negative offset (the picture LEADING the clock) would otherwise write
  // start: -0.4, and every consumer downstream treats seconds as positive.
  const out = timelineFrom([{ id: 'x', start: 0.1, end: 1.0 }], -0.5);
  assert.equal(out[0].start, 0);
  assert.ok(out[0].end > 0);
});

test('what failed keeps its error through the shift', () => {
  const out = timelineFrom([{ id: 'x', start: 1, end: 2, error: 'imgui:999 is no longer on screen' }], 1);
  assert.equal(out[0].error, 'imgui:999 is no longer on screen');
});

/* ── Did the press actually do anything? ──────────────────────────────────── */

const screen = (labels, checks = {}, disabled = []) => ({
  buttons: labels.map((t, i) => ({
    selector: `imgui:${i + 1}`, text: t, disabled: disabled.includes(t),
  })),
  checkboxes: Object.entries(checks).map(([t, v], i) => ({ selector: `imgui:c${i}`, text: t, checked: v })),
});

test('a press that opens a menu shows up as new controls', () => {
  // The bridge is ground truth about the app's own state, so "did that press do
  // anything?" is answerable rather than assumable. ImGui submits the menu's
  // items only while it is open.
  const before = screen(['File', 'View']);
  const after = screen(['File', 'View', 'Theme', 'Build Log']);
  assert.equal(effectOf(before, after).changed, true);
});

test('a press that changed NOTHING is the silent failure, and is caught here', () => {
  // The one that shipped a finished video of an app nobody touched: the pointer
  // arrived, the control drew its hover highlight, the click was posted, and the
  // menu never opened. 393 frames, not one of them different.
  const same = screen(['File', 'View']);
  assert.equal(effectOf(same, screen(['File', 'View'])).changed, false);
});

test('a tick is judged on the box itself, not on the screen around it', () => {
  // Exact ground truth, so no heuristic can produce a false failure here.
  const before = screen(['File'], { Verbose: false });
  const after = screen(['File'], { Verbose: true });
  const out = effectOf(before, after);
  assert.equal(out.changed, true);
  assert.match(out.how, /Verbose/);
});

test('a control becoming available is a change, and is how a list picks up a selection', () => {
  // The case this was added for. Selecting a row in aigui's model picker changes
  // no membership, no label and no tick — ImGui reports Checkable/Checked for
  // MenuItemEx but not for Selectable — so the ONLY evidence the click landed is
  // that Choose stopped being disabled. Without this the press read as dead
  // while the very next beat depended on it having worked.
  const before = screen(['Meta-Llama-3.1-8B-Instruct-Q6_K', 'Choose'], {}, ['Choose']);
  const after = screen(['Meta-Llama-3.1-8B-Instruct-Q6_K', 'Choose'], {}, []);
  const out = effectOf(before, after);
  assert.equal(out.changed, true);
  assert.match(out.how, /Choose/);
  assert.match(out.how, /enabled/);
});

test('a control becoming unavailable is a change too', () => {
  // Symmetric on purpose: Stop greying out when a run finishes is as real an
  // effect as Choose lighting up, and a beat may legitimately film either.
  const before = screen(['Run', 'Stop'], {}, []);
  const after = screen(['Run', 'Stop'], {}, ['Stop']);
  const out = effectOf(before, after);
  assert.equal(out.changed, true);
  assert.match(out.how, /Stop/);
  assert.match(out.how, /disabled/);
});

test('an unchanged disabled control is still not a change', () => {
  // The guard on the guard: a screen full of permanently disabled controls must
  // not read as an effect, or the silent-failure check stops meaning anything.
  const before = screen(['Run', 'Stop'], {}, ['Stop']);
  const after = screen(['Run', 'Stop'], {}, ['Stop']);
  assert.equal(effectOf(before, after).changed, false);
});

test('a control that merely moved is not a change', () => {
  // A docked panel resizing shifts every rect. Judging on geometry would call
  // that a successful press and hide the failure this exists to catch.
  const before = screen(['File', 'View']);
  const after = {
    buttons: before.buttons.map((b) => ({ ...b, rect: { x: 99, y: 99, w: 1, h: 1 } })),
    checkboxes: [],
  };
  assert.equal(effectOf(before, after).changed, false);
});

test('a beat that operates nothing is never asked to prove an effect', () => {
  assert.equal(expectsChange({ id: '01-open', action: 'hold' }), false);
  assert.equal(expectsChange({ id: '90-do', action: 'click' }), true);
});

test('a beat may opt out, for a press whose whole effect is elsewhere', () => {
  // "Run" can start a background job and change nothing on screen for a second.
  // Without an escape hatch the check would fail exactly the beats a hero video
  // most wants — the ones that do the work.
  assert.equal(expectsChange({ id: '90-run', action: 'click', verify: false }), false);
});

/* ── Addressing a control whose id the application invented ───────────────── */

test('imgui:<id> is still the default, and matches on identity alone', () => {
  const c = { selector: 'imgui:42', text: 'Forge Code' };
  assert.equal(matches(c, 'imgui:42'), true);
  assert.equal(matches(c, 'imgui:43'), false);
  // Crucially NOT by text: the whole point of the id is that two buttons drawing
  // the same word in different windows stay two controls.
  assert.equal(matches({ selector: 'imgui:99', text: 'Forge Code' }, 'imgui:42'), false);
});

test('imgui:text= matches the drawn label, for ids the app derives from its own content', () => {
  // aigui numbers the "Forge Code" button beside each code block in a model's
  // reply, so the id changes with the answer: one take had two blocks and ids
  // 1424204767/15005337, the next had one block and 17989686. No fixed id can
  // address it; the label can.
  const c = { selector: 'imgui:17989686', text: 'Forge Code' };
  assert.equal(matches(c, 'imgui:text=Forge Code'), true);
  assert.equal(matches(c, 'imgui:text=Forge'), false);
});

test('a text selector finds the control whatever id it was given this run', () => {
  const probe = { buttons: [{ selector: 'imgui:17989686', text: 'Forge Code', disabled: false, screen: { x: 1, y: 2 } }] };
  const aim = aimAt({ id: '39-forge', action: 'click', selector: 'imgui:text=Forge Code' }, probe);
  assert.equal(aim.control.selector, 'imgui:17989686');
});

test('any driver may anchor by drawn label, not only imgui', () => {
  // The prefix names the DRIVER, and `text=` is a strategy every driver needs:
  // an id the app derives from its own content changes when the content does,
  // so the label is the only stable anchor. Hard-coding one driver's prefix
  // here meant an ax: selector fell through to identity matching and silently
  // matched nothing — the same quiet mis-anchoring the uniqueness proof exists
  // to prevent, arriving through the back door.
  const c = { selector: 'ax:AXWindow[0]/AXButton[2]', text: 'Forge Code' };
  assert.equal(matches(c, 'ax:text=Forge Code'), true);
  assert.equal(matches(c, 'ax:text=Forge'), false);
});

test('a selector with no recognised prefix still matches on identity', () => {
  // Generalising the prefix must not turn every colon into a strategy marker.
  const c = { selector: 'imgui:1234', text: 'Run' };
  assert.equal(matches(c, 'imgui:1234'), true);
  assert.equal(matches(c, 'imgui:9999'), false);
});
