// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Driving one beat, over plain objects.
 *
 * This logic ran in imgui.mjs for months with no unit test, because it was
 * tangled with a live cursor and a live bridge. A fake session is all it
 * actually needs.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nativeAct } from './native-act.mjs';

const control = (over = {}) => ({
  selector: 'ax:Run', text: 'Run', anchorText: 'Run', disabled: false,
  rect: { x: 0, y: 0, w: 40, h: 20 }, screen: { x: 20, y: 10 }, ...over,
});

const probeOf = (buttons) => ({
  buttons, checkboxes: [], tabs: [], inputs: [], radios: [],
  selects: [], ports: [], scrollables: [], landmarks: [],
});

function fakeSession(sequence) {
  const calls = [];
  let n = 0;
  return {
    calls,
    pid: 42,
    probe: async () => sequence[Math.min(n++, sequence.length - 1)],
    cursor: {
      raise: async (pid) => calls.push(`raise:${pid}`),
      scroll: async (x, y, t) => calls.push(`scroll:${x},${y},${t}`),
      click: async (x, y) => calls.push(`click:${x},${y}`),
      type: async (t) => calls.push(`type:${t}`),
      enter: async () => calls.push('enter'),
      dismiss: () => calls.push('dismiss'),
    },
  };
}

test('the window is raised before every press, not just the first', async () => {
  // The app can lose focus mid-capture — a notification, a Dock click — and the
  // next click is then eaten activating the window while the control still
  // highlights, which films as a press that did nothing.
  const before = probeOf([control()]);
  const after = probeOf([control(), control({ selector: 'ax:New', text: 'New' })]);
  const s = fakeSession([before, after]);
  await nativeAct(s, { id: 'b1', action: 'click', selector: 'ax:Run' }, {});
  assert.equal(s.calls[0], 'raise:42');
  assert.ok(s.calls.includes('click:20,10'));
});

test('a press that changes nothing is retried once, then fails loudly', async () => {
  // The pointer arriving is not the app responding, and the difference once cost
  // a complete, confident video of an application nobody touched.
  const same = probeOf([control()]);
  const s = fakeSession([same]);
  await assert.rejects(
    () => nativeAct(s, { id: 'b1', action: 'click', selector: 'ax:Run' }, {}),
    /pressed "Run" twice/);
  assert.equal(s.calls.filter((c) => c.startsWith('click')).length, 2, 'exactly one retry');
});

test('typing needs text, and submits with Enter by default', async () => {
  const box = control({ selector: 'ax:Prompt', text: 'Prompt' });
  const before = probeOf([]);
  before.inputs = [box];
  const after = probeOf([control()]);
  after.inputs = [box];
  const s = fakeSession([before, after]);
  await nativeAct(s, { id: 'b1', action: 'type', selector: 'ax:Prompt', text: 'hello' }, {});
  assert.ok(s.calls.includes('type:hello'));
  assert.ok(s.calls.includes('enter'));
});

test('type without text fails rather than filming an empty field', async () => {
  const box = control({ selector: 'ax:Prompt' });
  const before = probeOf([]);
  before.inputs = [box];
  const s = fakeSession([before]);
  await assert.rejects(
    () => nativeAct(s, { id: 'b1', action: 'type', selector: 'ax:Prompt' }, {}),
    /requires a "text" field/);
});

test('waitFor returns as soon as the control appears', async () => {
  const empty = probeOf([]);
  const there = probeOf([control({ selector: 'ax:Forge', text: 'Forge Code' })]);
  const s = fakeSession([empty, empty, there]);
  await nativeAct(s, { id: 'b1', action: 'waitFor', selector: 'ax:Forge', timeout: 5 }, {});
});

test('waitFor gives up loudly, naming the wait', async () => {
  // A waitFor that gave up quietly would hand the next beat an app that is not
  // ready and blame it for the failure.
  const s = fakeSession([probeOf([])]);
  await assert.rejects(
    () => nativeAct(s, { id: 'b1', action: 'waitFor', selector: 'ax:Never', timeout: 1 }, {}),
    /waited 1s for ax:Never/);
});

/* ── Offscreen controls ───────────────────────────────────────────────────── */

test('a control outside the reference rect is revealed before it is clicked', async () => {
  // Accessibility reports rows scrolled out of a table with STALE rects.
  // Clicking one operates whatever occupies those coordinates now — a
  // successful press of the wrong control, filmed as a win.
  const offscreen = control({
    selector: 'ax:Row9', text: 'Row 9',
    rect: { x: 0, y: 4000, w: 80, h: 20 }, screen: { x: 40, y: 4010 },
  });
  const before = probeOf([offscreen]);
  before.reference = { x: 0, y: 0, w: 800, h: 600, from: 'window' };
  const after = probeOf([offscreen, control({ selector: 'ax:New', text: 'New' })]);
  after.reference = before.reference;

  const s = fakeSession([before, after]);
  const revealed = [];
  s.reveal = async (c) => { revealed.push(c.selector); return true; };

  await nativeAct(s, { id: 'b1', action: 'click', selector: 'ax:Row9' }, {});
  assert.deepEqual(revealed, ['ax:Row9']);
});

