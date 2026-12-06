// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * capture.mjs needs a browser, so almost none of it is unit-testable — but the
 * one part that must not drift is pure: which authored fields survive into
 * timeline.json.
 *
 * That matters more than it looks. No stage after capture ever reads beats.json
 * again; overlay, narrate and the player all read the timeline. A field left out
 * of timelineBeat() therefore becomes a documented beats.json key that silently
 * does nothing, which is exactly what happened when `narration` was added.
 *
 *   npm test        (node --test compute/pipeline/capture.test.mjs)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { timelineBeat, reportUncleanBuild } from './capture.mjs';
import { spokenText } from './subtitles.mjs';

const AT = { start: 1.4204, end: 4.8851, box: null, error: null };

test('the authored copy fields all reach the timeline', () => {
  const b = timelineBeat(
    { id: '01-open', chapter: 'Intro', caption: 'Ledgerly', narration: 'Meet Ledgerly.' }, AT);
  assert.equal(b.id, '01-open');
  assert.equal(b.chapter, 'Intro');
  assert.equal(b.caption, 'Ledgerly');
  assert.equal(b.narration, 'Meet Ledgerly.');
});

test('times are rounded to milliseconds', () => {
  const b = timelineBeat({ id: 'x' }, AT);
  assert.equal(b.start, 1.42);
  assert.equal(b.end, 4.885);
});

test('position defaults to bottom', () => {
  assert.equal(timelineBeat({ id: 'x' }, AT).position, 'bottom');
  assert.equal(timelineBeat({ id: 'x', position: 'center' }, AT).position, 'center');
});

test('a highlight box is rounded to whole pixels; no box stays null', () => {
  const b = timelineBeat({ id: 'x' },
    { ...AT, box: { x: 0.4, y: 1.6, width: 1599.7, height: 60.2 } });
  assert.deepEqual(b.box, { x: 0, y: 2, width: 1600, height: 60 });
  assert.equal(timelineBeat({ id: 'x' }, AT).box, null);
});

test('connect endpoints are rounded to whole pixels; missing ones stay null', () => {
  const b = timelineBeat({ id: 'x', action: 'connect', from: '#a', to: '#b' }, {
    ...AT,
    fromBox: { x: 0.4, y: 1.6, width: 20.2, height: 20.2 },
    toBox: { x: 900.6, y: 400.4, width: 20.2, height: 20.2 },
  });
  assert.deepEqual(b.fromBox, { x: 0, y: 2, width: 20, height: 20 });
  assert.deepEqual(b.toBox, { x: 901, y: 400, width: 20, height: 20 });
  assert.equal(timelineBeat({ id: 'x' }, AT).fromBox, null);
  assert.equal(timelineBeat({ id: 'x' }, AT).toBox, null);
});

test('an unset narration is absent, not undefined — the two mean different things', () => {
  const b = timelineBeat({ id: 'x', caption: 'Hello' }, AT);
  assert.ok(!('narration' in b), 'narration should not be written when it was not authored');
  // Absent means "speak the caption"; false means "stay silent". Writing
  // `narration: undefined` would blur the two for anything doing a key check.
  assert.equal(spokenText(b), 'Hello');
});

test('narration: false survives the copy, so a beat can be kept silent', () => {
  const b = timelineBeat({ id: 'x', caption: 'Hello', narration: false }, AT);
  assert.equal(b.narration, false);
  assert.equal(spokenText(b), null);
});

test('an unset presenter is absent; a corner and false both survive', () => {
  assert.ok(!('presenter' in timelineBeat({ id: 'x' }, AT)),
    'absent means "the profile default", which is not the same value as false');
  assert.equal(timelineBeat({ id: 'x', presenter: 'top-left' }, AT).presenter, 'top-left');
  assert.equal(timelineBeat({ id: 'x', presenter: false }, AT).presenter, false);
});

test('a failed beat carries its error through instead of dropping it', () => {
  const b = timelineBeat({ id: 'x' }, { ...AT, error: 'selector never appeared' });
  assert.equal(b.error, 'selector never appeared');
});

test('an unclean build names the missed beats as the last word, not serve', () => {
  const lines = [];
  reportUncleanBuild((m) => lines.push(m), [{ id: '30-connect' }]);
  const out = lines.join('\n');
  assert.match(out, /30-connect/);
  assert.match(out, /missing scenes/);
});
