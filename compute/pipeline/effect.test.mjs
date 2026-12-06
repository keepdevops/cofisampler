// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffDigests, effectWords, shapeKey, pathOf } from './effect.mjs';

const base = {
  url: 'http://localhost:3000/',
  headings: ['Agents (2)', 'Graph'],
  buttons: ['Launch', 'Add Agent'],
  tabs: ['Run', 'Logs'],
  lede: 'Wire agents together.',
};

test('identical digests have no effect', () => {
  assert.equal(diffDigests(base, structuredClone(base)), null);
});

test('a heading that appears is reported under appeared.headings', () => {
  const after = { ...base, headings: [...base.headings, 'Run log'] };
  assert.deepEqual(diffDigests(base, after), { appeared: { headings: ['Run log'] } });
});

test('a button that goes away is reported under disappeared.buttons', () => {
  const after = { ...base, buttons: ['Add Agent'] };
  assert.deepEqual(diffDigests(base, after), { disappeared: { buttons: ['Launch'] } });
});

test('a number changing inside the same label is a count, not add+remove', () => {
  const after = { ...base, headings: ['Agents (3)', 'Graph'] };
  assert.deepEqual(diffDigests(base, after), { counts: { Agents: '2→3' } });
});

test('a changed modifier on a kept noun is a state change', () => {
  assert.deepEqual(
    diffDigests({ headings: ['Agent 1 · Idle'] }, { headings: ['Agent 1 · Running'] }),
    { states: { 'Agent 1': 'Idle→Running' } });
});

test('a toggle label is a state change on what it toggles', () => {
  assert.deepEqual(
    diffDigests({ buttons: ['Enable sync'] }, { buttons: ['Disable sync'] }),
    { states: { sync: 'Enable→Disable' } });
});

test('unrelated items do not pair as a state', () => {
  assert.deepEqual(diffDigests({ headings: ['Graph'] }, { headings: ['Run log'] }),
    { appeared: { headings: ['Run log'] }, disappeared: { headings: ['Graph'] } });
});

test('a digits-only difference stays a count, never a state', () => {
  assert.deepEqual(diffDigests({ headings: ['Agent 1 · Idle'] }, { headings: ['Agent 2 · Idle'] }),
    { counts: { 'Agent · Idle': '1→2' } });
});

test('a url change is reported from→to', () => {
  const after = { ...base, url: 'http://localhost:3000/runs/7' };
  assert.deepEqual(diffDigests(base, after).url,
    { from: 'http://localhost:3000/', to: 'http://localhost:3000/runs/7' });
});

test('new lede / emptyState text is reported', () => {
  const after = { ...base, lede: 'Swarm running.' };
  assert.deepEqual(diffDigests(base, after), { text: ['Swarm running.'] });
});

test('noise pair removes a ticking clock', () => {
  const t1 = { ...base, headings: [...base.headings, 'Updated 12:00:01'] };
  const t2 = { ...base, headings: [...base.headings, 'Updated 12:00:02'] };
  const t3 = { ...base, headings: [...base.headings, 'Updated 12:00:05'] };
  assert.equal(diffDigests(t2, t3, [t1, t2]), null);
});

test('noise does not hide a real change beside it', () => {
  const t1 = { ...base, headings: [...base.headings, 'Updated 12:00:01'] };
  const t2 = { ...base, headings: [...base.headings, 'Updated 12:00:02'] };
  const t3 = { ...base, headings: [...base.headings, 'Updated 12:00:05', 'Run log'] };
  assert.deepEqual(diffDigests(t2, t3, [t1, t2]), { appeared: { headings: ['Run log'] } });
});

test('shapeKey collapses digits and case', () => {
  assert.equal(shapeKey('Agents (12)'), shapeKey('agents (3)'));
});

test('pathOf keeps path and hash, drops origin, never throws', () => {
  assert.equal(pathOf('http://x.test/runs/7#top'), '/runs/7#top');
  assert.equal(pathOf('not a url'), 'not a url');
});

test('effectWords says what changed in plain words', () => {
  const e = {
    appeared: { headings: ['Run log'] },
    counts: { Agents: '2→3' },
    text: ['Swarm running.'],
    url: { from: 'http://x.test/', to: 'http://x.test/runs' },
  };
  assert.equal(effectWords(e),
    'shows Run log; Agents 2→3; says "Swarm running."; goes to /runs');
  assert.equal(effectWords(null), 'nothing visible changed');
  assert.equal(effectWords({ states: { 'Agent 1': 'Idle→Running' } }), 'Agent 1 Idle→Running');
});

test('plain result text is an item: the old line goes, the new one comes', () => {
  const before = { ...base, items: ['Ready.'] };
  const after = { ...base, items: ['Report generated for 40 invoices.'] };
  assert.deepEqual(diffDigests(before, after), {
    appeared: { items: ['Report generated for 40 invoices.'] },
    disappeared: { items: ['Ready.'] },
  });
});

test('items take counts and noise like any other kind', () => {
  assert.deepEqual(diffDigests({ items: ['3 invoices'] }, { items: ['4 invoices'] }),
    { counts: { invoices: '3→4' } });
  const clock = [{ items: ['Updated 10:01'] }, { items: ['Updated 10:02'] }];
  assert.equal(diffDigests({ items: ['Updated 10:02'] }, { items: ['Updated 10:03'] }, clock), null);
});

test('a case-only change is neither a count nor a change', () => {
  assert.equal(diffDigests({ buttons: ['Run'] }, { buttons: ['RUN'] }), null);
});

test('a readout that only changes numbers is not an effect', () => {
  // Real telemetry from a live take: these became captions like
  // "~. GB projected · budget GB: 28,0,36 → 28,3,36".
  assert.equal(diffDigests(
    { items: ['~31.5 GB projected · budget 28.0 GB', '30,976'] },
    { items: ['~31.5 GB projected · budget 28.3 GB', '31,488'] },
  ), null);
});

test('a single number on a named label is still a count', () => {
  assert.deepEqual(diffDigests({ headings: ['Agents (2)'] }, { headings: ['Agents (3)'] }),
    { counts: { Agents: '2→3' } });
});

test('a numeric readout does not hide a real effect beside it', () => {
  assert.deepEqual(diffDigests(
    { items: ['Memory 30,976 MB'] },
    { items: ['Memory 31,488 MB', 'Edit Agent'] },
  ), { appeared: { items: ['Edit Agent'] } });
});
