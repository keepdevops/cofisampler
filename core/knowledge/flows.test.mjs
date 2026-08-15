/**
 * Ranking hints from learned screen sequences.
 *
 *   node --test core/knowledge/flows.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { recordsFrom } from './records.mjs';
import { index } from './retrieve.mjs';
import { flowRankBoost, orderScreensByFlow } from './flows.mjs';

const STORE = {
  app: 'demo',
  flows: {
    'Home→Agents→Deploy': { screens: ['Home', 'Agents', 'Deploy'], seen: 4 },
    'Home→Settings': { screens: ['Home', 'Settings'], seen: 1 },
  },
};
const KNOWLEDGE = index(recordsFrom(STORE));

test('a learned flow boosts its next navigation label', () => {
  assert.ok(flowRankBoost(KNOWLEDGE, ['Home'], 'Agents') > 0);
  assert.equal(flowRankBoost(KNOWLEDGE, ['Home'], 'Billing'), 0);
});

test('a deeper prefix only boosts the step that follows it', () => {
  assert.ok(flowRankBoost(KNOWLEDGE, ['Home', 'Agents'], 'Deploy') > 0);
  assert.equal(flowRankBoost(KNOWLEDGE, ['Home'], 'Deploy'), 0);
});

test('orderScreensByFlow follows the best-known tour without dropping screens', () => {
  const screens = [
    { name: 'Home', probe: { ready: 'body' } },
    { name: 'Settings', probe: { ready: 'body' } },
    { name: 'Agents', probe: { ready: 'body' } },
    { name: 'Deploy', probe: { ready: 'body' } },
  ];
  const ordered = orderScreensByFlow(screens, KNOWLEDGE);
  assert.deepEqual(ordered.map((s) => s.name), ['Home', 'Agents', 'Deploy', 'Settings']);
});

test('with no matching flow the explore order is kept', () => {
  const screens = [
    { name: 'Start', probe: { ready: 'body' } },
    { name: 'Beta', probe: { ready: 'body' } },
    { name: 'Alpha', probe: { ready: 'body' } },
  ];
  assert.deepEqual(orderScreensByFlow(screens, KNOWLEDGE), screens);
});
