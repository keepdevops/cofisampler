// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Projecting a learned store into records the retriever can index.
 *
 *   node --test core/knowledge/records.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { recordsFrom } from './records.mjs';
import { index, query } from './retrieve.mjs';

const STORE = {
  app: 'demo',
  controls: {
    'Rebuild Index': { attempts: 2, streak: { outcome: 'blocked', count: 2 }, selector: '#rb' },
    Recalculate: { attempts: 3, streak: { outcome: 'inert', count: 3 } },
    Reports: { attempts: 3, streak: { outcome: 'ok', count: 3 } },
  },
  screens: {
    Reports: { headings: ['Quarterly totals'], copy: ['Exports and totals'], seen: 2 },
  },
  anchors: { Reports: { chose: { selector: '#r', strategy: 'id' }, rotted: { path: 2 } } },
  beats: { '20-open': { failures: 2, lastError: 'nothing matches #gone' } },
  flows: { 'Home→Reports': { screens: ['Home', 'Reports'], seen: 3 } },
  samples: {
    'type:div.cm-content': {
      kind: 'type', selector: 'div.cm-content',
      text: 'def main():\n    pass\n', seen: 1,
    },
  },
  phrases: {
    'everything lives under projects': {
      text: 'Everything lives under Projects', kind: 'narration', uses: 2,
    },
  },
  claims: {
    'deploy starts a swarm': {
      text: 'Deploy starts a swarm', source: 'help', uses: 1,
    },
  },
};

test('every section becomes records, tagged by kind', () => {
  const kinds = new Set(recordsFrom(STORE).map((r) => r.kind));
  assert.deepEqual([...kinds].sort(), [
    'anchor', 'beat', 'claim', 'control', 'flow', 'phrase', 'sample', 'screen',
  ]);
});

test('a record carries the evidence a caller has to act on', () => {
  const control = recordsFrom(STORE).find((r) => r.kind === 'control' && r.text === 'Recalculate');
  assert.equal(control.outcome, 'inert');
  assert.equal(control.attempts, 3);
});

test('ids are unique across sections that share a name', () => {
  // "Reports" is a control, a screen AND an anchor here. Colliding ids would
  // make retrieval return one and hide the other two.
  const ids = recordsFrom(STORE).map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('a screen is findable by its headings, not only its name', () => {
  const hits = query(index(recordsFrom(STORE)), 'quarterly totals', { kind: 'screen' });
  assert.equal(hits[0].name, 'Reports');
});

test('an empty store projects to nothing rather than throwing', () => {
  assert.deepEqual(recordsFrom({ app: 'x' }), []);
  assert.deepEqual(recordsFrom(null), []);
});

test('a typed sample is findable by editor, not only by its bytes', () => {
  const hits = query(index(recordsFrom(STORE)), 'type editor cm-content', { kind: 'sample' });
  assert.match(hits[0].body, /def main/);
});

test('the app name rides along, so records from several apps stay separable', () => {
  assert.ok(recordsFrom(STORE).every((r) => r.app === 'demo'));
});

test('capabilities are projected and searchable by their effect words', () => {
  const recs = recordsFrom({ app: 'a', capabilities: {
    'g|launch|swarm': { verb: 'launch', noun: 'swarm', variants: ['agent'], object: 'Agent Swarm', where: 'G', effect: { appeared: { headings: ['Run log'] } }, seen: 2 },
  } });
  const c = recs.find((r) => r.kind === 'capability');
  assert.equal(c.id, 'capability:g|launch|swarm');
  assert.ok(c.text.includes('shows Run log'));
  assert.ok(c.text.includes('swarm') && c.text.includes('agent'));
});
