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
