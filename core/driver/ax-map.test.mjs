/**
 * Mapping an AX tree onto the probe object every planner already reads.
 *
 * All three fixtures are REAL trees, dumped from running applications on
 * 2026-08-11 — nothing here is invented, because the whole risk in this mapping
 * is that AX behaves differently from how the documentation reads.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { probeFromTree } from './ax-map.mjs';

const load = (n) => JSON.parse(readFileSync(new URL(`./ax-${n}.fixture.json`, import.meta.url)));
const AIGUI = load('aigui');
const FINDER = load('finder');
const ELECTRON = load('electron');

/* ── Every key exists, always ─────────────────────────────────────────────── */

test('every list a planner reads exists even when empty', () => {
  // `undefined` here becomes a crash deep inside plan-controls, a long way from
  // the cause. ports is always empty: AX has no notion of a graph connection.
  const probe = probeFromTree(ELECTRON);
  for (const k of ['buttons', 'checkboxes', 'tabs', 'inputs', 'radios',
                   'selects', 'ports', 'scrollables', 'landmarks']) {
    assert.ok(Array.isArray(probe[k]), `${k} is not an array`);
  }
  assert.deepEqual(probe.ports, []);
});

/* ── Roles ────────────────────────────────────────────────────────────────── */

test('a radio group becomes radios, not buttons', () => {
  // The gap this driver exists to close: the ImGui hook cannot report radios,
  // selects or tabs at all, so plan-controls has nothing to tick on the native
  // path. Finder's sidebar carries a real AXRadioGroup with 8 children.
  const probe = probeFromTree(FINDER);
  assert.ok(probe.radios.length >= 8, `expected >=8 radios, got ${probe.radios.length}`);
  assert.ok(probe.radios.every((r) => r.group), 'every radio names its group');
});

test('a tab is a radio button whose parent is a tab group', () => {
  // macOS models a tab as a radio; the PARENT ROLE is the only thing separating
  // them, which is why the mapping walks parents instead of matching titles.
  const probe = probeFromTree({
    pid: 1, app: 'x',
    nodes: [
      { i: 0, parent: -1, depth: 0, role: 'AXApplication' },
      { i: 1, parent: 0, depth: 1, role: 'AXWindow', rect: { x: 0, y: 0, w: 800, h: 600 } },
      { i: 2, parent: 1, depth: 2, role: 'AXTabGroup', rect: { x: 0, y: 0, w: 400, h: 30 } },
      { i: 3, parent: 2, depth: 3, role: 'AXRadioButton', title: 'General', rect: { x: 0, y: 0, w: 80, h: 24 } },
      { i: 4, parent: 1, depth: 2, role: 'AXRadioGroup', rect: { x: 0, y: 100, w: 200, h: 60 } },
      { i: 5, parent: 4, depth: 3, role: 'AXRadioButton', title: 'Weekly', rect: { x: 0, y: 100, w: 80, h: 24 } },
    ],
  });
  assert.deepEqual(probe.tabs.map((t) => t.text), ['General']);
  assert.deepEqual(probe.radios.map((r) => r.text), ['Weekly']);
});

/* ── Containers, by shape and never by name ───────────────────────────────── */

test('a menu item whose menu is closed is not on screen, so it is dropped', () => {
  // The spike's sharpest finding: aigui reports 125 AXMenuItems whose menus are
  // CLOSED, every one at 0x0. Without this rule a beat anchors to something that
  // is not on screen, the click lands on nothing, and the tour reports success.
  const probe = probeFromTree(AIGUI);
  const zeroSized = probe.buttons.filter((b) => b.rect.w === 0 || b.rect.h === 0);
  assert.deepEqual(zeroSized, [], `${zeroSized.length} zero-sized controls survived`);
});

test('an ImGui window offers nothing but chrome, and says so honestly', () => {
  // AX cannot see inside a Dear ImGui surface. 143 nodes, and the window's four
  // children are all title-bar chrome. The driver must not pretend otherwise.
  const probe = probeFromTree(AIGUI);
  assert.ok(probe.buttons.length <= 3,
    `expected chrome only, got ${probe.buttons.map((b) => b.text).join(', ')}`);
});

test('a region the size of the window is scenery, whatever it is called', () => {
  const probe = probeFromTree({
    pid: 1, app: 'x',
    nodes: [
      { i: 0, parent: -1, depth: 0, role: 'AXApplication' },
      { i: 1, parent: 0, depth: 1, role: 'AXWindow', rect: { x: 0, y: 0, w: 1000, h: 800 } },
      { i: 2, parent: 1, depth: 2, role: 'AXButton', title: 'Everything', rect: { x: 0, y: 0, w: 1000, h: 780 } },
      { i: 3, parent: 1, depth: 2, role: 'AXButton', title: 'Run', rect: { x: 10, y: 10, w: 40, h: 18 } },
    ],
  });
  assert.deepEqual(probe.buttons.map((b) => b.text), ['Run']);
});

test('an app with no window still has a reference rect, and records which', () => {
  // Not hypothetical: the recorded Finder tree has 341 nodes and ZERO AXWindow,
  // because no Finder window was open. Two of the three container rules are
  // stated relative to a window, so without a fallback they have no denominator.
  const probe = probeFromTree(FINDER);
  assert.ok(probe.reference, 'probe records the rect the rules were measured against');
  assert.ok(['window', 'union', 'display'].includes(probe.reference.from),
    `unexpected reference source ${probe.reference.from}`);
  assert.equal(probe.reference.from, 'union');
});

/* ── Labels ───────────────────────────────────────────────────────────────── */

test('a label may come from title, description or value', () => {
  // Three chances where ImGui had one. Still dropped when all three are empty
  // and it is not a text box: an unlabelled button can neither be explained to a
  // viewer nor matched by the refusal list, which matches on bareLabel().
  const probe = probeFromTree({
    pid: 1, app: 'x',
    nodes: [
      { i: 0, parent: -1, depth: 0, role: 'AXApplication' },
      { i: 1, parent: 0, depth: 1, role: 'AXWindow', rect: { x: 0, y: 0, w: 800, h: 600 } },
      { i: 2, parent: 1, depth: 2, role: 'AXButton', description: 'Close tab', rect: { x: 0, y: 0, w: 20, h: 20 } },
      { i: 3, parent: 1, depth: 2, role: 'AXButton', rect: { x: 30, y: 0, w: 20, h: 20 } },
      { i: 4, parent: 1, depth: 2, role: 'AXTextField', rect: { x: 60, y: 0, w: 200, h: 24 } },
    ],
  });
  assert.deepEqual(probe.buttons.map((b) => b.text), ['Close tab']);
  assert.equal(probe.inputs.length, 1, 'an unlabelled text box is still typeable');
});

test('disabled comes from AXEnabled, and a disabled control is still reported', () => {
  // Reported, not dropped: plan-screen needs to know a control exists before it
  // can plan the beat that enables it.
  const probe = probeFromTree({
    pid: 1, app: 'x',
    nodes: [
      { i: 0, parent: -1, depth: 0, role: 'AXApplication' },
      { i: 1, parent: 0, depth: 1, role: 'AXWindow', rect: { x: 0, y: 0, w: 800, h: 600 } },
      { i: 2, parent: 1, depth: 2, role: 'AXButton', title: 'Deploy', enabled: false, rect: { x: 0, y: 0, w: 60, h: 20 } },
    ],
  });
  assert.equal(probe.buttons[0].disabled, true);
});
