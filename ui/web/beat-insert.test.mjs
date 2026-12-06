// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Turning a picked probe candidate into a beat — the pure half of the
 * insert-a-beat picker, with no DOM or server in it.
 *
 *   node --test web/beat-insert.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextBeatId, weightBetween, buildInsertedBeat, buildConnectionBeat } from './beat-insert.js';

const BEATS = [
  { id: '01-open', action: 'goto', weight: 50 },
  { id: '02-look', action: 'hover', weight: 44 },
];

test('nextBeatId slugifies the label and prefixes it past the preceding id', () => {
  assert.equal(nextBeatId(BEATS, '02-look', 'Add Agent!'), '3-add-agent');
});

test('nextBeatId falls back to a length-based prefix with no preceding beat', () => {
  assert.equal(nextBeatId(BEATS, null, 'Open Settings'), '30-open-settings');
});

test('nextBeatId dedupes against an existing id', () => {
  const beats = [...BEATS, { id: '3-add-agent', action: 'click' }];
  assert.equal(nextBeatId(beats, '02-look', 'Add Agent'), '3-add-agent-2');
});

test('nextBeatId never produces an empty slug', () => {
  assert.equal(nextBeatId(BEATS, '02-look', '   '), '3-beat');
});

test('weightBetween splits the gap when both neighbors carry a weight', () => {
  assert.equal(weightBetween(BEATS, '01-open'), 47);
});

test('weightBetween nudges below the preceding weight with no following one', () => {
  assert.equal(weightBetween(BEATS, '02-look'), 43.5);
});

test('weightBetween is undefined with no preceding beat', () => {
  assert.equal(weightBetween(BEATS, null), undefined);
});

test('a picked button becomes a click beat needing the beat it followed', () => {
  const beat = buildInsertedBeat(BEATS, '02-look', 'buttons', {
    selector: '#run', text: 'Run', rect: { x: 0, y: 0, w: 10, h: 10 },
  });
  assert.equal(beat.action, 'click');
  assert.equal(beat.selector, '#run');
  assert.equal(beat.label, 'Run');
  assert.equal(beat.needs, '02-look');
  assert.equal(beat.caption, '', 'caption starts blank, not an invented placeholder');
});

test('a picked input becomes a type beat with an honest placeholder', () => {
  const beat = buildInsertedBeat(BEATS, '02-look', 'inputs', { selector: '#q', text: null });
  assert.equal(beat.action, 'type');
  assert.equal(beat.text, 'Hello from cofisample');
});

test('a picked select takes its first discovered option, never an invented one', () => {
  const beat = buildInsertedBeat(BEATS, '02-look', 'selects', {
    selector: '#mode', text: 'Mode', options: ['Fast', 'Slow'],
  });
  assert.equal(beat.action, 'selectOption');
  assert.equal(beat.option, 'Fast');
});

test('a select with no harvested options refuses rather than guessing', () => {
  assert.throws(
    () => buildInsertedBeat(BEATS, '02-look', 'selects', { selector: '#mode', options: [] }),
    /no options/,
  );
});

test('a graph port is refused — connect needs two picks, not one', () => {
  assert.throws(
    () => buildInsertedBeat(BEATS, '02-look', 'ports', { selector: '.handle' }),
    /not pickable/,
  );
});

test('two picked ports become a connect beat with from/to and labels', () => {
  const beat = buildConnectionBeat(BEATS, '02-look',
    { selector: '.handle-a', text: null, node: 'Fetch', rect: { x: 0, y: 0, w: 10, h: 10 } },
    { selector: '.handle-b', text: 'in', node: 'Render', rect: { x: 100, y: 0, w: 10, h: 10 } },
  );
  assert.equal(beat.action, 'connect');
  assert.equal(beat.from, '.handle-a');
  assert.equal(beat.to, '.handle-b');
  assert.equal(beat.fromLabel, 'Fetch');
  assert.equal(beat.toLabel, 'in');
  assert.equal(beat.needs, '02-look');
  assert.equal(beat.caption, '');
});

test('a connect beat refuses a port with no reliable selector', () => {
  assert.throws(
    () => buildConnectionBeat(BEATS, '02-look', { selector: null }, { selector: '.handle-b' }),
    /no reliable selector/,
  );
});

test('inserting at the start of the tour sets no needs', () => {
  const beat = buildInsertedBeat(BEATS, null, 'buttons', { selector: '#go', text: 'Go' });
  assert.equal('needs' in beat, false);
});
