import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  beatSeconds, estimate, clock, parseTarget, wordBudget, PREROLL,
} from './duration.mjs';

const pacing = { settle: 0.45, typeDelay: 45 };

test('reproduces a real recorded run, beat for beat', () => {
  // The model's whole claim is that it predicts a capture without running one.
  // This checks it against an actual timeline committed in the repo, so a
  // change to the constants that breaks the prediction fails here.
  const here = new URL('.', import.meta.url).pathname;
  const spec = JSON.parse(readFileSync(join(here, '../profiles/localhost/beats.json'), 'utf8'));
  const tl = JSON.parse(readFileSync(join(here, '../profiles/localhost/work/timeline.json'), 'utf8'));

  const recorded = tl.beats.map((b) => spec.beats.find((s) => s.id === b.id));
  // Only meaningful while the committed profile still matches the timeline.
  if (recorded.some((b) => !b)) return;
  // And only against a CLEAN run. A failed beat's duration is the click
  // timeout, not what its action costs — calibrating against one would teach
  // the model that a click takes five seconds.
  if ((tl.failures || []).length > 0) return;
  // Custom actions are costed at a flat default by design; a profile using them
  // is not evidence about the built-ins.
  const BUILT_IN = new Set(['hold', 'goto', 'click', 'hover', 'type', 'waitFor', 'scroll', 'tabTo']);
  if (recorded.some((b) => !BUILT_IN.has(b.action))) return;

  const { seconds, perBeat } = estimate(recorded, spec.pacing);
  for (const [i, got] of perBeat.entries()) {
    const actual = tl.beats[i].end - tl.beats[i].start;
    assert.ok(Math.abs(got.seconds - actual) < 0.05,
      `${got.id}: predicted ${got.seconds.toFixed(2)}s, recorded ${actual.toFixed(2)}s`);
  }
  assert.ok(Math.abs(seconds - tl.duration) < 0.25,
    `whole video: predicted ${seconds.toFixed(2)}s, recorded ${tl.duration.toFixed(2)}s`);
});

test('a hold beat is its hold plus settle', () => {
  assert.ok(Math.abs(beatSeconds({ action: 'hold', hold: 3 }, pacing) - 3.47) < 0.01);
});

test('a hover costs more than a hold — the cursor has to travel', () => {
  assert.ok(beatSeconds({ action: 'hover', hold: 3 }, pacing)
    > beatSeconds({ action: 'hold', hold: 3 }, pacing));
});

test('typing is counted per character, from pacing', () => {
  const short = beatSeconds({ action: 'type', hold: 2, text: 'hi' }, pacing);
  const long = beatSeconds({ action: 'type', hold: 2, text: 'x'.repeat(42) }, pacing);
  assert.ok(Math.abs((long - short) - 40 * 0.045) < 0.01);
});

test('a scroll beat is dominated by its scrollSeconds', () => {
  assert.ok(Math.abs(
    beatSeconds({ action: 'scroll', hold: 2, scrollSeconds: 8 }, pacing) - 10.45) < 0.01);
});

test('an unknown action is costed rather than treated as free', () => {
  assert.ok(beatSeconds({ action: 'someCustomAction', hold: 2 }, pacing) > 2.45);
});

test('the estimate includes the lead-in before the first beat', () => {
  const { seconds } = estimate([{ action: 'hold', hold: 3 }], pacing);
  assert.ok(Math.abs(seconds - (3.47 + PREROLL)) < 0.01);
});

test('a length reads the way a person would type one', () => {
  assert.equal(parseTarget(45), 45);
  assert.equal(parseTarget('45'), 45);
  assert.equal(parseTarget('45s'), 45);
  assert.equal(parseTarget('1:30'), 90);
  assert.equal(parseTarget('2m'), 120);
  assert.equal(parseTarget('1m30s'), 90);
  assert.equal(parseTarget(''), null);
  assert.equal(parseTarget(undefined), null);
});

test('an unreadable length is refused, not defaulted', () => {
  assert.throws(() => parseTarget('soon'), /not a length/);
  assert.throws(() => parseTarget('1:75'), /not a length/);
});

test('clock formats the way a player does', () => {
  assert.equal(clock(64), '1:04');
  assert.equal(clock(9), '0:09');
  assert.equal(clock(0), '0:00');
});

test('a longer window buys more words', () => {
  assert.ok(wordBudget(6) > wordBudget(3));
  assert.equal(wordBudget(0.5), 0);
});

test('a goto is not charged a settle it never takes', () => {
  // Measured: a goto beat holding 1.71s ran 1.83s, not 3.36s. The action waits
  // for its own selector instead of sleeping, so the settle does not apply.
  const got = beatSeconds({ action: 'goto', hold: 1.71, url: 'http://x' }, pacing);
  assert.ok(Math.abs(got - 1.83) < 0.02, `goto predicted ${got.toFixed(2)}s, measured 1.83s`);
});

test('a 15-beat tour predicts within a second of what it recorded', () => {
  // The real cofiswarm tour: 15 beats, recorded at 55.35s.
  const beats = [
    { id: '01-open', action: 'hold', hold: 1.71 },
    { id: '10-see-0', action: 'hover', hold: 1.71 },
    ...[1, 2, 3].flatMap((i) => [
      { id: `${i}0-back`, action: 'goto', hold: 1.71, url: 'http://x' },
      { id: `${i}0-to-1`, action: 'click', hold: 1.71 },
      { id: `${i}0-to-2`, action: 'click', hold: 1.71 },
      { id: `${i}0-see`, action: 'scroll', hold: 1.71, scrollSeconds: 6 },
    ]),
    { id: '99-outro', action: 'hold', hold: 1.71 },
  ];
  const { seconds } = estimate(beats, pacing);
  assert.ok(Math.abs(seconds - 55.35) < 1.0,
    `predicted ${seconds.toFixed(2)}s for a tour that recorded 55.35s`);
});
