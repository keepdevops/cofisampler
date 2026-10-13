// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/** One film's laps, decided without a browser. node --test core/film-state.test.mjs */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmEvidence, initFilm, recordLap, recordBlocked, betterLap, MAX_BLOCKED } from './film-state.mjs';

const lap = (n, score, failures = 0, extra = {}) => ({
  lap: n, score, breakdown: [{ what: 'screens', count: score, each: 1, points: score }], failures,
  out: { beats: [{ id: `b${n}` }] }, pass: null, dialogueClean: true, ...extra,
});

test('evidence from a capture: screens filmed, new ones, failures, effects', () => {
  const ev = filmEvidence({
    timeline: { beats: [{ chapter: 'Home' }, { chapter: 'Setup' }, { chapter: 'Setup' }], failures: [{ id: 'x' }] },
    effects: [{ change: true }, {}], dropped: 2, tight: 1, echoes: 0, seen: ['Home'],
  });
  assert.deepEqual(ev, { screens: 2, newScreens: 1, captureFailures: 1, dropped: 2, effects: 1, echoes: 0, tight: 1 });
});

test('fewer failures beats a higher score; then the higher score wins', () => {
  assert.equal(betterLap(lap(2, 5, 0), lap(1, 20, 1)), true);
  assert.equal(betterLap(lap(2, 20, 0), lap(1, 5, 0)), true);
  assert.equal(betterLap(lap(2, 5, 0), lap(1, 20, 0)), false);
});

test('the best lap is kept, and a worse lap does not replace it', () => {
  let s = initFilm('hero');
  s = recordLap(s, lap(1, 10, 1));
  s = recordLap(s, lap(2, 14, 0));
  s = recordLap(s, lap(3, 9, 2));
  assert.equal(s.best.lap, 2);
  assert.equal(s.laps.length, 3);
});

test('finished: clean capture, score plateaued, dialogue done', () => {
  let s = initFilm('hero');
  for (const [n, sc] of [[1, 10], [2, 10], [3, 10]]) s = recordLap(s, lap(n, sc, 0));
  assert.equal(s.status, 'finished');
});

test('not finished while a beat still fails, however flat the score', () => {
  let s = initFilm('hero');
  for (const n of [1, 2, 3]) s = recordLap(s, lap(n, 10, 1));
  assert.equal(s.status, 'open');
});

test('not finished while the dialogue is still improving', () => {
  let s = initFilm('hero');
  for (const n of [1, 2, 3]) s = recordLap(s, lap(n, 10, 0, { dialogueClean: false, dialogueImproved: true }));
  assert.equal(s.status, 'open');
});

test('dialogue that stops improving for two laps counts as done', () => {
  let s = initFilm('hero');
  for (const n of [1, 2, 3]) s = recordLap(s, lap(n, 10, 0, { dialogueClean: false, dialogueImproved: false }));
  assert.equal(s.dialogueDone, true);
  assert.equal(s.status, 'finished');
});

test('blocked once is retried; blocked again stops the film with the reason', () => {
  let s = recordBlocked(initFilm('howto'), 'app not reachable');
  assert.equal(s.status, 'open');
  assert.equal(MAX_BLOCKED, 1);
  s = recordBlocked(s, 'app not reachable');
  assert.equal(s.status, 'blocked');
  assert.equal(s.why, 'app not reachable');
});

// ── final-review fixes ──────────────────────────────────────────────────────

test('laps are ranked on a lap-comparable score, not on first discovery', () => {
  // newScreens (+5) is earned once, on the lap that first reaches a screen, so
  // raw scores always favour lap 1. A later lap with the same failures and
  // better dialogue must be able to win.
  let s = initFilm('hero');
  s = recordLap(s, { ...lap(1, 16, 0), rank: 1 });   // 3 screens + 15 new − 2 tight
  s = recordLap(s, { ...lap(2, 3, 0), rank: 3 });    // same screens, no tight lines
  assert.equal(s.best.lap, 2);
  assert.equal(betterLap({ failures: 0, rank: 3, score: 3 }, { failures: 0, rank: 3, score: 9 }), true, 'a later lap wins a tie');
});

test('an effect seen on an earlier lap is not progress again', () => {
  // Counting every effect every lap kept progressOf ≥ 3 forever: a film that
  // filmed two effects could never plateau, so never finish.
  const effects = [{ id: '30-do', added: ['row'] }, { id: '40-do', added: ['chart'] }];
  const first = filmEvidence({ timeline: { beats: [{ chapter: 'Home' }], failures: [] }, effects, seenEffects: [] });
  const again = filmEvidence({ timeline: { beats: [{ chapter: 'Home' }], failures: [] }, effects, seenEffects: ['30-do', '40-do'] });
  assert.equal(first.effects, 2);
  assert.equal(again.effects, 0);
  let s = initFilm('hero');
  s = recordLap(s, { ...lap(1, 10, 0), effectKeys: ['30-do', '40-do'] });
  assert.deepEqual(s.seenEffects, ['30-do', '40-do']);
});
