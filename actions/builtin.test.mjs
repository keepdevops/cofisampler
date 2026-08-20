/**
 * Which element a click beat actually aims at.
 *
 * The selector is often a `#root > … > nth-child` path. Capture used to treat
 * that as an id, drop the label, and click whatever currently sat in that
 * child index — Graph and Fix filmed as success and changed nothing.
 *
 *   node --test actions/builtin.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clickNeedle } from './builtin.mjs';

test('a path selector uses the beat text so the named button is the one clicked', () => {
  assert.equal(clickNeedle({
    selector: '#root > header > button:nth-child(3)',
    text: 'Graph',
  }), 'Graph');
});

test('a path with only a label still filters — existing beats never stored text', () => {
  assert.equal(clickNeedle({
    selector: '#root > header > button:nth-child(2)',
    label: 'Fix / Convert',
  }), 'Fix / Convert');
});

test('a real id does not filter by a glyph label that hasText would miss', () => {
  assert.equal(clickNeedle({ selector: '#theme', label: '🌙' }), null);
  assert.equal(clickNeedle({ selector: '[data-testid="go"]', label: 'Go' }), null);
});
