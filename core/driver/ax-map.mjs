/**
 * An AX tree, as the probe object every planner already reads.
 *
 * ── Nothing here knows what the application is ────────────────────────────
 *
 * The rules are about ROLES and SHAPES — an OS-level vocabulary that means the
 * same thing in every Cocoa app — never about names. A branch naming a widget
 * would be the same mistake as a branch in core/ naming an application.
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

import { bareLabel } from '../refusals.mjs';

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
    selects: [], ports: [], scrollables: [], landmarks: [],
  };
  const text = [];

  for (const node of nodes) {
    const rect = node.rect;

    if (node.role === 'AXStaticText') {
      const t = bareLabel(node.title || node.value || '');
      if (t) text.push(t);
      continue;
    }
    if (node.role === 'AXScrollArea' && rect) {
      out.scrollables.push({ selector: null, text: bareLabel(node.title || '') || 'scroll area', rect });
      continue;
    }

    // A 0x0 rect is ambiguous by itself — aigui's 125 closed menu items are
    // 0x0 *and* their immediate parent (the closed AXMenu) is also 0x0, which
    // is what actually means "not on screen." Finder's disabled "clear label"
    // swatch is 0x0 too, but its parent AXRadioGroup has a real, on-screen
    // rect: AX simply never computed a frame for a disabled swatch, the group
    // around it is still visible. The immediate parent only, not the whole
    // ancestor chain — the menu bar itself is always on screen, so walking all
    // the way up would resurrect every closed submenu's items too.
    const parent = byIndex.get(node.parent);
    const parentOnScreen = parent && area(parent.rect) > 0;
    const validRect = rect && rect.w > 0 && rect.h > 0;
    if (!validRect && !parentOnScreen) continue;
    if (validRect && reference && area(rect) / refArea >= CONTAINER_AREA) continue;
    if (validRect && reference && !overlaps(rect, reference)) continue;

    const inputable = INPUTS.has(node.role);
    const label = bareLabel(node.title || node.description || node.value || '');
    // An unlabelled BUTTON is both an unexplained click and unrefusable. A text
    // box legitimately draws no label of its own, so it is exempt — the same
    // exemption imgui.mjs makes for ImGui::InputText("##ChatInput").
    if (!label && !inputable) continue;

    // Every survivor gets an output rect even when AX never computed one
    // (only bare AXApplication roots lack `rect` in the fixtures, and those
    // never reach here — this guard is for whatever payload turns up next).
    const outRect = rect || { x: 0, y: 0, w: 0, h: 0 };
    const control = {
      selector: null,                 // Task 5
      role: node.role,
      subrole: node.subrole || null,
      text: label,
      disabled: node.enabled === false,
      rect: outRect,
      screen: { x: outRect.x + outRect.w / 2, y: outRect.y + outRect.h / 2 },
      node: node.i,
    };

    if (node.role === 'AXCheckBox') {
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
    url: opts.url || null,
    ready: null,
    viewport: reference ? { width: reference.w, height: reference.h } : { width: 0, height: 0 },
    window: reference,
    reference,
    // A native app has no <title> or meta tags, so the labels themselves are the
    // only copy there is — `herocap script` writes the dialogue from this.
    copy: {
      title: payload.app || opts.title || null,
      brand: payload.app || null,
      h1: [], h2: [], h3: [],
      description: null,
      text: [...text, ...out.buttons.map((b) => b.text)].slice(0, 40),
    },
  };
}
