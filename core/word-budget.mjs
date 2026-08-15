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
 * The word budget each beat's dialogue has, at this length.
 *
 * This is how a length target reaches the SCRIPT. A 30-second cut and a
 * 2-minute cut of the same app should not carry the same narration, and a
 * writer handed a per-beat budget writes to it instead of being sped up
 * afterwards to 1.35x by narrate.mjs.
 */
export function budgets(beats, pacing, rate = 170) {
  const { perBeat } = estimate(beats, pacing);
  return Object.fromEntries(perBeat.map((b) => {
    const usable = Math.max(0, b.seconds - 0.6);
    return [b.id, Math.max(0, Math.floor((usable * rate) / 60))];
  }));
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
