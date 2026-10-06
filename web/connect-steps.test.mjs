/**
 * The connect dialog shows exactly one of its three screens.
 *
 *   node --test web/connect-steps.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { panelVisibility, showStep, PANELS, DEFAULT_STEP } from './connect-steps.js';

const shownFor = (step) => {
  const v = panelVisibility(step);
  return Object.keys(v).filter((k) => v[k]);
};

test('each step shows its own panel and no other', () => {
  for (const name of Object.keys(PANELS)) {
    assert.deepEqual(shownFor(name), [name]);
  }
});

test('every panel is reported on, visible or not', () => {
  assert.deepEqual(
    Object.keys(panelVisibility('capture')).sort(),
    Object.keys(PANELS).sort(),
  );
});

test('an unknown step falls back rather than hiding every panel', () => {
  // All three hidden is an empty modal with no way out of it.
  for (const bad of ['typo', '', null, undefined, 'Capture']) {
    assert.deepEqual(shownFor(bad), [DEFAULT_STEP], `${JSON.stringify(bad)}`);
  }
});

test('the fallback is the URL form, the only step meaningful with no probe', () => {
  assert.equal(DEFAULT_STEP, 'probe');
});

test('a step named after an Object prototype key still falls back', () => {
  // `'constructor' in PANELS` is true, so `in` is the wrong test here.
  assert.deepEqual(shownFor('constructor'), [DEFAULT_STEP]);
  assert.deepEqual(shownFor('toString'), [DEFAULT_STEP]);
});

test('showStep hides every panel but the one asked for', () => {
  const nodes = { '#probeform': {}, '#capturestep': {}, '#setupstep': {} };
  showStep('setup', { find: (sel) => nodes[sel] });
  assert.deepEqual(
    { probe: nodes['#probeform'].hidden, capture: nodes['#capturestep'].hidden,
      setup: nodes['#setupstep'].hidden },
    { probe: true, capture: true, setup: false },
  );
});

test('showStep reports the step it actually showed, not the one requested', () => {
  const nodes = { '#probeform': {}, '#capturestep': {}, '#setupstep': {} };
  assert.equal(showStep('nonsense', { find: (sel) => nodes[sel] }), 'probe');
});

test('showStep announces the step only after the panel is visible', () => {
  // The capture step measures the laid-out width of its screenshot to place
  // hotspots, and a hidden panel measures zero — so the order is the contract.
  const nodes = { '#probeform': {}, '#capturestep': {}, '#setupstep': {} };
  let hiddenWhenCalled = null;
  showStep('capture', {
    find: (sel) => nodes[sel],
    onShow: () => { hiddenWhenCalled = nodes['#capturestep'].hidden; },
  });
  assert.equal(hiddenWhenCalled, false);
});

test('showStep tolerates a panel that is not in the document', () => {
  assert.equal(showStep('setup', { find: () => null }), 'setup');
});
