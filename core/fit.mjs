/**
 * Make the video a given length.
 *
 * Two levers, applied in that order because they cost different things:
 *
 *   1. DROP or RESTORE beats.   Changes what the video shows.
 *   2. STRETCH or SQUEEZE holds. Changes only how long it lingers.
 *
 * Holds are tried first when the gap is small, because trimming half a second
 * off six beats is invisible and dropping a scene is not. Beats are dropped
 * only once every hold is already at its floor — at which point the video
 * genuinely does not fit and something has to go.
 *
 * What gets dropped is decided by a beat's `weight`: a number a planner or a
 * writer sets to say how much this beat is worth. Absent one, the ranking falls
 * back to position — an outro and an opening title are structural, and the
 * beats in the middle are the ones a shorter cut loses.
 *
 * Pure: takes beats, returns beats. The caller writes the file, so a --dry-run
 * costs nothing and a bad fit is never half-applied.
 */

import { estimate, beatSeconds, HOLD_FLOOR, HOLD_CEILING, clock } from './duration.mjs';

/** Within this of the target, stop — further nudging is noise, not fitting. */
export const TOLERANCE = 0.75;

/**
 * How defensible a beat is, highest first. Structural beats resist dropping.
 *
 * `weight` is the planner's opinion and wins when present. Otherwise: the first
 * and last beats are the frame of the video and are never the cheapest thing to
 * lose, and everything else is ranked by how much time it would give back —
 * dropping one 9-second scroll beats dropping three 3-second ones.
 */
function keepScore(beat, i, all, pacing) {
  if (Number.isFinite(Number(beat.weight))) return Number(beat.weight);
  if (i === 0 || i === all.length - 1) return 100;
  // Negative, so the LONGEST beat is the first candidate to go: it buys the
  // most time for the fewest scenes lost.
  return -beatSeconds(beat, pacing);
}

/** Beats that may be dropped, cheapest to keep first. */
function droppableOrder(beats, pacing) {
  return beats
    .map((beat, i) => ({ beat, i, score: keepScore(beat, i, beats, pacing) }))
    .filter((e) => e.i !== 0 && e.i !== beats.length - 1 && e.beat.pinned !== true)
    .sort((a, b) => a.score - b.score);
}

/**
 * Push every hold toward a bound until the total lands on target.
 *
 * Proportional, not uniform: a 6-second scroll and a 2-second title should not
 * both give up 0.4s, because the title has proportionally far less to give.
 *
 * @returns { beats, moved } — moved is the seconds actually recovered, which is
 *          less than asked for when everything hit its bound.
 */
function reshape(beats, pacing, deltaWanted) {
  const adjustable = beats.filter((b) => Number.isFinite(Number(b.hold)));
  const total = adjustable.reduce((n, b) => n + Number(b.hold), 0);
  if (total <= 0 || adjustable.length === 0) return { beats, moved: 0 };

  // Shrinking, so every hold scales by the same factor and the video keeps its
  // rhythm; the bounds then clamp whatever that factor asks for.
  const factor = (total + deltaWanted) / total;
  let moved = 0;
  const out = beats.map((b) => {
    if (!Number.isFinite(Number(b.hold))) return b;
    const was = Number(b.hold);
    const want = was * factor;
    const now = Math.round(Math.min(HOLD_CEILING, Math.max(HOLD_FLOOR, want)) * 100) / 100;
    moved += now - was;
    return now === was ? b : { ...b, hold: now };
  });
  return { beats: out, moved };
}

/**
 * Fit a beat list to a target length.
 *
 * @param opts { beats, pacing, target, log }
 * @returns { beats, before, after, target, dropped, notes }
 * @throws on a target nothing could satisfy — a request for a 3-second video
 *         is a typo, and silently returning the shortest possible cut would
 *         hide it.
 */
export function fitToTarget(opts = {}) {
  const beats = opts.beats || [];
  const pacing = opts.pacing || {};
  const target = Number(opts.target);
  const notes = [];

  if (!Number.isFinite(target) || target <= 0) {
    throw new Error(`fit: "${opts.target}" is not a length to aim for`);
  }
  if (beats.length === 0) throw new Error('fit: there are no beats to fit');

  const before = estimate(beats, pacing).seconds;
  let current = beats;
  const dropped = [];

  // ── Too long ───────────────────────────────────────────────────────────────
  // Squeeze first, drop only what squeezing could not save.
  let over = estimate(current, pacing).seconds - target;
  if (over > TOLERANCE) {
    const squeezed = reshape(current, pacing, -over);
    current = squeezed.beats;
    over = estimate(current, pacing).seconds - target;

    const order = droppableOrder(current, pacing);
    for (const entry of order) {
      if (over <= TOLERANCE) break;
      // A beat and everything that depends on it go together. A route step's
      // `needs` names the step before it: "Configure Agents" is disabled until a
      // card is chosen, so dropping the card click to save four seconds leaves a
      // beat that can only fail. Transitive, because routes are chains.
      const doomed = new Set([entry.beat.id]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const b of current) {
          if (b.needs && doomed.has(b.needs) && !doomed.has(b.id)) {
            doomed.add(b.id);
            grew = true;
          }
        }
      }
      const without = current.filter((b) => !doomed.has(b.id));
      // Never drop below a video: an opening, one thing happening, and an end.
      if (without.length < 3) {
        notes.push('stopped dropping at 3 beats — below that it is not a walkthrough');
        break;
      }
      dropped.push(...[...doomed].filter((id) => current.some((b) => b.id === id)));
      current = without;
      over = estimate(current, pacing).seconds - target;
    }

    // Dropping is coarse and regularly overshoots. One more pass reclaims the
    // slack as longer holds rather than leaving the cut short and abrupt.
    const settled = estimate(current, pacing).seconds;
    if (target - settled > TOLERANCE) {
      current = reshape(current, pacing, target - settled).beats;
    }
  }

  // ── Too short ──────────────────────────────────────────────────────────────
  // Only holds are stretched. Inventing beats to pad a video would mean
  // inventing selectors, which is the one thing nothing here is allowed to do.
  let under = target - estimate(current, pacing).seconds;
  if (under > TOLERANCE) {
    const stretched = reshape(current, pacing, under);
    current = stretched.beats;
    under = target - estimate(current, pacing).seconds;
    if (under > TOLERANCE) {
      notes.push(
        `every beat is at its ${HOLD_CEILING}s ceiling and the cut is still `
        + `${clock(under)} short — it needs more to show, not longer to show it.\n`
        + '    Give it more screens: herocap tour --url … --target …');
    }
  }

  const after = estimate(current, pacing).seconds;
  if (dropped.length > 0) {
    notes.push(`dropped to fit: ${dropped.join(', ')}`);
  }
  return { beats: current, before, after, target, dropped, notes };
}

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
