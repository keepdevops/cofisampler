// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What a lap of the agent is worth, and when to stop lapping.
 *
 *   node --test compute/agent/agent-score.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  scoreLap, explain, plateaued, progressOf, POINTS, PLATEAU_GAIN, PLATEAU_LAPS,
} from './agent-score.mjs';

// ── the arithmetic ──────────────────────────────────────────────────────────

test('a score is the sum of its terms, and the terms are returned', () => {
  const { score, breakdown } = scoreLap({ screens: 4, newScreens: 2, payoffs: 1 });
  assert.equal(score, 4 * POINTS.screen + 2 * POINTS.newScreen + POINTS.payoff);
  assert.deepEqual(breakdown.map((b) => b.what), ['screens', 'newScreens', 'payoffs']);
  assert.deepEqual(breakdown.find((b) => b.what === 'newScreens'),
    { what: 'newScreens', count: 2, each: POINTS.newScreen, points: 2 * POINTS.newScreen });
});

test('what a lap cost is subtracted, not merely reported', () => {
  const clean = scoreLap({ screens: 3, presses: 2 });
  const costly = scoreLap({
    screens: 3, presses: 2, dropped: 2, refused: 1, captureFailures: 1,
  });
  assert.equal(costly.score,
    clean.score + 2 * POINTS.dropped + POINTS.refused + POINTS.captureFailure);
  assert.ok(costly.score < clean.score);
});

test('nothing found is nothing scored, and the breakdown is empty', () => {
  const { score, breakdown } = scoreLap({});
  assert.equal(score, 0);
  assert.deepEqual(breakdown, []);
});

test('a term with a count of zero earns no line — the breakdown is read', () => {
  const { breakdown } = scoreLap({ screens: 2, dropped: 0 });
  assert.deepEqual(breakdown.map((b) => b.what), ['screens']);
});

test('a lap that only re-walks known ground scores far below one that reaches in', () => {
  // This ordering is the whole reason the agent runs more than one lap, and the
  // reason `screen` is worth so much less than `newScreen`.
  const repeat = scoreLap({ screens: 5 }).score;
  const further = scoreLap({ screens: 5, newScreens: 2, payoffs: 1 }).score;
  assert.ok(further > repeat * 2, `${further} should dwarf ${repeat}`);
});

test('the payoff outranks every other single thing a lap can find', () => {
  const best = Math.max(...Object.values(POINTS));
  assert.equal(POINTS.payoff, best);
});

test('a filmed named wire and a model pick score, and dropped echoes cost', () => {
  const { score, breakdown } = scoreLap({ wires: 1, models: 2, effects: 3, echoes: 1 });
  assert.equal(score,
    POINTS.wire + 2 * POINTS.modelPick + 3 * POINTS.effect + POINTS.echo);
  assert.deepEqual(breakdown.map((b) => b.what), ['wires', 'models', 'effects', 'echoes']);
});

test('path terms that found something count as progress, echoes do not', () => {
  const found = progressOf(scoreLap({ screens: 4, wires: 1, models: 1, effects: 1 }).breakdown);
  assert.equal(found, POINTS.wire + POINTS.modelPick + POINTS.effect);
  assert.equal(progressOf(scoreLap({ echoes: 4, dropped: 1 }).breakdown), 0);
});

// ── refusing bad evidence rather than scoring it as zero ────────────────────

test('a count that is not a whole number is refused, naming the field', () => {
  assert.throws(() => scoreLap({ screens: 1.5 }), /screens/);
  assert.throws(() => scoreLap({ screens: Number.NaN }), /screens/);
  assert.throws(() => scoreLap({ presses: '3' }), /presses/);
});

test('a negative count is refused — these are things seen, not adjustments', () => {
  assert.throws(() => scoreLap({ dropped: -2 }), /dropped/);
});

test('evidence this cannot score is refused, not silently ignored', () => {
  // A caller with a typo would otherwise get a plausible score built from
  // whichever fields it happened to spell right.
  assert.throws(() => scoreLap({ newscreens: 2 }), /not evidence|One of/);
});

test('an absent field is simply absent, so callers need not fill every one', () => {
  assert.equal(scoreLap({ screens: 1, dropped: null }).score, POINTS.screen);
});

test('explain says the arithmetic out loud, sign included', () => {
  const { breakdown } = scoreLap({ newScreens: 1, dropped: 2 });
  assert.deepEqual(explain(breakdown), [
    `newScreens ×1 @ ${POINTS.newScreen} = +${POINTS.newScreen}`,
    `dropped ×2 @ ${POINTS.dropped} = ${2 * POINTS.dropped}`,
  ]);
});

// ── the plateau ─────────────────────────────────────────────────────────────

test('progress is what a lap LEARNED, not the size of the video it filmed', () => {
  // `screens` counts everything the lap filmed and therefore grows with the
  // store. Judging the plateau on it declared a plateau on a run that was
  // finding two brand-new screens every lap.
  const { breakdown } = scoreLap({ screens: 9, newScreens: 1, dropped: 3 });
  assert.equal(progressOf(breakdown), POINTS.newScreen);
});

test('a first lap can never be a plateau — one lap is not a streak', () => {
  assert.equal(plateaued([12]), false);
  assert.equal(plateaued([]), false);
});

test('one lap that learned nothing is not enough to stop', () => {
  // Same reasoning as REFUSE_AFTER in learned.mjs: one flat lap can be an app
  // mid-deploy or a model that timed out, and stopping on it leaves the next
  // lap's knowledge unused.
  assert.equal(plateaued([12, 0]), false);
});

test('two laps in a row that learn nothing stop the loop', () => {
  assert.equal(plateaued([12, 0, 0]), true);
  assert.equal(PLATEAU_LAPS, 2);
});

test('a lap that learned something clears the streak', () => {
  assert.equal(plateaued([0, 0, 30]), false);
  assert.equal(plateaued([0, 0, 30, 31]), false);
});

test('a steady rate of discovery never plateaus, however flat the total score', () => {
  // The bug this replaced: two new screens a lap is a CONSTANT score, and a
  // constant score read as no progress.
  const steady = [1, 2, 3].map(() => progressOf(scoreLap({ screens: 9, newScreens: 2 }).breakdown));
  assert.equal(plateaued(steady), false);
});

test('learning means more than PLATEAU_GAIN points, not merely more than none', () => {
  const crawl = PLATEAU_GAIN - 1;
  assert.equal(plateaued([crawl, crawl]), true);
  assert.equal(plateaued([PLATEAU_GAIN, PLATEAU_GAIN]), false);
});

test('the threshold is overridable, so a caller can be stricter or more patient', () => {
  assert.equal(plateaued([10, 20], { gain: 100 }), true);
  assert.equal(plateaued([0, 0], { laps: 5 }), false);
});

test('what a lap paid does not count as having learned anything', () => {
  // A lap that only refused controls and dropped beats has negative terms and
  // nothing new, and must read as stalled rather than as busy.
  const { breakdown } = scoreLap({ screens: 4, refused: 2, captureFailures: 1 });
  assert.equal(progressOf(breakdown), 0);
});

test('a line over its word budget costs a point — films score their dialogue', () => {
  const r = scoreLap({ screens: 2, tight: 3 });
  assert.equal(r.score, 2 * 1 + 3 * -1);
  assert.deepEqual(r.breakdown.find((b) => b.what === 'tight'), { what: 'tight', count: 3, each: -1, points: -3 });
});
