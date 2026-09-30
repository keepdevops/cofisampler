import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectLine } from './effect-line.mjs';

test('a count says what moved', () => {
  assert.deepEqual(effectLine({ target: 'Add Agent', effect: { counts: { Agents: '2→3' } } }),
    { caption: 'Add Agent takes Agents from 2 to 3', narration: 'Add Agent takes Agents from 2 to 3.' });
});

test('appeared things are named, three at most', () => {
  const out = effectLine({ target: 'Launch', effect: { appeared: { headings: ['Run log', 'Agent 1', 'Agent 2', 'Agent 3'] } } });
  assert.equal(out.narration, 'Launch brings up Run log, Agent 1, Agent 2.');
});

test('a state change says what the thing became', () => {
  assert.equal(effectLine({ target: 'Launch', effect: { states: { 'Agent 1': 'Idle→Running' } } }).narration,
    'Launch turns Agent 1 from Idle to Running.');
});

test('no effect, or a null one, claims nothing', () => {
  assert.deepEqual(effectLine({ target: 'Refresh', effect: null }), {});
  assert.deepEqual(effectLine({ target: 'Refresh' }), {});
});

test('an item that appeared is named in the narration', () => {
  const out = effectLine({ target: 'Run report', effect: {
    appeared: { items: ['Report generated for 40 invoices.'] }, disappeared: { items: ['Ready.'] },
  } });
  assert.match(out.narration, /Report generated for 40 invoices/);
});
