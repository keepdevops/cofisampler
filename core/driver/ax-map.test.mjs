// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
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
  // path. Finder's Tags row is a real AXRadioGroup.
  //
  // Seven, not the eight AXRadioButtons in the tree: the "Add "" label" swatch
  // is 0x0 at (0,1117) — the same parking coordinate aigui's 125 closed menu
  // items report — so the zero-rect rule drops it. Asserting the property
  // rather than the count is the point: every radio cofisample offers must be
  // something a cursor can actually be sent to.
  const probe = probeFromTree(FINDER);
  assert.equal(probe.radios.length, 7);
  assert.ok(probe.radios.every((r) => r.rect.w > 0 && r.rect.h > 0),
    'a radio with no area cannot be clicked');
  assert.ok(probe.radios.every((r) => r.group), 'every radio names its group');
});

test('an element parked offscreen at 0x0 is dropped whatever its parent looks like', () => {
  // Finder's empty-label swatch sits inside an AXRadioGroup that has a real
  // on-screen rect, so a rule that consults the parent would keep it. Clicking
  // a 0x0 rect means clicking its origin — here a parking coordinate with
  // something else at it — which films as a successful press of the wrong
  // control.
  const probe = probeFromTree({
    pid: 1, app: 'x',
    nodes: [
      { i: 0, parent: -1, depth: 0, role: 'AXApplication' },
      { i: 1, parent: 0, depth: 1, role: 'AXWindow', rect: { x: 0, y: 0, w: 800, h: 600 } },
      { i: 2, parent: 1, depth: 2, role: 'AXRadioGroup', rect: { x: 0, y: 100, w: 194, h: 48 } },
      { i: 3, parent: 2, depth: 3, role: 'AXRadioButton', title: 'Parked', rect: { x: 0, y: 1117, w: 0, h: 0 } },
      { i: 4, parent: 2, depth: 3, role: 'AXRadioButton', title: 'Real', rect: { x: 0, y: 100, w: 24, h: 22 } },
    ],
  });
  assert.deepEqual(probe.radios.map((r) => r.text), ['Real']);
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

/* ── Identity: the recurring bug, fourth costume ──────────────────────────── */

import { selectorFor, resolve } from './ax-map.mjs';

test('an AXIdentifier is used when it is unique', () => {
  const probe = probeFromTree({
    pid: 1, app: 'x',
    nodes: [
      { i: 0, parent: -1, depth: 0, role: 'AXApplication' },
      { i: 1, parent: 0, depth: 1, role: 'AXWindow', rect: { x: 0, y: 0, w: 800, h: 600 } },
      { i: 2, parent: 1, depth: 2, role: 'AXButton', title: 'Run', identifier: 'run-btn', rect: { x: 0, y: 0, w: 40, h: 20 } },
    ],
  });
  assert.equal(probe.buttons[0].selector, 'ax:run-btn');
});

test('a DUPLICATED AXIdentifier falls through to the path', () => {
  // Four React Flow handles all answered to div.react-flow__handle, produced the
  // identical dedupe key, and collapsed to one port — so no connection could
  // ever be filmed on a node editor. No error, no warning. Uniqueness is proven
  // here, not assumed, for exactly that reason.
  const probe = probeFromTree({
    pid: 1, app: 'x',
    nodes: [
      { i: 0, parent: -1, depth: 0, role: 'AXApplication' },
      { i: 1, parent: 0, depth: 1, role: 'AXWindow', rect: { x: 0, y: 0, w: 800, h: 600 } },
      { i: 2, parent: 1, depth: 2, role: 'AXButton', title: 'A', identifier: 'cell', rect: { x: 0, y: 0, w: 40, h: 20 } },
      { i: 3, parent: 1, depth: 2, role: 'AXButton', title: 'B', identifier: 'cell', rect: { x: 50, y: 0, w: 40, h: 20 } },
    ],
  });
  const sels = probe.buttons.map((b) => b.selector);
  assert.equal(new Set(sels).size, 2, `selectors collided: ${sels.join(' ')}`);
  assert.ok(sels.every((s) => s.startsWith('ax:AX')), `expected paths, got ${sels.join(' ')}`);
});

test('every selector resolves to exactly one node', () => {
  // The property sel() proves in probe-controls.mjs. Checked across all three
  // real trees, because a synthetic fixture cannot produce the collisions a real
  // application does.
  for (const [name, tree] of [['aigui', AIGUI], ['finder', FINDER], ['electron', ELECTRON]]) {
    const probe = probeFromTree(tree);
    const controls = ['buttons', 'checkboxes', 'tabs', 'inputs', 'radios', 'selects']
      .flatMap((k) => probe[k]);
    for (const c of controls) {
      assert.equal(resolve(c.selector, tree.nodes).length, 1,
        `${name}: ${c.selector} ("${c.text}") resolves to ${resolve(c.selector, tree.nodes).length}`);
    }
  }
});

test('a control cofisample cannot locate is dropped AND reported, never silently omitted', () => {
  // Reaching the drop branch needs a node whose parent is missing from the
  // payload: pathOf breaks, the path is empty, and no strategy names it. A
  // truncated or malformed tree does exactly this.
  //
  // The report is the point. A control that vanished with no entry in `skipped`
  // would leave a thinner video and nothing to explain it — which reads as
  // cofisample having got worse, rather than as an app it could not name.
  const probe = probeFromTree({
    pid: 1, app: 'x',
    nodes: [
      { i: 0, parent: -1, depth: 0, role: 'AXApplication' },
      { i: 1, parent: 0, depth: 1, role: 'AXWindow', rect: { x: 0, y: 0, w: 800, h: 600 } },
      { i: 2, parent: 1, depth: 2, role: 'AXButton', title: 'Findable', rect: { x: 0, y: 0, w: 40, h: 20 } },
      // parent 99 does not exist in this payload
      { i: 3, parent: 99, depth: 2, role: 'AXButton', title: 'Orphan', rect: { x: 50, y: 0, w: 40, h: 20 } },
    ],
  });
  assert.deepEqual(probe.buttons.map((b) => b.text), ['Findable']);
  assert.equal(probe.skipped.length, 1, 'the orphan was dropped without being reported');
  assert.equal(probe.skipped[0].text, 'Orphan');
  assert.match(probe.skipped[0].why, /selector|locate|unique/i);
});

test('a control carries the label it was anchored to', () => {
  // A positional path is precise but not stable; a label is stable but not
  // unique. Storing only the path means a shifted tree silently clicks the
  // NEIGHBOUR — a successful press of the wrong control, which is the worst
  // failure this codebase has. act() asserts the label still matches.
  const probe = probeFromTree({
    pid: 1, app: 'x',
    nodes: [
      { i: 0, parent: -1, depth: 0, role: 'AXApplication' },
      { i: 1, parent: 0, depth: 1, role: 'AXWindow', rect: { x: 0, y: 0, w: 800, h: 600 } },
      { i: 2, parent: 1, depth: 2, role: 'AXButton', title: 'Deploy', rect: { x: 0, y: 0, w: 40, h: 20 } },
    ],
  });
  assert.equal(probe.buttons[0].anchorText, 'Deploy');
});
