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

/** Seconds an action costs beyond hold and settle. Measured, see above. */
export const ACTION_COST = {
  hold: 0.02,
  goto: 0.12,     // the navigation itself; see SKIPS_SETTLE below
  click: 0.56,
  tabTo: 0.60,
  hover: 0.86,
  waitFor: 0.10,
  type: 0.50,     // the glide; the typing itself is counted from the text
  scroll: 0.00,   // entirely described by scrollSeconds
};

/** An action herocap does not know is assumed to behave like a click. */
const DEFAULT_COST = 0.56;

/**
 * Actions that do NOT pause for `pacing.settle`.
 *
 * `goto` navigates and waits for its own selector rather than sleeping, so
 * charging it a settle over-predicts every navigation beat. Measured on a real
 * 15-beat tour: a goto with hold 1.71 ran 1.83s, not the 3.36s the settle model
 * gave it — and three of them accounted for the whole 4.7s error in that video.
 */
const SKIPS_SETTLE = new Set(['goto']);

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
 *  cannot be read; above the ceiling the picture is simply static. */
export const HOLD_FLOOR = 1.6;
export const HOLD_CEILING = 6.0;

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
