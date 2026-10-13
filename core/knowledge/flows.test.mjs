// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Ranking hints from learned screen sequences.
 *
 *   node --test core/knowledge/flows.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { recordsFrom } from './records.mjs';
import { index } from './retrieve.mjs';
import { flowRankBoost, orderScreensByFlow, confidence } from './flows.mjs';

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

// A --path the operator typed arrives on the first tour, when everything
// discovery found has seen: 1 and nothing distinguishes the routes. If the
// declared one did not outrank a walk that merely happened twice, naming the
// route would buy nothing until the third run — which is after the demo.
test('a route the operator declared outranks one discovery merely walked', () => {
  const store = {
    app: 'demo',
    flows: {
      'Home→Reports': { screens: ['Home', 'Reports'], seen: 3 },
      'Home→Launch': { screens: ['Home', 'Launch'], seen: 1, declared: true },
    },
  };
  const knowledge = index(recordsFrom(store));
  assert.ok(
    flowRankBoost(knowledge, ['Home'], 'Launch') > flowRankBoost(knowledge, ['Home'], 'Reports'),
    'the named route wins on the first tour after it was named',
  );
});

test('declaring a route adds to the count rather than replacing it', () => {
  // So a declared route that keeps working still climbs, and one the app has
  // outgrown is eventually overtaken by an order that actually holds.
  assert.ok(confidence({ seen: 2, declared: true }) > confidence({ seen: 1, declared: true }));
  assert.equal(confidence({ seen: 1 }), 1);
  assert.equal(confidence({}), 1, 'a flow with no count is still worth something');
});

test('a route that reached the payoff outranks one merely walked more often', () => {
  // The self-learning half of the loop. Between a route walked four times that
  // demonstrated nothing and one walked twice that both times ended with Launch
  // visibly working, the second is the tour worth repeating.
  assert.ok(confidence({ seen: 2, payoffs: 2 }) > confidence({ seen: 4 }));
  assert.ok(confidence({ seen: 1, payoffs: 1 }) > confidence({ seen: 1 }));
});

test('a payoff counts for less than a person naming the route', () => {
  // An operator naming the path is intent about the whole demo; a payoff is
  // evidence about one lap. Strong, but it should accumulate rather than settle
  // it outright.
  assert.ok(confidence({ seen: 1, declared: true }) > confidence({ seen: 1, payoffs: 1 }));
});

test('a flow that paid off orders the screens ahead of a better-worn one', () => {
  const store = {
    app: 'demo',
    flows: {
      'Home→Settings→Billing': { screens: ['Home', 'Settings', 'Billing'], seen: 5 },
      'Home→Agents→Deploy': { screens: ['Home', 'Agents', 'Deploy'], seen: 1, payoffs: 2 },
    },
  };
  const screens = ['Home', 'Billing', 'Settings', 'Agents', 'Deploy']
    .map((name) => ({ name, probe: { ready: 'body' } }));
  const ordered = orderScreensByFlow(screens, index(recordsFrom(store)));
  assert.deepEqual(ordered.slice(0, 3).map((s) => s.name), ['Home', 'Agents', 'Deploy']);
});

test('a declared flow orders the screens even against a better-worn route', () => {
  const store = {
    app: 'demo',
    flows: {
      'Home→Settings→Agents': { screens: ['Home', 'Settings', 'Agents'], seen: 3 },
      'Home→Agents→Settings': { screens: ['Home', 'Agents', 'Settings'], seen: 1, declared: true },
    },
  };
  const screens = [
    { name: 'Home', probe: { ready: 'body' } },
    { name: 'Settings', probe: { ready: 'body' } },
    { name: 'Agents', probe: { ready: 'body' } },
  ];
  const ordered = orderScreensByFlow(screens, index(recordsFrom(store)));
  assert.deepEqual(ordered.map((s) => s.name), ['Home', 'Agents', 'Settings']);
});

test('with no matching flow the explore order is kept', () => {
  const screens = [
    { name: 'Start', probe: { ready: 'body' } },
    { name: 'Beta', probe: { ready: 'body' } },
    { name: 'Alpha', probe: { ready: 'body' } },
  ];
  assert.deepEqual(orderScreensByFlow(screens, KNOWLEDGE), screens);
});
