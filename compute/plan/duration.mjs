// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * How long will this be?
 *
 * You cannot fit a video to a target length without being able to answer that
 * before recording it — a capture costs a browser launch and a minute of real
 * time, so "render it and measure" is not a loop anyone can iterate in.
 *
 * The constants below are measured, not guessed. From a real degapped run of
 * profiles/localhost, every beat holding 3s:
 *
 *   01-open   hold    3.47s   → 0.02s over hold+settle
 *   02-look   hover   4.31s   → 0.86s   (cursor glide to the element)
 *   90-do     click   4.01s   → 0.56s   (glide, press, release)
 *   99-outro  hold    3.46s   → 0.01s
 *
 * So a beat costs `hold + settle + whatever its action does`, and the action
 * costs are per-action constants. That model reproduces the run above to within
 * a tenth of a second, which is far inside the precision a length target needs.
 *
 * Pure — no I/O, no browser — so the arithmetic is directly testable.
 */

/**
 * Seconds an action costs beyond hold and settle. Measured, see above.
 *
 * The second half of this table was measured on 2026-08-13 against
 * compute/plan/duration.fixture.json — a real capture of a fixture built for the
 * purpose, because no shipped profile could calibrate these: they were all
 * falling through to DEFAULT_COST, "assumed to behave like a click", and three
 * of the five do not. Three runs agreed to within 0.03s per beat.
 *
 *   check          0.69–0.75  (the first on a screen pays a longer glide)
 *   choose         0.69–0.72
 *   selectOption   0.69–0.71
 *   connect        1.48–1.52  (a glide, then 24 pointer moves, then a drop)
 *   tabTo          1.01–1.04
 *
 * `tabTo` was already here at 0.60 and was wrong by nearly half: the same
 * fixture measures 1.02, and six tabTo beats across profiles/distill and
 * profiles/demo-app measure 1.18 — a heavier application costs more to find a
 * control actionable in, and 1.02 is the floor of that range rather than its
 * middle. The rest of the original table re-measured within 0.07s and is left
 * alone; where it differs it over-predicts, which is the safe direction.
 */
export const ACTION_COST = {
  hold: 0.02,
  goto: 0.12,     // the navigation itself; see SKIPS_SETTLE below
  click: 0.56,
  tabTo: 1.02,
  hover: 0.86,
  waitFor: 0.10,
  type: 0.50,     // the glide; the typing itself is counted from the text
  scroll: 0.00,   // entirely described by scrollSeconds
  check: 0.71,
  choose: 0.70,
  selectOption: 0.69,
  connect: 1.49,
  awaitResult: 0.04,  // the poll overhead; the wait itself comes from `quiet`
};

/** An action cofisample does not know is assumed to behave like a click. */
const DEFAULT_COST = 0.56;

/**
 * Actions that do NOT pause for `pacing.settle`.
 *
 * `goto` navigates and waits for its own selector rather than sleeping, so
 * charging it a settle over-predicts every navigation beat. Measured on a real
 * 15-beat tour: a goto with hold 1.71 ran 1.83s, not the 3.36s the settle model
 * gave it — and three of them accounted for the whole 4.7s error in that video.
 *
 * `awaitResult` is here for a different reason, found the same way: its general
 * branch returns the moment the page goes quiet WITHOUT calling settle
 * (compute/actions/await-result.mjs — the selector and text branches do, the quiet one
 * does not), so charging it one over-predicts every result beat by 0.45s.
 */
const SKIPS_SETTLE = new Set(['goto', 'awaitResult']);

/**
 * The lead-in before the first beat: browser start and first paint. Measured
 * at 1.73s on the same run — beat 01-open starts there, not at zero.
 *
 * degap can only ever reduce this, so an estimate carrying it is a slight
 * OVER-estimate for a degapped cut. That is the safe direction to be wrong in:
 * a video that comes in a little under its target is fine, one that runs over
 * has to be cut again.
 */
export const PREROLL = 1.73;

/** Bounds a hold may be pushed between when fitting. Below the floor a caption
 *  cannot be read; above the ceiling the picture is simply static. 6s was
 *  enough to make a two-screen cut of a 3:00 ask look like dead air. */
export const HOLD_FLOOR = 1.6;
export const HOLD_CEILING = 3.5;

/**
 * Screens a tour should visit to fill a target with discovery rather than linger.
 *
 * Fit can only stretch holds (up to HOLD_CEILING). A longer --target that does
 * not walk farther used to become a 6-second stare on every beat. The ceiling
 * is a look, not a linger; extra length has to come from more screens.
 */
