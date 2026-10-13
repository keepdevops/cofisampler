// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Mapping a bridge response onto the probe object every planner already reads.
 *
 * The fixture is a REAL response, recorded from a running ~/aigui
 * (`imgui-bridge.fixture.json`) — the ticket asks for exactly this, because the
 * bridge is C++ in another process and nothing else here can execute it.
 *
 * The interesting cases are all "this is not a control": Dear ImGui's item hook
 * fires for windows, dock spaces and child regions too, and a walkthrough that
 * plans a beat against `WindowOverViewport_11111111/DockSpace_08BD597D` films a
 * click on nothing and reports success.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { probeFromBridge, act } from './imgui.mjs';

const FIXTURE = JSON.parse(readFileSync(new URL('./imgui-bridge.fixture.json', import.meta.url)));

/* ── What is not a control ────────────────────────────────────────────────── */

test('a dock space is not something to press', () => {
  // ItemAdd() fires for containers as well as widgets. These have real ids and
  // real rects and would plan perfectly, then click empty space.
  const probe = probeFromBridge(FIXTURE);
  const labels = probe.buttons.map((b) => b.text);
  assert.ok(!labels.some((l) => /DockSpace|WindowOverViewport/.test(l)),
    `container leaked into buttons: ${labels.filter((l) => /Dock|Window/.test(l))}`);
});

test('a region the size of the window is scenery, whatever it is called', () => {
  // The rule is a SHAPE, not a name — no branch here knows what aigui calls
  // anything. "Debug" is a 400x400 ImGui window; "Run" is a 33x17 button.
  const probe = probeFromBridge({
    window: { x: 0, y: 0, w: 1000, h: 800 },
    items: [
      { id: 1, label: 'Everything', rect: { x: 0, y: 0, w: 1000, h: 780 }, checkable: false, checked: false, disabled: false },
      { id: 2, label: 'Run', rect: { x: 10, y: 10, w: 40, h: 18 }, checkable: false, checked: false, disabled: false },
    ],
  });
  assert.deepEqual(probe.buttons.map((b) => b.text), ['Run']);
});

test('an item that draws no text cannot be filmed or refused', () => {
  // `##delete_all` displays NOTHING. It has to go: a beat pointing at it shows
  // the viewer an unexplained click, and bareLabel() reports "" so the refusal
  // list cannot see it either. This is the case T5 turned up.
  const probe = probeFromBridge({
    window: { x: 0, y: 0, w: 900, h: 700 },
    items: [
      { id: 7, label: '##delete_all', rect: { x: 5, y: 5, w: 30, h: 16 }, checkable: false, checked: false, disabled: false },
      { id: 8, label: 'Fit', rect: { x: 40, y: 5, w: 30, h: 16 }, checkable: false, checked: false, disabled: false },
    ],
  });
  assert.deepEqual(probe.buttons.map((b) => b.text), ['Fit']);
});

/* ── Identity ─────────────────────────────────────────────────────────────── */

test('the ImGuiID is the selector, so two identical labels never collapse', () => {
  // The bug this codebase keeps meeting in new costumes: four React Flow handles
  // answering to one selector became one port. Here the id is unique by
  // construction, so two "Run" buttons in different windows stay two controls.
  const probe = probeFromBridge({
    window: { x: 0, y: 0, w: 900, h: 700 },
    items: [
      { id: 111, label: 'Run', rect: { x: 5, y: 5, w: 30, h: 16 }, checkable: false, checked: false, disabled: false },
      { id: 222, label: 'Run', rect: { x: 5, y: 90, w: 30, h: 16 }, checkable: false, checked: false, disabled: false },
    ],
  });
  assert.equal(probe.buttons.length, 2);
  assert.notEqual(probe.buttons[0].selector, probe.buttons[1].selector);
  assert.deepEqual(probe.buttons.map((b) => b.selector), ['imgui:111', 'imgui:222']);
});