test('a control that cannot be revealed fails naming that, rather than clicking blind', async () => {
  // The refusal is the valuable half. AXScrollToVisible is advertised by none
  // of the 660 nodes across three real applications and succeeded on 1 of 12
  // elements tried, so this is the COMMON path, not the exceptional one.
  const offscreen = control({
    selector: 'ax:Row9', text: 'Row 9',
    rect: { x: 0, y: 4000, w: 80, h: 20 }, screen: { x: 40, y: 4010 },
  });
  const before = probeOf([offscreen]);
  before.reference = { x: 0, y: 0, w: 800, h: 600, from: 'window' };
  const s = fakeSession([before]);
  s.reveal = async () => false;

  await assert.rejects(
    () => nativeAct(s, { id: 'b1', action: 'click', selector: 'ax:Row9' }, {}),
    /outside the window/);
  assert.equal(s.calls.filter((c) => c.startsWith('click')).length, 0, 'nothing was clicked');
});

test('a driver with no reveal, and a probe with no reference rect, is unaffected', async () => {
  // The ImGui path sets no `reference`, because its payload was already only
  // what was drawn. This check must be invisible to it.
  const before = probeOf([control()]);
  const after = probeOf([control(), control({ selector: 'imgui:2', text: 'New' })]);
  const s = fakeSession([before, after]);          // no s.reveal at all
  await nativeAct(s, { id: 'b1', action: 'click', selector: 'ax:Run' }, {});
  assert.ok(s.calls.includes('click:20,10'));
});

/* ── awaitResult ──────────────────────────────────────────────────────────── */

test('awaitResult needs no selector — it waits for the app to settle', async () => {
  // The normal case, and the reason it works on an app cofisample has never seen:
  // whatever "done" looks like, it looks like the app settling down. Before
  // this, a native awaitResult fell through to aimAt and failed with "no
  // selector, so there is nothing to aim at" — on a beat designed not to have one.
  const busy1 = probeOf([control()]);
  const busy2 = probeOf([control(), control({ selector: 'ax:2', text: 'Working' })]);
  const done = probeOf([control(), control({ selector: 'ax:2', text: 'Working' })]);
  const s = fakeSession([busy1, busy2, done, done, done, done]);
  await nativeAct(s, { id: 'r', action: 'awaitResult', quiet: 0.5, timeout: 10 }, {});
  assert.equal(s.calls.length, 0, 'awaitResult presses nothing');
});

test('awaitResult stops early when its selector arrives', async () => {
  const empty = probeOf([]);
  const arrived = probeOf([control({ selector: 'ax:Done', text: 'Done' })]);
  const s = fakeSession([empty, empty, arrived]);
  await nativeAct(s, { id: 'r', action: 'awaitResult', selector: 'ax:Done', timeout: 10 }, {});
});

test('awaitResult REPORTS a timeout rather than throwing', async () => {
  // A result that never came is a fact about the run worth seeing in the video,
  // not a reason to throw the whole capture away. Same contract as the browser
  // path's awaitResult.
  const churning = [
    probeOf([control()]),
    probeOf([control({ selector: 'ax:a' })]),
    probeOf([control({ selector: 'ax:b' })]),
    probeOf([control({ selector: 'ax:c' })]),
  ];
  const s = fakeSession(churning);
  const said = [];
  await nativeAct(s, { id: 'r', action: 'awaitResult', selector: 'ax:Never', timeout: 1 },
    { log: (m) => said.push(m) });
  assert.ok(said.some((m) => /nothing arrived/.test(m)), said.join('\n'));
});

test('awaitResult hands its dead waiting to degap', async () => {
  // The waiting is not worth watching. Recorded as a gap rather than trimmed,
  // because degap re-times every beat onto the shorter cut.
  const p = probeOf([control()]);
  const s = fakeSession([p, p, p, p]);
  const gaps = [];
  let t = 0;
  await nativeAct(s, { id: 'r', action: 'awaitResult', quiet: 0.4, timeout: 5 },
    { gaps, since: () => (t += 1.5) });
  assert.equal(gaps.length, 1, 'no gap was recorded for the wait');
  assert.match(gaps[0].reason, /waiting in r/);
});

/* ── scroll ───────────────────────────────────────────────────────────────── */

test('a scroll beat can be anchored to a scroll region, and scrolls it', async () => {
  // plan-screen emits one of these per screen: a region that scrolls shows
  // volume in a way a static hold cannot. aimAt did not search `scrollables`,
  // so the beat failed with "no longer on screen" against a region that was
  // right there.
  const region = control({ selector: 'ax:Doc', text: 'document' });
  const before = probeOf([]);
  before.scrollables = [region];
  const s = fakeSession([before, before]);
  await nativeAct(s, { id: 's1', action: 'scroll', selector: 'ax:Doc', scrollSeconds: 1 }, {});
  assert.ok(s.calls.some((c) => c.startsWith('scroll:')), s.calls.join(' '));
  assert.equal(s.calls.filter((c) => c.startsWith('click')).length, 0, 'a scroll must not click');
});

test('a scroll is not verified by effectOf — the same widgets simply move', async () => {
  // Demanding a change would fail every scroll beat that worked: a scroll alters
  // no control's identity or state.
  const region = control({ selector: 'ax:Doc', text: 'document' });
  const same = probeOf([]);
  same.scrollables = [region];
  const s = fakeSession([same]);
  await nativeAct(s, { id: 's1', action: 'scroll', selector: 'ax:Doc', scrollSeconds: 1 }, {});
});
