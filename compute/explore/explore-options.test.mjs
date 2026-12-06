// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { optionTargets, optionControls, needsHarvest } from './explore-options.mjs';

const picker = (over = {}) => ({
  selector: '#graph',
  text: 'Graph',
  value: 'Select a graph…',
  options: ['Select a graph…', 'No saved graphs', 'alpha', 'beta', 'gamma'],
  disabled: false,
  ...over,
});

test('each real option other than the one showing is a place to look', () => {
  const targets = optionTargets({ selects: [picker()] });
  assert.deepEqual(targets.map((t) => t.text), ['alpha', 'beta', 'gamma']);
  assert.ok(targets.every((t) => t.kind === 'option' && t.selector === '#graph'));
});

test('a prompt or empty-state option is not a destination', () => {
  const texts = optionTargets({ selects: [picker()] }).map((t) => t.text);
  assert.equal(texts.includes('Select a graph…'), false);
  assert.equal(texts.includes('No saved graphs'), false);
});

test('the option already showing is not walked again', () => {
  const targets = optionTargets({ selects: [picker({ value: 'alpha' })] });
  assert.deepEqual(targets.map((t) => t.text), ['beta', 'gamma']);
});

test('a disabled or unanchored picker is skipped', () => {
  assert.deepEqual(optionTargets({ selects: [picker({ disabled: true })] }), []);
  assert.deepEqual(optionTargets({ selects: [picker({ selector: null })] }), []);
});

test('the LLM sees those options as choosable controls, with the picker to drive', () => {
  const controls = optionControls({ selects: [picker()] });
  assert.deepEqual(controls.map((c) => c.label), ['alpha', 'beta', 'gamma']);
  assert.ok(controls.every((c) => c.kind === 'option' && c.selector === '#graph'));
});

test('a combobox with no options yet is worth opening', () => {
  assert.equal(needsHarvest({ selector: '#g', options: [] }), true);
  assert.equal(needsHarvest({ selector: '#g', options: ['alpha'] }), false);
  assert.equal(needsHarvest({ selector: null, options: [] }), false);
});
