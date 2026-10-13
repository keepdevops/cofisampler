// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectLine, effectCandidates } from './effect-line.mjs';

test('a count says what moved', () => {
  assert.deepEqual(effectLine({ target: 'Add Agent', effect: { counts: { Agents: '2→3' } } }),
    { caption: 'Agents: 2 → 3', narration: 'Add Agent takes Agents from 2 to 3.' });
});

test('appeared things are named, three at most', () => {
  const out = effectLine({ target: 'Launch', effect: { appeared: { headings: ['Run log', 'Agent 1', 'Agent 2', 'Agent 3'] } } });
  assert.equal(out.narration, 'Launch brings up Run log, Agent 1, Agent 2.');
});

test('a state change says what the thing became', () => {
  assert.deepEqual(effectLine({ target: 'Launch', effect: { states: { 'Agent 1': 'Idle→Running' } } }),
    { caption: 'Agent 1: Idle → Running', narration: 'Launch turns Agent 1 from Idle to Running.' });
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

test('the caption is the effect itself, never a clipped copy of the narration', () => {
  const out = effectLine({ target: 'Run report', effect: {
    appeared: { items: ['Report generated for 40 invoices.'] }, disappeared: { items: ['Ready.'] },
  } });
  assert.equal(out.caption, 'Report generated for 40 invoices.');
  assert.equal(out.narration, 'Run report brings up Report generated for 40 invoices.');
});

test('a long effect is clipped on a word inside the caption only', () => {
  const long = 'Quarterly revenue report generated for all forty outstanding invoices';
  const out = effectLine({ target: 'Run report', effect: { appeared: { items: [long] } } });
  assert.ok(out.caption.length <= 52, out.caption);
  assert.ok(long.startsWith(out.caption), out.caption);
  assert.equal(out.narration, `Run report brings up ${long}.`);
});

test('a url or text effect gets its own short caption', () => {
  assert.equal(effectLine({ target: 'Open', effect: { url: { from: 'http://x/', to: 'http://x/runs' } } }).caption, 'Opens /runs');
  assert.equal(effectLine({ target: 'Save', effect: { text: ['Saved.'] } }).caption, 'Saved.');
});

test('effectCandidates: one per appeared item, at most three, in order', () => {
  const out = effectCandidates({ target: '✎ Edit', effect: { appeared: { items: ['Edit Agent', 'Model', 'Temperature', 'Extra'] } } });
  assert.deepEqual(out.map((c) => c.caption), ['Edit Agent', 'Model', 'Temperature']);
  assert.equal(out[0].narration, '✎ Edit brings up Edit Agent.');
  assert.deepEqual(effectCandidates({ target: 'X', effect: null }), []);
});

test('a leading bullet on an appeared item is not carried into the line', () => {
  const item = '· First load can take a few minutes.';
  const line = effectLine({ target: 'Load', effect: { appeared: { items: [item] } } });
  assert.equal(line.caption, 'First load can take a few minutes.');
  assert.equal(line.narration, 'Load brings up First load can take a few minutes.');
  const [c] = effectCandidates({ target: 'Load', effect: { appeared: { items: ['• – First load'] } } });
  assert.equal(c.caption, 'First load');
  assert.equal(effectCandidates({ target: 'Go', effect: { appeared: { items: ['✎ Edit'] } } })[0].caption, '✎ Edit');
});
