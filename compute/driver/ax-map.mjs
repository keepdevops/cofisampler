// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * An AX tree, as the probe object every planner already reads.
 *
 * ── Nothing here knows what the application is ────────────────────────────
 *
 * The rules are about ROLES and SHAPES — an OS-level vocabulary that means the
 * same thing in every Cocoa app — never about names. A branch naming a widget
 * would be the same mistake as a branch in the engine naming an application.
 *
 * ── AX's generosity is the hazard ─────────────────────────────────────────
 *
 * The ImGui bridge reported a FRAME: what was not drawn was not in the payload,
 * so the payload was implicitly filtered. AX reports the ENTIRE TREE — rows
 * scrolled out of a table, controls behind a collapsed disclosure, and every
 * item of every CLOSED menu. Their frames are stale or zero. Clicking one
 * operates whatever occupies those coordinates now, which films as a successful
 * press of the wrong control. Every filter below exists for that.
 */

import { bareLabel } from '../plan/refusals.mjs';

/** A rect this large is a window, a split group or a scroll region. */
export const CONTAINER_AREA = 0.5;

const BUTTONS = new Set(['AXButton', 'AXMenuItem', 'AXMenuBarItem', 'AXLink', 'AXToolbarButton']);
const SELECTS = new Set(['AXPopUpButton', 'AXComboBox']);
const INPUTS = new Set(['AXTextField', 'AXTextArea', 'AXSearchField']);

const area = (r) => (r ? Math.max(0, r.w) * Math.max(0, r.h) : 0);
const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/**
 * The rect the container rules are measured against.
 *
 * The app's focused window, else the union of on-screen rects, else nothing.
 * Recorded on the probe with WHICH was used, because "why was that control
 * dropped" is otherwise unanswerable and a silently wrong denominator drops
 * either everything or nothing.
 */
export function referenceRect(nodes) {
  const win = nodes.find((n) => n.role === 'AXWindow' && area(n.rect) > 0);
  if (win) return { ...win.rect, from: 'window' };

  const rects = nodes.map((n) => n.rect).filter((r) => r && area(r) > 0);
  if (!rects.length) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const w = Math.max(...rects.map((r) => r.x + r.w)) - x;
  const h = Math.max(...rects.map((r) => r.y + r.h)) - y;
  return { x, y, w, h, from: 'union' };
}

/** The nearest ancestor with one of these roles, or null. */
function ancestorRole(node, byIndex, roles) {
  let cur = byIndex.get(node.parent);
  while (cur) {
    if (roles.has(cur.role)) return cur;
    cur = byIndex.get(cur.parent);
  }
  return null;
}

const TAB_OR_RADIO = new Set(['AXTabGroup', 'AXRadioGroup']);

/**
 * A path from the root, by role and sibling ordinal.
 *
 * `AXWindow[0]/AXGroup[2]/AXButton[1]` — the ordinal counts siblings OF THE SAME
 * ROLE, so inserting a node of a different role does not shift it.
 */
function pathOf(node, byIndex) {
  const parts = [];
  let cur = node;
  while (cur && cur.parent !== -1) {
    const parent = byIndex.get(cur.parent);
    if (!parent) break;
    const sameRole = [...byIndex.values()]
      .filter((n) => n.parent === parent.i && n.role === cur.role)
      .sort((a, b) => a.i - b.i);
    parts.unshift(`${cur.role}[${sameRole.findIndex((n) => n.i === cur.i)}]`);
    cur = parent;
  }
  return parts.join('/');
}

/** Every node a selector names. Exactly one is the requirement, not the hope. */
export function resolve(selector, nodes) {
  const want = String(selector ?? '').replace(/^ax:/, '');
  if (!want) return [];
  const byIndex = new Map(nodes.map((n) => [n.i, n]));
  // Classified as identifier-vs-path by the presence of `/` or `[`: measured
  // across all three real trees, 0 of 498 AXIdentifiers contain either
  // character. If one ever did, it would be misclassified here, the uniqueness
  // proof in selectorFor would fail on it, and selectorFor would fall through
  // to a path — a more fragile selector, never a WRONG match, because this same
  // classification runs at proof time and at resolve time.
  if (!want.includes('/') && !want.includes('[')) {
    return nodes.filter((n) => n.identifier === want);
  }
  return nodes.filter((n) => pathOf(n, byIndex) === want);
}

/**
 * How this control will be named in beats.json.
 *
 * AXIdentifier first — stable across launches and app rebuilds, and present on
 * 82% of Finder's tree. Then a positional path. Each is PROVEN unique by
 * resolving it back — this looks like belt-and-braces and is not: when
 * uniqueness was merely assumed, every strategy still returned something
 * plausible and four distinct React Flow handles collapsed into one port, with
 * no error and no warning. Never role+title: that is the same trap wearing a
 * third costume.
 */
