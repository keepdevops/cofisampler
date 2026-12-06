// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Lexical retrieval over what cofisample has learned.
 *
 * Every case here is plain strings in and ranked strings out — no browser, no
 * app, no key — which is the property that has to survive whatever this grows
 * into. If a future change to scoring can only be checked by running a tour,
 * the change is in the wrong module.
 *
 *   node --test data/knowledge/retrieve.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { index, query, queryPhrases, tokenise, MIN_SCORE } from './retrieve.mjs';

const labels = (hits) => hits.map((h) => h.id);

const APP = index([
  { id: 'run', kind: 'control', text: 'Run Pipeline' },
  { id: 'config', kind: 'control', text: 'Configuration' },
  { id: 'fix', kind: 'control', text: 'Fix / Convert' },
  { id: 'deploy', kind: 'control', text: 'Deploy to production' },
  { id: 'home', kind: 'screen', text: ['Home', 'Welcome to the workbench'] },
  { id: 'datasets', kind: 'screen', text: ['Datasets', 'Corpus Sources', 'Add a dataset to begin'] },
]);

/* ── the basics ─────────────────────────────────────────────────────────── */

test('an exact word finds its record first', () => {
  assert.equal(query(APP, 'deploy')[0].id, 'deploy');
  assert.equal(query(APP, 'corpus')[0].id, 'datasets');
});

test('a record is returned whole, with its score', () => {
  const [hit] = query(APP, 'pipeline');
  assert.equal(hit.id, 'run');
  assert.equal(hit.kind, 'control');
  assert.equal(hit.text, 'Run Pipeline');
  assert.ok(hit.score > 0);
});

test('a query that matches nothing returns nothing, not the whole corpus', () => {
  assert.deepEqual(query(APP, 'zzzz'), []);
});

test('an empty query and an empty index are both empty, never a throw', () => {
  assert.deepEqual(query(APP, ''), []);
  assert.deepEqual(query(APP, '   '), []);
  assert.deepEqual(query(index([]), 'run'), []);
  assert.deepEqual(query(index(null), 'run'), []);
});

/* ── punctuation and decoration ─────────────────────────────────────────── */

test('punctuation between words does not change what a label matches', () => {
  // "Fix / Convert" and "Fix/Convert" are the same control written two ways —
  // the profile author's spacing must not decide whether it is findable.
  for (const q of ['Fix / Convert', 'Fix/Convert', 'convert']) {
    assert.equal(query(APP, q)[0].id, 'fix', `"${q}" should find it`);
  }
});

test('decoration is stripped the same way the refusal list strips it', () => {
  // bareLabel, shared with compute/plan/refusals.mjs. If retrieval normalised labels its
  // own way, a control could be refused under one spelling and retrieved under
  // another — the drift that made refusals.mjs one module in the first place.
  const i = index([{ id: 'del', text: '🗑 Delete' }, { id: 'reset', text: 'Reset###reset_btn' }]);
  assert.equal(query(i, 'delete')[0].id, 'del');
  assert.equal(query(i, 'reset')[0].id, 'reset');
  // The id contributes no searchable words of its own — "btn" is part of the
  // ID stack, not of anything the application displays. (Querying "reset_btn"
  // DOES find it, and should: "reset" is a real word in the visible label.)
  assert.deepEqual(query(i, 'btn'), []);
  assert.equal(query(i, 'reset_btn')[0].id, 'reset');
});

test('tokenise splits on punctuation and case, and lowercases', () => {
  assert.deepEqual(tokenise('Fix / Convert'), ['fix', 'convert']);
  assert.deepEqual(tokenise('runPipeline'), ['run', 'pipeline']);
  assert.deepEqual(tokenise('  '), []);
});

/* ── partial words ──────────────────────────────────────────────────────── */

test('a prefix finds the longer word it is part of', () => {
  // Token overlap alone scores this zero: "config" is not "configuration".
  // The character-trigram half is what makes a half-remembered label findable.
  assert.equal(query(APP, 'config')[0].id, 'config');
});

test('a whole-word match outranks a partial one', () => {
  const i = index([
    { id: 'whole', text: 'Convert' },
    { id: 'partial', text: 'Conversation history' },
  ]);
  assert.deepEqual(labels(query(i, 'convert')), ['whole', 'partial']);
});