test('the label a beat shows is what is DRAWN, with the id cut off', () => {
  const probe = probeFromBridge({
    window: { x: 0, y: 0, w: 900, h: 700 },
    items: [
      { id: 3, label: 'Reset###reset_btn', rect: { x: 5, y: 5, w: 30, h: 16 }, checkable: false, checked: false, disabled: false },
      { id: 4, label: '🗑 Clear##node42', rect: { x: 40, y: 5, w: 30, h: 16 }, checkable: false, checked: false, disabled: false },
    ],
  });
  assert.deepEqual(probe.buttons.map((b) => b.text), ['Reset', 'Clear']);
});

/* ── The shape the rest of the pipeline reads ─────────────────────────────── */

test('a checkable item is a checkbox, carrying whether it is already ticked', () => {
  // plan-controls.mjs plans an UNCHECKED box first, so `checked` has to survive
  // the mapping or every tick beat films a control going the wrong way.
  const probe = probeFromBridge({
    window: { x: 0, y: 0, w: 900, h: 700 },
    items: [
      { id: 5, label: 'Verbose', rect: { x: 5, y: 5, w: 60, h: 16 }, checkable: true, checked: true, disabled: false },
    ],
  });
  assert.equal(probe.buttons.length, 0);
  assert.equal(probe.checkboxes.length, 1);
  assert.equal(probe.checkboxes[0].checked, true);
  assert.equal(probe.checkboxes[0].text, 'Verbose');
});

test('a disabled control is reported, not hidden — the planner skips it itself', () => {
  const probe = probeFromBridge(FIXTURE);
  const off = probe.buttons.filter((b) => b.disabled).map((b) => b.text);
  assert.ok(off.includes('Deconstruct'), `expected a disabled Deconstruct, got ${off}`);
});

test('the real fixture yields controls the planner can actually use', () => {
  const probe = probeFromBridge(FIXTURE);
  const labels = probe.buttons.map((b) => b.text);
  for (const expected of ['File', 'View', 'Run', 'Fit']) {
    assert.ok(labels.includes(expected), `"${expected}" missing from ${labels.join(', ')}`);
  }
  // Every kind the planners read must exist, even when empty: `undefined` here
  // is a crash inside plan-controls, far from the cause.
  for (const kind of ['buttons', 'tabs', 'inputs', 'checkboxes', 'radios', 'selects', 'ports', 'scrollables', 'landmarks']) {
    assert.ok(Array.isArray(probe[kind]), `${kind} is not an array`);
  }
  assert.equal(probe.viewport.width, FIXTURE.window.w);
  assert.equal(probe.viewport.height, FIXTURE.window.h);
});

test('every control carries the screen point a cursor must be moved to', () => {
  // window + rect, in points — measured against a live app rather than assumed.
  // Without it there is nothing for the driver to aim at.
  const probe = probeFromBridge({
    window: { x: 40, y: 92, w: 900, h: 700 },
    items: [
      { id: 9, label: 'Run', rect: { x: 10, y: 20, w: 30, h: 16 }, checkable: false, checked: false, disabled: false },
    ],
  });
  assert.deepEqual(probe.buttons[0].screen, { x: 40 + 10 + 15, y: 92 + 20 + 8 });
});

test('a response that is not a bridge response says so instead of probing nothing', () => {
  // An empty probe reads as "this app has no controls", which is a plausible
  // and completely wrong thing to believe.
  assert.throws(() => probeFromBridge(null), /bridge/i);
  assert.throws(() => probeFromBridge({ items: [] }), /window/i);
  assert.throws(() => probeFromBridge({ window: { x: 0, y: 0, w: 9, h: 9 } }), /items/i);
});

test('a child region is named like a path, and a path is not a control', () => {
  // Found by probing a real app rather than the fixture: "Code Editor/" and
  // "Node Editor/NodeEditorBody_1CCF0F05" are ImGui CHILD regions, small enough
  // to slip under the container-area rule. Dear ImGui names a child
  // "Parent/Child", and no button on earth is called that — it is a shape rule,
  // not a name one.
  const probe = probeFromBridge({
    window: { x: 0, y: 0, w: 1000, h: 800 },
    items: [
      { id: 1, label: 'Code Editor/', rect: { x: 10, y: 10, w: 300, h: 120 }, checkable: false, checked: false, disabled: false },
      { id: 2, label: 'Node Editor/NodeEditorBody_1CCF0F05', rect: { x: 10, y: 140, w: 300, h: 120 }, checkable: false, checked: false, disabled: false },
      { id: 3, label: 'Run', rect: { x: 10, y: 280, w: 33, h: 17 }, checkable: false, checked: false, disabled: false },
    ],
  });
  assert.deepEqual(probe.buttons.map((b) => b.text), ['Run']);
});