export function selectorFor(node, nodes, byIndex) {
  if (node.identifier) {
    const candidate = `ax:${node.identifier}`;
    const hits = resolve(candidate, nodes);
    if (hits.length === 1 && hits[0].i === node.i) return candidate;
  }
  const path = pathOf(node, byIndex);
  if (!path) return null;
  const candidate = `ax:${path}`;
  const hits = resolve(candidate, nodes);
  return hits.length === 1 && hits[0].i === node.i ? candidate : null;
}

export function probeFromTree(payload, opts = {}) {
  if (!payload || !Array.isArray(payload.nodes)) {
    throw new Error('ax: expected {pid, app, nodes[]} from the shim — got '
      + `${payload ? Object.keys(payload).join(',') : String(payload)}`);
  }
  const { nodes } = payload;
  const byIndex = new Map(nodes.map((n) => [n.i, n]));
  const reference = referenceRect(nodes);
  const refArea = Math.max(1, area(reference));

  const out = {
    buttons: [], checkboxes: [], tabs: [], inputs: [], radios: [],
    // AX has no landmark role in this mapping table — the key exists only so
    // plan-controls, which reads it unconditionally, cannot crash on undefined.
    selects: [], ports: [], scrollables: [], landmarks: [],
  };
  const text = [];
  const skipped = [];

  for (const node of nodes) {
    const rect = node.rect;

    if (node.role === 'AXStaticText') {
      const t = bareLabel(node.title || node.value || '');
      if (t) text.push(t);
      continue;
    }

    // Rule 2 before rule 1: a 0x0 rect has no area ratio worth computing, and
    // it is the commonest case by far — 125 of aigui's 143 nodes. Own rect
    // only, never the parent's: consulting the parent would keep Finder's
    // disabled "clear label" swatch, whose AXRadioGroup parent has a real
    // on-screen rect even though the swatch itself is parked at (0,1117) —
    // the identical coordinate aigui's 125 closed menu items report. Clicking
    // a 0x0 rect's centre means clicking its origin, and here that origin has
    // something else sitting at it: a press that films as success and hits
    // the wrong control, the worst failure mode this codebase has.
    if (!rect || rect.w <= 0 || rect.h <= 0) continue;
    if (reference && area(rect) / refArea >= CONTAINER_AREA) continue;
    if (reference && !overlaps(rect, reference)) continue;

    const inputable = INPUTS.has(node.role);
    const isScroll = node.role === 'AXScrollArea';
    const label = bareLabel(node.title || node.description || node.value || '');
    // An unlabelled BUTTON is both an unexplained click and unrefusable. A text
    // box legitimately draws no label of its own, so it is exempt — the same
    // exemption imgui.mjs makes for ImGui::InputText("##ChatInput"). A scroll
    // area is rarely titled and is not pressed, so it gets the same exemption.
    if (!label && !inputable && !isScroll) continue;

    const selector = selectorFor(node, nodes, byIndex);
    if (!selector) {
      // Reported, never silent. A thin video with no explanation reads as
      // cofisample having got worse rather than as an app cofisample cannot name.
      skipped.push({ role: node.role, text: label, why: 'no selector resolves to exactly this control' });
      continue;
    }

    const control = {
      selector,
      anchorText: label,
      role: node.role,
      subrole: node.subrole || null,
      text: label,
      disabled: node.enabled === false,
      rect,
      screen: { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 },
      node: node.i,
    };

    if (isScroll) {
      out.scrollables.push({ ...control, text: label || 'scroll area' });
    } else if (node.role === 'AXCheckBox') {
      out.checkboxes.push({ ...control, checked: node.value === '1' || node.value === '2' });
    } else if (node.role === 'AXRadioButton') {
      const group = ancestorRole(node, byIndex, TAB_OR_RADIO);
      // macOS models a tab as a radio button. The PARENT ROLE is the only thing
      // that separates them; a title never will.
      if (group?.role === 'AXTabGroup') out.tabs.push({ ...control, group: `node:${group.i}` });
      else out.radios.push({ ...control, group: group ? `node:${group.i}` : 'ungrouped' });
    } else if (SELECTS.has(node.role)) {
      out.selects.push({ ...control, value: node.value || null });
    } else if (inputable) {
      out.inputs.push(control);
    } else if (BUTTONS.has(node.role)) {
      out.buttons.push(control);
    }
  }

  return {
    ...out,
    skipped,
    url: opts.url || null,
    ready: null,
    viewport: reference ? { width: reference.w, height: reference.h } : { width: 0, height: 0 },
    window: reference,
    reference,
    // A native app has no <title> or meta tags, so the labels themselves are the
    // only copy there is — `cofisample script` writes the dialogue from this.
    copy: {
      title: payload.app || opts.title || null,
      brand: payload.app || null,
      h1: [], h2: [], h3: [],
      description: null,
      text: [...text, ...out.buttons.map((b) => b.text)].slice(0, 40),
    },
  };
}
