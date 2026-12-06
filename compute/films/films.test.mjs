// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Which screens each film takes from one walk, and which knobs it turns.
 * Pure: a walk is just data, so none of this needs a browser.
 *
 *   node --test compute/films/films.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FILMS, filmNames, filmFlags, selectScreens, writesTone } from './films.mjs';

const s = (sel, text) => ({ selector: sel, text });
const R = 'http://app.test/reports';
const WALK = [
  { name: 'Home' },
  { name: 'Reports', from: 'Home', steps: [] },
  { name: 'Weekly', from: 'Reports', steps: [s('#w', 'Weekly')], stepsFrom: R },
  { name: 'Settings', from: 'Home', steps: [s('#s', 'Settings')] },
  { name: 'Profile', from: 'Settings', steps: [s('#s', 'Settings'), s('#p', 'Profile')] },
  { name: 'Security', from: 'Profile', steps: [s('#s', 'Settings'), s('#p', 'Profile'), s('#x', 'Security')] },
];
const names = (r) => r.screens.map((x) => x.name);

test('all six films exist, and "all" means all of them', () => {
  assert.deepEqual(Object.keys(FILMS), ['hero', 'walkthrough', 'pitch', 'social', 'spotlight', 'howto']);
  assert.deepEqual(filmNames('all'), Object.keys(FILMS));
  assert.deepEqual(filmNames(' hero, howto ,hero'), ['hero', 'howto']);
});

test('an unknown or empty --films is refused, naming the films', () => {
  assert.throws(() => filmNames('hero,trailer'), /no film "trailer" — pick from hero, walkthrough, pitch, social, spotlight, howto, or all/);
  assert.throws(() => filmNames(''), /name one or more of hero/);
});

test('hero, walkthrough, pitch and social take the whole walk', () => {
  for (const f of ['hero', 'walkthrough', 'pitch', 'social']) {
    assert.deepEqual(names(selectScreens(f, WALK)), WALK.map((x) => x.name));
  }
});

test('spotlight takes the front door, the busiest top-level screen and everything under it', () => {
  // Settings has two descendants (Profile, Security); Reports has one.
  assert.deepEqual(names(selectScreens('spotlight', WALK)), ['Home', 'Settings', 'Profile', 'Security']);
});

test('spotlight --aim picks the screen, case-insensitively', () => {
  assert.deepEqual(names(selectScreens('spotlight', WALK, 'reports')), ['Home', 'Reports', 'Weekly']);
});

test('howto takes the screen with the longest route and the screens along it', () => {
  assert.deepEqual(names(selectScreens('howto', WALK)), ['Home', 'Settings', 'Profile', 'Security']);
});

test('howto --aim follows only a route that starts where the aimed screen starts', () => {
  // Weekly's one click starts on Reports, so Settings' clicks are not its route.
  assert.deepEqual(names(selectScreens('howto', WALK, 'Weekly')), ['Home', 'Weekly']);
});

test('a walk with nothing past the front door: spotlight and howto say why', () => {
  const only = [{ name: 'Home' }];
  assert.match(selectScreens('spotlight', only).refused, /spotlight: this walk reached nothing past the front door/);
  assert.match(selectScreens('howto', only).refused, /howto: no screen in this walk is reached by more than one click/);
  assert.deepEqual(names(selectScreens('hero', only)), ['Home']);
});

test('--aim that matches nothing, or two screens, is refused with the candidates', () => {
  assert.match(selectScreens('spotlight', WALK, 'Billing').refused, /no screen named "Billing" — one of: Reports, Weekly, Settings, Profile, Security/);
  const dup = [...WALK, { name: 'settings', from: 'Home', steps: [] }];
  assert.match(selectScreens('spotlight', dup, 'SETTINGS').refused, /"SETTINGS" matches 2 screens/);
});

test('a preset fills the knobs a person did not type', () => {
  const { flags } = filmFlags('hero', { writer: 'cloud' });
  assert.equal(flags.target, '50');
  assert.equal(flags.tone, 'punchy');
  assert.equal(filmFlags('walkthrough', { writer: 'cloud' }).flags.target, undefined);
});

test('a typed --target or --tone wins over every preset', () => {
  const { flags } = filmFlags('social', { writer: 'cloud', target: '1:00', tone: 'dry' });
  assert.equal(flags.target, '1:00');
  assert.equal(flags.tone, 'dry');
});

test('without a model writer the preset tone is not applied, and the film says so', () => {
  assert.equal(writesTone('heuristic'), false);
  assert.equal(writesTone(undefined), false);
  assert.equal(writesTone('auto'), true);
  const { flags, notes } = filmFlags('pitch', { writer: 'heuristic' });
  assert.equal(flags.tone, undefined);
  assert.match(notes.join('\n'), /pitch: tone "problem" not applied — no model writer is available/);
});

test('--writer auto that resolved to no model is told so by the caller, not guessed', () => {
  // 'auto' falls back to the heuristic writer when no model is configured, and
  // composeScript then refuses a tone outright — so every film would lose its
  // dialogue. The caller resolves the writer and passes the answer in.
  const { flags, notes } = filmFlags('hero', { writer: 'auto' }, false);
  assert.equal(flags.tone, undefined);
  assert.equal(notes.length, 1);
  assert.equal(filmFlags('hero', { writer: 'auto' }, true).flags.tone, 'punchy');
});
