// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  beatSeconds, estimate, clock, parseTarget, wordBudget, screensForTarget,
  PREROLL, ACTION_COST, SCREENS_FLOOR, SCREENS_BUDGET_CEILING,
} from './duration.mjs';

const pacing = { settle: 0.45, typeDelay: 45 };

test('reproduces a real recorded run, beat for beat', () => {
  // The model's whole claim is that it predicts a capture without running one,
  // so it is checked against an actual recording — and against one that is
  // COMMITTED. It used to read profiles/localhost/work/timeline.json, which
  // .gitignore excludes, so on a clean checkout this threw ENOENT; and on a
  // machine that had it, the built-in guard below returned early because that
  // profile uses selectOption, connect and awaitResult. The test that was
  // meant to stop a bad constant reaching the fitter had stopped asserting.
  const here = new URL('.', import.meta.url).pathname;
  const fx = JSON.parse(readFileSync(join(here, 'duration.fixture.json'), 'utf8'));

  const recorded = fx.timeline.beats.map((b) => fx.beats.find((s) => s.id === b.id));
  assert.ok(recorded.every(Boolean), 'the fixture timeline and its beats must agree');

  const { seconds, perBeat } = estimate(recorded, fx.pacing);
  for (const [i, got] of perBeat.entries()) {
    const actual = fx.timeline.beats[i].end - fx.timeline.beats[i].start;
    // 0.10, not 0.05. The actions THIS fixture calibrates land within 0.035;
    // the slack is for the ones it merely re-checks, where the spread between
    // applications is real — hover measures 0.79 here, 0.86 on the run the
    // constant came from and 0.76–0.90 across the shipped profiles. Tightening
    // this would mean over-fitting a shared constant to one fixture's page.
    assert.ok(Math.abs(got.seconds - actual) < 0.10,
      `${got.id}: predicted ${got.seconds.toFixed(2)}s, recorded ${actual.toFixed(2)}s`);
  }

  // The beats alone, which is what ACTION_COST actually governs.
  const beatSum = perBeat.reduce((n, b) => n + b.seconds, 0);
  const recordedSpan = fx.timeline.beats.at(-1).end - fx.timeline.beats[0].start;
  assert.ok(Math.abs(beatSum - recordedSpan) < 0.2,
    `beats: predicted ${beatSum.toFixed(2)}s, recorded ${recordedSpan.toFixed(2)}s`);

  // And the whole video, asserted BY DIRECTION as well as by size. PREROLL is
  // 1.73 and this fixture's page starts painting in 1.39, because PREROLL is
  // deliberately the pessimistic figure — degap can only ever reduce it, and a
  // video that lands under its target is fine where one that runs over has to
  // be cut again. So the residual is expected, and expected to be positive; a
  // prediction that came in UNDER the recording would be the real regression.
  assert.ok(seconds >= fx.timeline.duration,
    `predicted ${seconds.toFixed(2)}s is under the recorded ${fx.timeline.duration.toFixed(2)}s`);
  assert.ok(seconds - fx.timeline.duration < 0.6,
    `whole video: predicted ${seconds.toFixed(2)}s, recorded ${fx.timeline.duration.toFixed(2)}s`);
});

test('the fixture exercises the actions no shipped profile could calibrate', () => {
  // Without this the fixture can quietly lose the very beats it exists for —
  // and the reproduction test above would still pass, on the built-ins alone.
  const here = new URL('.', import.meta.url).pathname;
  const fx = JSON.parse(readFileSync(join(here, 'duration.fixture.json'), 'utf8'));
  const actions = new Set(fx.beats.map((b) => b.action));
  for (const a of ['check', 'choose', 'selectOption', 'connect', 'awaitResult', 'tabTo']) {
    assert.ok(actions.has(a), `the fixture no longer covers "${a}"`);
  }
  // Two awaitResult beats with DIFFERENT quiet windows, which is what shows the
  // cost tracks `quiet` rather than being a constant that happens to fit one.
  const quiets = new Set(fx.beats.filter((b) => b.action === 'awaitResult').map((b) => b.quiet));
  assert.ok(quiets.size >= 2, 'the fixture must vary `quiet` to calibrate awaitResult');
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

/* ── the interact actions, measured ─────────────────────────────────────── */

test('awaitResult costs its quiet window, not a flat default', () => {
  // Measured by varying it on one page: quiet 1.5 ran 1.53s, quiet 2.5 ran
  // 2.54s. A flat cost predicted 0.56 for both.
  const a = beatSeconds({ action: 'awaitResult', quiet: 1.5, hold: 2 }, pacing);
  const b = beatSeconds({ action: 'awaitResult', quiet: 2.5, hold: 2 }, pacing);
  assert.ok(Math.abs((b - a) - 1.0) < 0.01, `${a} → ${b}`);
});

test('awaitResult pays no settle', () => {
  // Its quiet branch returns without calling settle — compute/actions/await-result.mjs.
  const withSettle = beatSeconds({ action: 'awaitResult', quiet: 1.5, hold: 2 }, { settle: 0.45 });
  const without = beatSeconds({ action: 'awaitResult', quiet: 1.5, hold: 2 }, { settle: 0 });
  assert.equal(withSettle, without);
});

test('an awaitResult with no quiet uses the action default', () => {
  assert.equal(beatSeconds({ action: 'awaitResult', hold: 0 }, { settle: 0 }),
    beatSeconds({ action: 'awaitResult', quiet: 1.5, hold: 0 }, { settle: 0 }));
});

test('a longer target asks for more screens, not longer stares', () => {
  // Fit can only stretch holds. Discovery has to walk farther, and the budget
  // is this arithmetic — one screen per ~15s, clamped so a 10-minute ask is
  // not a crawl of the whole site.
  assert.equal(screensForTarget(45), SCREENS_FLOOR);
  assert.equal(screensForTarget(90), 6);
  assert.equal(screensForTarget(180), 12);
  assert.equal(screensForTarget(600), SCREENS_BUDGET_CEILING);
  assert.equal(screensForTarget(null), null);
});

test('every interact action is costed, none falls through to the default', () => {
  // The bug this slice fixes: check, choose, selectOption, connect and
  // awaitResult were all "assumed to behave like a click" at 0.56, and three of
  // the five do not — connect is nearly 3x that.
  for (const a of ['check', 'choose', 'selectOption', 'connect', 'tabTo']) {
    assert.ok(ACTION_COST[a] !== undefined, `"${a}" has no measured cost`);
  }
  assert.ok(ACTION_COST.connect > 2 * ACTION_COST.click,
    'connect drags through 24 pointer moves; costing it like a click under-predicts every graph beat');
});
