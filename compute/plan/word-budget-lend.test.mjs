// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { takeBudgets, wordsFor, LENT_CAP } from './word-budget.mjs';
import { silentAhead } from '../script/take.mjs';

// The writer was told less room than the narration gets. narrate.mjs gives a
// line everything up to the next SPOKEN line, so a press followed by a silent
// result wait speaks over both: 82-do had 11.1s of room on the 2:00 Cofiswarm
// take. takeBudgets counted only the press's own 2.5s, told the writer about
// seven words, and a `--tone benefit` run came back as "Start the agent swarm
// to process tasks." — the benefit half had nowhere to go.

const slot = (id, start, end, extra = {}) => ({ id, start, end, ...extra });
const take = { beats: [
  slot('82-do', 30, 32.5), slot('82-result', 32.5, 41.6), slot('82-ask', 41.6, 46), slot('82-asked', 46, 50),
  slot('83-do-2', 80, 82.5), slot('83-result-2', 82.5, 90), slot('99-outro', 90, 96),
] };

// ── the arithmetic ──────────────────────────────────────────────────────────

test('a press followed by a silent beat is told the room narrate will give it', () => {
  const b = takeBudgets(take, 170, { silent: new Set(['82-result']) });
  assert.equal(b['82-do'], Math.min(LENT_CAP, wordsFor(41.6 - 30)));
  assert.ok(b['82-do'] > wordsFor(2.5), 'more than its own slot');
});

test('a spoken next beat lends nothing', () => {
  const b = takeBudgets(take, 170, { silent: new Set() });
  assert.equal(b['82-do'], wordsFor(2.5));
});

test('silent beats in a row all lend to the line before them', () => {
  const b = takeBudgets(take, 170, { silent: new Set(['82-result', '82-ask']) });
  assert.equal(b['82-do'], Math.min(LENT_CAP, wordsFor(46 - 30)));
});

// ── refusals ────────────────────────────────────────────────────────────────

test('lent room is capped — a pitch is a sentence, not a paragraph', () => {
  // 83-do-2 would be told 40+ words over 16s, and "aim just under it" would
  // fill them. Its own slot is never cut by the cap, only what it borrows.
  const b = takeBudgets(take, 170, { silent: new Set(['83-result-2', '99-outro']) });
  assert.equal(b['83-do-2'], LENT_CAP);
  assert.ok(LENT_CAP >= 20 && LENT_CAP <= 30);
  const own = takeBudgets({ beats: [slot('long', 0, 15)] }, 170, { silent: new Set() });
  assert.equal(own.long, wordsFor(15), 'a long slot of its own keeps its full budget');
});

test('a result beat with no take behind it is not assumed silent', () => {
  assert.deepEqual([...silentAhead([{ id: 'r', action: 'awaitResult', needs: 'p' }], null)], []);
});

// ── which beats will be silent ──────────────────────────────────────────────

test('silent ahead: beats already silent, and result beats whose take showed nothing', () => {
  const beats = [
    { id: '82-do', action: 'click' },
    { id: '82-result', action: 'awaitResult', needs: '82-do' },
    { id: '82-asked', action: 'awaitResult', needs: '82-ask' },
    { id: 'online', action: 'awaitResult', needs: 'go' },
    { id: '30-to-2', action: 'click', narration: false },
  ];
  const effects = {
    '82-do': null, '82-result': null,
    '82-ask': { appeared: { items: ['Swarm not running'] } },
    '82-asked': { disappeared: { items: ['Swarm not running'] } },
    'go': null, 'online': { appeared: { items: ['✓ Swarm online'] } },
  };
  assert.deepEqual([...silentAhead(beats, effects)].sort(), ['30-to-2', '82-asked', '82-result']);
});
