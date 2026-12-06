// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * How the Help dialog paints topics loaded from GET /api/help.
 *
 * A tiny document stub: web/*.js is not executed by a browser under npm test,
 * and this repo does not depend on jsdom. The stub is just enough for fillHelp.
 *
 *   node --test web/help.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

function element(tag) {
  const children = [];
  const node = {
    tagName: String(tag).toUpperCase(),
    className: '',
    _text: '',
    type: '',
    title: '',
    dataset: {},
    children,
    onclick: null,
    classList: {
      toggle(cls, on) {
        const p = new Set((node.className || '').split(/\s+/).filter(Boolean));
        if (on) p.add(cls); else p.delete(cls);
        node.className = [...p].join(' ');
      },
    },
    append(...xs) { children.push(...xs); },
    replaceChildren(...xs) {
      children.length = 0;
      children.push(...xs);
    },
    querySelectorAll(sel) {
      if (sel === 'button') return children.filter((c) => c.tagName === 'BUTTON');
      return [];
    },
    click() { node.onclick?.(); },
  };
  Object.defineProperty(node, 'textContent', {
    get() {
      if (children.length) return children.map((c) => c.textContent).join('\n');
      return node._text;
    },
    set(v) { node._text = String(v ?? ''); },
  });
  return node;
}

globalThis.document = { createElement: (tag) => element(tag) };

const { fillHelp } = await import('./help.js');

test('fillHelp paints every topic id and switches the body', () => {
  const nav = element('nav');
  const body = element('div');
  const topics = [
    { id: 'path', title: 'Show a flow', lines: ['--path "A, B"', '', 'selectOption'] },
    { id: 'llm', title: 'A model', lines: ['both fields'] },
  ];
  fillHelp(topics, { nav, body, start: 'path' });
  const buttons = nav.querySelectorAll('button');
  assert.equal(buttons.length, 2);
  assert.equal(buttons[0].dataset.id, 'path');
  assert.match(body.textContent, /Show a flow/);
  assert.match(body.textContent, /--path/);
  buttons[1].click();
  assert.match(body.textContent, /A model/);
  assert.match(body.textContent, /both fields/);
});

test('fillHelp refuses an empty topic list rather than a blank panel', () => {
  assert.throws(() => fillHelp([], { nav: element('nav'), body: element('div') }), /no topics/);
});
