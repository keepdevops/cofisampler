/**
 * How many words a beat's dialogue has room for.
 *
 * Separate from fit.mjs because it is a different question. Fit decides how
 * long each beat is *on screen*; this turns that into a budget for the WORDS,
 * which is what makes `explore → plan → fit → write` work in that order: the
 * writer is handed a per-beat allowance instead of narration written for two
 * minutes being sped up to 1.35x by narrate.mjs to fit thirty seconds.
 */

import { estimate } from './duration.mjs';

/**
 * Words that fit in a slot of this many seconds. 0.6s is left as air, so a
 * line does not start on the cut and run into the next beat.
 */
export function wordsFor(seconds, rate = 170) {
  const usable = Math.max(0, Number(seconds) - 0.6);
  return Math.max(0, Math.floor((usable * rate) / 60));
}

export function budgets(beats, pacing, rate = 170) {
  const { perBeat } = estimate(beats, pacing);
  return Object.fromEntries(perBeat.map((b) => [b.id, wordsFor(b.seconds, rate)]));
}

/**
 * Budgets from what was FILMED, not predicted.
 *
 * After a take the real length of every beat is known, so the duration model's
 * estimate is strictly worse. Reads timeline.json as it stands — degapped or
 * not, its slots are the ones the captions will be laid on.
 */
export function takeBudgets(timeline, rate = 170) {
  return Object.fromEntries((timeline?.beats || [])
    .map((b) => [b.id, wordsFor(Number(b.end) - Number(b.start), rate)]));
}

/** What a beat actually says out loud — narration, or the caption it falls back to. */
export function spokenWords(beat) {
  const spoken = typeof beat?.narration === 'string' ? beat.narration : beat?.caption;
  if (typeof spoken !== 'string') return null;
  return spoken.split(/\s+/).filter(Boolean).length;
}

/**
 * The beats whose spoken line is longer than the room given for it.
 *
 * Split out from tightLines because the script writer already knows the
 * budgets — it was handed them — and re-deriving them from pacing there would
 * be a second copy of this rule that can disagree with this one.
 *
 * @param room  { beatId: words } as budgets() returns
 */
export function overBudget(beats, room = {}) {
  return beats.filter((b) => {
    const said = spokenWords(b);
    return said !== null && said > (room[b.id] ?? Infinity);
  });
}

/**
 * The beats whose dialogue no longer fits the time they have.
 *
 * Shared by `fit` (a shorter cut gives every line less room) and the repair loop
 * (a drop leaves the surrounding narration describing something the video no
 * longer shows). Both need to say the same thing, and saying it is the
 * difference between a re-cut that works and one narrate.mjs quietly speeds up
 * to 1.35x.
 */
export function tightLines(beats, pacing) {
  return overBudget(beats, budgets(beats, pacing));
}
