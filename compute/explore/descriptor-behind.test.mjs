// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readControl, READ_CONTROL_SRC, DESCRIPTOR_ATTRS, DESCRIPTOR_KEYS, isComplete } from './descriptor.mjs';

// The in-page half of compute/plan/plan-disclosure.mjs: readControl writes `behind`,
// the open disclosure a control sits inside. Without it, a session in an open
// ⟲ Prompt History dropdown was planned as a bare press and failed in capture
// with "nothing matches button.cf-sessions__item" (83-do-2).
//
// A fake DOM rather than jsdom, like collectors.test.mjs: it implements exactly
// what readControl touches, so a new DOM call shows up here as a TypeError.

/** Matches the handful of selectors readControl uses: tags, [attr="v"], commas. */
const matches = (n, sel) => sel.split(',').map((s) => s.trim()).some((s) => {
  const attr = s.match(/^\[([\w-]+)="([^"]*)"\]$/);
  if (attr) return n.attrs[attr[1]] === attr[2];
  return n.tag === s;
});

function node(tag, attrs = {}, children = [], text = '') {
  const n = {
    tag, attrs, children, parentElement: null, ownerDocument: null,
    tagName: tag.toUpperCase(),
    getAttribute: (a) => (Object.hasOwn(attrs, a) ? attrs[a] : null),
    get innerText() { return text || children.map((c) => c.innerText).join(' '); },
    contains: (o) => { for (let x = o; x; x = x.parentElement) if (x === n) return true; return false; },
    closest: (sel) => { for (let x = n; x; x = x.parentElement) if (matches(x, sel)) return x; return null; },
    querySelectorAll: (sel) => {
      const out = [];
      const walk = (x) => { for (const c of x.children) { if (matches(c, sel)) out.push(c); walk(c); } };
      walk(n);
      return out;
    },
  };
  for (const c of children) c.parentElement = n;
  return n;
}

function documentOf(root) {
  const doc = {
    querySelectorAll: (sel) => [...(matches(root, sel) ? [root] : []), ...root.querySelectorAll(sel)],
    getElementById: (id) => doc.querySelectorAll(`[id="${id}"]`)[0] || null,
  };
  const own = (x) => { x.ownerDocument = doc; x.children.forEach(own); };
  own(root);
  return doc;
}

/** The SessionSwitcher, as rendered with the menu open. No aria-controls. */
function sessionSwitcher({ open = true } = {}) {
  const toggle = node('button', { 'aria-haspopup': 'listbox', 'aria-expanded': String(open) },
    [], '⟲ Prompt History 3');
  const session = node('button', { class: 'cf-sessions__item' }, [], 'Give me an estimate…');
  const menu = node('ul', { role: 'listbox' }, [node('li', { role: 'option' }, [session])]);
  const root = node('div', { class: 'cf-sessions' }, open ? [toggle, menu] : [toggle]);
  documentOf(node('body', {}, [node('main', {}, [root])]));
  return { toggle, session };
}

test('behind is a declared key, so a collector that forgets it is incomplete', () => {
  // A missing field reads as NO — "not behind anything" — which is the very
  // bug. Declared, it is caught by isComplete like every other field.
  assert.ok(DESCRIPTOR_KEYS.includes('behind'));
  const { behind, ...rest } = readControl(node('button'), DESCRIPTOR_ATTRS);
  assert.equal(behind, null);
  assert.equal(isComplete(rest), false);
});

test('a control in plain view is behind nothing', () => {
  const { toggle } = sessionSwitcher();
  assert.equal(readControl(toggle, DESCRIPTOR_ATTRS).behind, null);
});

test('a control in an open listbox names the disclosure that opened it', () => {
  const { session } = sessionSwitcher();
  assert.deepEqual(readControl(session, DESCRIPTOR_ATTRS).behind,
    { text: '⟲ Prompt History 3', ariaControls: null });
});

test('aria-controls links a panel to its opener when there is no menu role', () => {
  const rename = node('button', {}, [], 'Rename');
  const panel = node('div', { id: 'menu-7' }, [rename]);
  const toggle = node('button', { 'aria-expanded': 'true', 'aria-controls': 'menu-7' }, [], 'Actions ▾');
  documentOf(node('body', {}, [toggle, node('section', {}, [panel])]));
  assert.deepEqual(readControl(rename, DESCRIPTOR_ATTRS).behind,
    { text: 'Actions ▾', ariaControls: 'menu-7' });
});

test('an expanded accordion elsewhere on the page does not claim every button', () => {
  // No menu role, no aria-controls pointing at us: an open nav section is not
  // what this button lives behind, and planning a press of it would close it.
  const nav = node('button', { 'aria-expanded': 'true' }, [], 'Projects');
  const run = node('button', {}, [], 'Run');
  documentOf(node('body', {}, [nav, node('main', {}, [run])]));
  assert.equal(readControl(run, DESCRIPTOR_ATTRS).behind, null);
});

test('the reader still works after the trip into the page', () => {
  const rebuilt = new Function(`return (${READ_CONTROL_SRC})`)();
  const { session } = sessionSwitcher();
  assert.equal(rebuilt(session, DESCRIPTOR_ATTRS).behind.text, '⟲ Prompt History 3');
});
