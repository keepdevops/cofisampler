// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * A connect beat names both ends twice: a selector, and the node the port
 * belongs to. The selector is a path captured at probe time. The name is what
 * the graph still calls that node after a sibling panel has mounted and every
 * nth-child index has moved.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usableNodeName, pickPortByName } from './connect-port.mjs';

const ports = [
  { node: 'architect', side: 'source', selector: 'div:nth-child(6) .architect' },
  { node: 'database', side: 'source', selector: 'div:nth-child(6) .database' },
  { node: 'reasoner', side: 'target', selector: 'div:nth-child(6) .reasoner' },
];

test('a node name is usable; a selector or a coordinate is not', () => {
  assert.equal(usableNodeName('architect'), 'architect');
  assert.equal(usableNodeName('  reasoner  '), 'reasoner');
  assert.equal(usableNodeName('div:nth-child(5) > span:nth-child(1)'), null);
  assert.equal(usableNodeName('node@312,140'), null);
  assert.equal(usableNodeName(''), null);
  assert.equal(usableNodeName(null), null);
});

test('the named node\'s port is found after the path has moved', () => {
  // The beat still holds the path from before a panel mounted. The live ports
  // are under a different index; the node is still called architect.
  const got = pickPortByName(ports, 'architect', 'source');
  assert.equal(got.selector, 'div:nth-child(6) .architect');
});

test('from prefers the source port and to prefers the target', () => {
  const both = [
    { node: 'transform', side: 'target', selector: '#in' },
    { node: 'transform', side: 'source', selector: '#out' },
  ];
  assert.equal(pickPortByName(both, 'transform', 'source').selector, '#out');
  assert.equal(pickPortByName(both, 'transform', 'target').selector, '#in');
});

test('a node with one handle is that handle, whichever side was asked for', () => {
  // cofiswarm draws one handle per node and infers direction from position.
  const one = [{ node: 'architect', side: null, selector: '#h' }];
  assert.equal(pickPortByName(one, 'architect', 'source').selector, '#h');
  assert.equal(pickPortByName(one, 'architect', 'target').selector, '#h');
});

test('two nodes with the same name are refused rather than guessed', () => {
  const dup = [
    { node: 'worker', side: 'source', selector: '#a' },
    { node: 'worker', side: 'source', selector: '#b' },
  ];
  assert.equal(pickPortByName(dup, 'worker', 'source'), null);
});

test('a missing name matches nothing', () => {
  assert.equal(pickPortByName(ports, 'loader', 'source'), null);
  assert.equal(pickPortByName(ports, null, 'source'), null);
});