/* ── rarity ─────────────────────────────────────────────────────────────── */

test('a word every record shares does not decide the ranking', () => {
  // Without idf, "Run" scores every record equally and the real term is drowned.
  const i = index([
    { id: 'a', text: 'Run training' },
    { id: 'b', text: 'Run evaluation' },
    { id: 'c', text: 'Run export' },
  ]);
  assert.equal(query(i, 'run evaluation')[0].id, 'b');
});

test('a longer record is not favoured just for having more words', () => {
  const i = index([
    { id: 'short', text: 'Deploy' },
    { id: 'long', text: 'Deploy the thing and then some other words about deploying' },
  ]);
  assert.equal(query(i, 'deploy')[0].id, 'short');
});

/* ── shaping the result ─────────────────────────────────────────────────── */

test('k bounds how many come back', () => {
  assert.equal(query(APP, 'run configuration deploy datasets home fix', { k: 2 }).length, 2);
});

test('kind narrows the search to one sort of record', () => {
  const hits = query(APP, 'home datasets run', { kind: 'screen' });
  assert.ok(hits.length > 0);
  assert.ok(hits.every((h) => h.kind === 'screen'));
});

test('kinds allowlists several record sorts', () => {
  const i = index([
    { id: 'p1', kind: 'phrase', text: 'Everything lives under Projects' },
    { id: 'c1', kind: 'claim', text: 'Deploy starts a swarm' },
    { id: 'ctrl', kind: 'control', text: 'Projects' },
  ]);
  const hits = query(i, 'projects', { kinds: ['phrase', 'claim'], k: 5 });
  assert.ok(hits.every((h) => h.kind === 'phrase' || h.kind === 'claim'));
  assert.equal(queryPhrases(i, 'projects')[0].kind, 'phrase');
});

test('results are ordered by score, highest first', () => {
  const hits = query(APP, 'datasets corpus', { k: 6 });
  const scores = hits.map((h) => h.score);
  assert.deepEqual(scores, [...scores].sort((a, b) => b - a));
});

test('two records that score the same come back in a stable order', () => {
  // Ranking has to be reproducible: a tour that retrieves a different lesson on
  // each run for no reason is not something anyone can debug.
  const i = index([{ id: 'b', text: 'Deploy' }, { id: 'a', text: 'Deploy' }]);
  assert.deepEqual(labels(query(i, 'deploy')), labels(query(i, 'deploy')));
});

/* ── the index itself ───────────────────────────────────────────────────── */

test('an index is plain data, so it can be cached on disk', () => {
  const round = JSON.parse(JSON.stringify(APP));
  assert.deepEqual(labels(query(round, 'deploy')), labels(query(APP, 'deploy')));
});

test('a record with no text is indexed without breaking the rest', () => {
  const i = index([{ id: 'empty' }, { id: 'real', text: 'Deploy' }]);
  assert.deepEqual(labels(query(i, 'deploy')), ['real']);
});

test('text may be a string or a list of strings', () => {
  const i = index([{ id: 'list', text: ['Alpha', 'Beta'] }]);
  assert.equal(query(i, 'beta')[0].id, 'list');
});

/* ── the noise floor ────────────────────────────────────────────────────── */

test('incidental letter overlap does not come back as a match', () => {
  // "squareroot" and "Equals" share a trigram or two and nothing else. Left in,
  // a caller putting these into a model's prompt hands it a plausible-looking
  // irrelevant label with no way to tell it scored a twentieth of a real match.
  const i = index([{ id: 'equals', text: 'Equals' }, { id: 'percent', text: 'Percent' }]);
  assert.deepEqual(query(i, 'squareroot'), []);
});

test('a real partial match stays above the floor', () => {
  // The floor has to separate noise from "config" → "Configuration", which is
  // the case the trigram half exists for. Measured: 0.11 against 0.027.
  assert.ok(query(APP, 'config')[0].score > MIN_SCORE);
  assert.equal(query(APP, 'config')[0].id, 'config');
});

test('min: 0 takes everything that scored at all', () => {
  const i = index([{ id: 'equals', text: 'Equals' }, { id: 'percent', text: 'Percent' }]);
  assert.ok(query(i, 'squareroot', { min: 0 }).length > 0);
});