test('the real fixture offers nothing a viewer could not name', () => {
  const probe = probeFromBridge(FIXTURE);
  for (const b of probe.buttons) {
    assert.ok(!b.text.includes('/'), `"${b.text}" is a container path, not a control`);
  }
});

/* ── Text inputs ──────────────────────────────────────────────────────────── */

test('an inputable item is an input, not a button', () => {
  // A `type` beat needs probe.inputs. Everything non-checkable used to land in
  // `buttons` and `inputs` was hardcoded empty, so no native app could ever be
  // filmed being typed into — cofisample would CLICK the chat box instead.
  //
  // `inputable` comes from ImGuiItemStatusFlags_Inputable, which the bridge
  // reads alongside Checkable/Checked.
  const probe = probeFromBridge({
    window: { x: 0, y: 0, w: 900, h: 700 },
    items: [
      { id: 1, label: 'Send', rect: { x: 5, y: 5, w: 30, h: 16 }, checkable: false, checked: false, disabled: false },
      { id: 2, label: 'Server URL', rect: { x: 40, y: 5, w: 200, h: 16 }, checkable: false, checked: false, disabled: false, inputable: true },
    ],
  });
  assert.deepEqual(probe.inputs.map((i) => i.text), ['Server URL']);
  assert.deepEqual(probe.buttons.map((b) => b.text), ['Send'], 'and it is not also a button');
});

test('an unlabelled input is kept, because a text box draws no label of its own', () => {
  // aigui's chat prompt is InputText("##ChatInput"), and `##` draws nothing —
  // so the rule that drops unlabelled items threw away the one control the
  // whole "type a prompt" beat needs.
  //
  // Scoped deliberately to INPUTS. An unlabelled button stays dropped: that
  // rule exists because a beat pointing at one shows an unexplained click and
  // bareLabel() reports "" so the refusal list cannot see it. Typing into a box
  // is neither unexplained nor destructive, and the caption comes from
  // beats.json regardless.
  const probe = probeFromBridge({
    window: { x: 0, y: 0, w: 900, h: 700 },
    items: [
      { id: 9, label: '##ChatInput', rect: { x: 5, y: 60, w: 400, h: 20 }, checkable: false, checked: false, disabled: false, inputable: true },
      { id: 10, label: '##delete_all', rect: { x: 5, y: 5, w: 30, h: 16 }, checkable: false, checked: false, disabled: false },
    ],
  });
  assert.equal(probe.inputs.length, 1, 'the chat box survives');
  assert.equal(probe.inputs[0].selector, 'imgui:9');
  assert.deepEqual(probe.buttons, [], 'the unlabelled BUTTON is still dropped');
});

test('a checkable item stays a checkbox even if it is also inputable', () => {
  // ImGui reports MenuItem as Checkable; nothing should be in two lists at
  // once, or plan-controls films it twice with two different actions.
  const probe = probeFromBridge({
    window: { x: 0, y: 0, w: 900, h: 700 },
    items: [
      { id: 3, label: 'Word Wrap', rect: { x: 5, y: 5, w: 30, h: 16 }, checkable: true, checked: true, disabled: false, inputable: true },
    ],
  });
  assert.deepEqual(probe.checkboxes.map((c) => c.text), ['Word Wrap']);
  assert.deepEqual(probe.inputs, []);
});

test('a bridge that reports no inputable flag still probes, with no inputs', () => {
  // Older bridges predate the flag. They must keep working rather than crash or
  // start classifying every button as a text box.
  const probe = probeFromBridge(FIXTURE);
  assert.deepEqual(probe.inputs, []);
  assert.ok(probe.buttons.length > 0);
});

/* ── Focusing a panel before pressing something in it ─────────────────────── */

/**
 * A session act() can drive without a running app: it records every cursor call
 * in order, so a test can assert not just THAT a control was pressed but how
 * many times and after what.
 */
