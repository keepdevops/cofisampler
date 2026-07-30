/**
 * capture.mjs needs a browser, so almost none of it is unit-testable — but the
 * one part that must not drift is pure: which authored fields survive into
 * timeline.json.
 *
 * That matters more than it looks. No stage after capture ever reads beats.json
 * again; overlay and the player both read the timeline. A field left out of
 * timelineBeat() therefore becomes a documented beats.json key that silently
 * does nothing — no error, no warning, just a setting with no effect.
 *
 *   npm test        (node --test core/capture.test.mjs)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { timelineBeat } from './capture.mjs';

const AT = { start: 1.4204, end: 4.8851, box: null, error: null };

test('the authored copy fields all reach the timeline', () => {
  const b = timelineBeat({ id: '01-open', chapter: 'Intro', caption: 'Ledgerly' }, AT);
  assert.equal(b.id, '01-open');
  assert.equal(b.chapter, 'Intro');
  assert.equal(b.caption, 'Ledgerly');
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

test('a failed beat carries its error through instead of dropping it', () => {
  const b = timelineBeat({ id: 'x' }, { ...AT, error: 'selector never appeared' });
  assert.equal(b.error, 'selector never appeared');
});
