// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 *   node --test compute/explore/tour-map.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tourMap } from './tour-map.mjs';

const beat = (over) => ({ id: 'x', action: 'hold', chapter: 'App', ...over });

test('chapters become nodes in play order', () => {
  const { nodes } = tourMap([
    beat({ id: '01-open', chapter: 'App', action: 'hold' }),
    beat({ id: '10-see', chapter: 'Home', action: 'hover', caption: 'Home' }),
    beat({ id: '20-to-1', chapter: 'Invoices', action: 'click', text: 'Invoices' }),
    beat({ id: '99-outro', chapter: 'App', action: 'hold' }),
  ]);
  assert.deepEqual(nodes.map((n) => n.chapter), ['App', 'Home', 'Invoices', 'App']);
  assert.equal(nodes[0].kind, 'bookend');
  assert.equal(nodes.at(-1).kind, 'bookend');
  assert.equal(nodes[1].kind, 'screen');
});

test('a lone chapter is a bookend', () => {
  const { nodes } = tourMap([beat({ id: '01-open', action: 'hold' })]);
  assert.equal(nodes[0].kind, 'bookend');
});

test('bookends drop hold and hover; screens keep the verbs', () => {
  const { nodes } = tourMap([
    beat({ id: '01-open', chapter: 'App', action: 'hold', caption: 'Hi' }),
    beat({
      id: '20-to-1', chapter: 'Work', action: 'click', text: 'Run',
    }),
    beat({ id: '20-ask', chapter: 'Work', action: 'type', text: 'hello' }),
    beat({ id: '20-see', chapter: 'Work', action: 'hover', caption: 'Work' }),
    beat({ id: '99-outro', chapter: 'App', action: 'hold' }),
  ]);
  assert.deepEqual(nodes[0].actions, []);
  assert.deepEqual(nodes[1].actions.map((a) => `${a.action}:${a.label}`),
    ['click:Run', 'type:hello', 'hover:Work']);
});

test('an edge is labeled by the arrival beat of the next chapter', () => {
  const { edges } = tourMap([
    beat({ id: '01-open', chapter: 'App', action: 'hold' }),
    beat({ id: '20-back-1', chapter: 'Detail', action: 'goto', url: 'http://x/' }),
    beat({ id: '20-to-1', chapter: 'Detail', action: 'click', text: 'Open' }),
    beat({ id: '99-outro', chapter: 'App', action: 'hold' }),
  ]);
  assert.equal(edges[0].from, 'App');
  assert.equal(edges[0].to, 'Detail');
  assert.equal(edges[0].action, 'goto');
  assert.equal(edges[1].to, 'App');
});

test('without a to/back id, the first non-hold beat labels the edge', () => {
  const { edges } = tourMap([
    beat({ id: 'a', chapter: 'A', action: 'hold' }),
    beat({ id: 'b', chapter: 'B', action: 'scroll', caption: 'Read it' }),
  ]);
  assert.equal(edges[0].action, 'scroll');
  assert.equal(edges[0].label, 'Read it');
});

test('empty beats are an empty map', () => {
  assert.deepEqual(tourMap([]), { nodes: [], edges: [] });
  assert.deepEqual(tourMap(null), { nodes: [], edges: [] });
});