function fakeSession(probe) {
  const calls = [];
  return {
    pid: 1234,
    calls,
    probe: async () => probe,
    cursor: {
      raise: async () => { calls.push('raise'); },
      click: async (x, y) => { calls.push(`click ${x},${y}`); },
      type: async (t) => { calls.push(`type ${t}`); },
      enter: async () => { calls.push('enter'); },
    },
  };
}

const panel = {
  buttons: [
    { selector: 'imgui:1', text: 'Fit', disabled: false, screen: { x: 10, y: 20 } },
    { selector: 'imgui:2', text: 'More...', disabled: false, screen: { x: 30, y: 40 } },
  ],
  checkboxes: [], tabs: [], inputs: [], radios: [], selects: [], ports: [],
};

test('without focusFirst the target is pressed once and nothing else is touched', async () => {
  const s = fakeSession(panel);
  await act(s, { id: '10-more', action: 'click', selector: 'imgui:2', verify: false });
  assert.deepEqual(s.calls.filter((c) => c.startsWith('click')), ['click 30,40']);
});

test('focusFirst presses a neighbour before the target, and the target still only once', async () => {
  // The bug this exists for: ImGui spends the first press on focusing the panel,
  // so "More..." never opens. Pressing the TARGET twice is not the fix — when the
  // panel already had focus that would open the menu and immediately close it.
  const s = fakeSession(panel);
  await act(s, {
    id: '10-more', action: 'click', selector: 'imgui:2', focusFirst: 'imgui:1', verify: false,
  });
  assert.deepEqual(s.calls.filter((c) => c.startsWith('click')), ['click 10,20', 'click 30,40']);
});

test('a focusFirst that names nothing on screen fails loudly, naming the beat', async () => {
  // Silently skipping the focus click would resurrect the original bug in a form
  // nobody could see: the target press lands, does nothing, and reads as flake.
  const s = fakeSession(panel);
  await assert.rejects(
    () => act(s, {
      id: '10-more', action: 'click', selector: 'imgui:2', focusFirst: 'imgui:99', verify: false,
    }),
    /10-more/);
});

/* ── Waiting for a control that the app has not drawn yet ─────────────────── */

/** A session whose probe returns `absent` until the nth call, then `present`. */
function ripeningSession(absent, present, ripeAt) {
  let n = 0;
  const calls = [];
  return {
    pid: 1234,
    probes: () => n,
    calls,
    probe: async () => { n += 1; return n >= ripeAt ? present : absent; },
    cursor: {
      raise: async () => { calls.push('raise'); },
      click: async (x, y) => { calls.push(`click ${x},${y}`); },
      type: async () => { calls.push('type'); },
      enter: async () => { calls.push('enter'); },
    },
  };
}

const without = { buttons: [], checkboxes: [], tabs: [], inputs: [], radios: [], selects: [], ports: [] };
const withIt = { ...without, buttons: [{ selector: 'imgui:7', text: 'Forge Code', disabled: false, screen: { x: 5, y: 6 } }] };

test('waitFor returns once the control appears, and presses nothing', async () => {
  // The case it exists for: a model is still streaming its reply, and the button
  // beside the finished code block simply does not exist yet.
  const s = ripeningSession(without, withIt, 3);
  await act(s, { id: '38-await', action: 'waitFor', selector: 'imgui:7', timeout: 5 });
  assert.ok(s.probes() >= 3);
  assert.deepEqual(s.calls, []);
});

test('waitFor gives up loudly, naming the beat and the selector', async () => {
  // Quietly giving up would hand the next beat an app that is not ready and let
  // it take the blame for a failure that happened here.
  const s = ripeningSession(without, withIt, 10_000);
  await assert.rejects(
    () => act(s, { id: '38-await', action: 'waitFor', selector: 'imgui:7', timeout: 1 }),
    (e) => /38-await/.test(e.message) && /imgui:7/.test(e.message));
});

test('a waitFor with no selector is refused rather than waiting for nothing', async () => {
  const s = ripeningSession(without, withIt, 1);
  await assert.rejects(() => act(s, { id: '38-await', action: 'waitFor' }), /needs a selector/);
});