export const SECONDS_PER_SCREEN = 15;
export const SCREENS_FLOOR = 4;
export const SCREENS_BUDGET_CEILING = 24;

export function screensForTarget(seconds) {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s <= 0) return null;
  return Math.min(
    SCREENS_BUDGET_CEILING,
    Math.max(SCREENS_FLOOR, Math.round(s / SECONDS_PER_SCREEN)),
  );
}

/**
 * How long one beat will occupy.
 *
 * @param beat    a beat from beats.json
 * @param pacing  the spec's pacing block; `settle` and `typeDelay` are read
 * @returns seconds, never negative
 */
export function beatSeconds(beat = {}, pacing = {}) {
  const settle = SKIPS_SETTLE.has(beat.action) ? 0 : Number(pacing.settle ?? 0.45);
  const hold = Number.isFinite(Number(beat.hold)) ? Number(beat.hold) : 0;

  let action = ACTION_COST[beat.action];
  if (action === undefined) action = DEFAULT_COST;

  // A type beat is dominated by the typing, which is per-character and set by
  // pacing, not by the action.
  if (beat.action === 'type') {
    const delay = Number(pacing.typeDelay ?? 45) / 1000;
    action += String(beat.text ?? '').length * delay;
  }
  if (beat.action === 'scroll') {
    action += Number(beat.scrollSeconds ?? 0);
  }
  // An awaitResult is dominated by the window the page has to stay unchanged
  // for, which is set per beat and not by the action. Measured directly, by
  // varying it: quiet 1.5 ran 1.53s and quiet 2.5 ran 2.54s, on the same page.
  //
  // This is the TYPICAL cost and deliberately not the worst one. A beat that
  // waits on a selector waits as long as the application takes, which cofisample
  // cannot know; charging `timeout` instead would predict 30s for a beat that
  // usually costs 1.5. Under-predicting is also the harmless direction here,
  // uniquely: awaitResult hands its wait to degap as a gap (waitMarker), so the
  // wait is cut from the rendered video that `--target` is actually aiming at.
  if (beat.action === 'awaitResult') {
    action += Number(beat.quiet ?? 1.5);
  }

  return Math.max(0, hold + settle + action);
}

/**
 * How long the whole thing will be.
 *
 * @returns { seconds, perBeat } — perBeat is [{ id, seconds }], because a
 *          fitter needs to know WHERE the time is, not just how much there is.
 */
export function estimate(beats = [], pacing = {}) {
  const perBeat = beats.map((b) => ({ id: b.id, seconds: beatSeconds(b, pacing) }));
  const seconds = perBeat.reduce((n, b) => n + b.seconds, PREROLL);
  return { seconds, perBeat };
}

/** `1:04` — how a person reads a video length. */
export function clock(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Parse a target length the way someone would type one: `45`, `45s`, `1:30`,
 * `2m`, `1m30s`.
 *
 * @throws on anything it cannot read, rather than silently defaulting — a
 *         target that was misread produces a video of the wrong length with
 *         nothing to explain why.
 */
export function parseTarget(input) {
  if (input === null || input === undefined || input === '') return null;
  const raw = String(input).trim().toLowerCase();

  const clockForm = raw.match(/^(\d+):([0-5]?\d)$/);
  if (clockForm) return Number(clockForm[1]) * 60 + Number(clockForm[2]);

  const unitForm = raw.match(/^(?:(\d+(?:\.\d+)?)m)?\s*(?:(\d+(?:\.\d+)?)s?)?$/);
  if (unitForm && (unitForm[1] || unitForm[2])) {
    return (Number(unitForm[1] || 0) * 60) + Number(unitForm[2] || 0);
  }

  throw new Error(
    `not a length: "${input}". Write it as 45, 45s, 1:30, 2m or 1m30s`);
}

/**
 * How many words fit in a beat's window at a speaking rate.
 *
 * This is what lets a length target reach the DIALOGUE and not just the
 * timings: a beat given 6 seconds can carry a fuller line than the same beat
 * given 2, and a writer told the budget writes to it instead of being sped up
 * to 1.35x afterwards by narrate.mjs.
 *
 * @param seconds  the beat's window
 * @param rate     words per minute (narrate's default is 170)
 */
export function wordBudget(seconds, rate = 170) {
  // Leave a beat of silence at each end; a line that starts on the first frame
  // and ends on the last reads as clipped even when it technically fits.
  const usable = Math.max(0, Number(seconds) - 0.6);
  return Math.max(0, Math.floor((usable * Number(rate)) / 60));
}
