// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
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

/**
 * A set of beat ids grown to include everything that depends on them.
 *
 * `needs` names a prerequisite: "Configure Agents" is disabled until a card is
 * chosen, so dropping the card click leaves a beat that can only fail.
 * Transitive, because routes are chains.
 *
 * Exported because repair.mjs drops beats too, and a second implementation of
 * this rule would drift — leaving a dependant behind is exactly the bug `needs`
 * exists to prevent.
 */
export function withDependants(beats, seed) {
  const doomed = new Set(seed);
  let grew = true;
  while (grew) {
    grew = false;
    for (const b of beats) {
      if (b.needs && doomed.has(b.needs) && !doomed.has(b.id)) {
        doomed.add(b.id);
        grew = true;
      }
    }
  }
  return doomed;
}

/**
 * Resolve beats that cannot coexist, whatever the target length.
 *
 * `needs` says "this beat requires that one". Nothing said **"this beat
 * destroys that one"**, and the difference is a whole shoot: in profiles/distill
 * choosing "SFT" removes the quantisation controls from the page — it is the
 * mode that turns distillation off — and two later beats were planned against
 * controls that no longer existed. No chain of prerequisites can express that.
 *
 * Run unconditionally, not only when a cut is too long, because a conflicting
 * pair is broken at **any** length. Fitting is about seconds; this is about
 * whether the beats can happen at all.
 *
 * A conflict is a property of the pair, so declaring it on either side is
 * enough. `weight` decides which side survives — that is the planner's opinion
 * of what the video is for, and array order is not an opinion about anything.
 *
 * @returns { beats, dropped, notes } — `beats` is the same array when there was
 *          nothing to resolve, so this costs nothing on every profile that has
 *          no exclusions.
 */
export function resolveExclusions(beats, pacing = {}) {
  const list = beats || [];
  const byId = new Set(list.map((b) => b.id));

  const pairs = [];
  for (const b of list) {
    for (const other of [].concat(b.excludes || [])) {
      // A beat excluding itself states nothing, and a stale id after a re-cut
      // is ordinary in a hand-edited beats.json — neither is worth failing a
      // whole video over.
      if (other === b.id || !byId.has(other)) continue;
      pairs.push([b.id, other]);
    }
  }
  if (pairs.length === 0) return { beats: list, dropped: [], notes: [] };

  const notes = [];
  const dropped = [];
  let current = list;

  for (const [x, y] of pairs) {
    const index = new Map(current.map((b, i) => [b.id, i]));
    // Already resolved by an earlier pair — this is what makes a chain of
    // exclusions converge instead of cascading until nothing is left.
    if (!index.has(x) || !index.has(y)) continue;

    // Deliberately NOT keepScore. Its fallback ranks by duration, because when
    // you are fitting, the longest beat buys back the most seconds — but
    // seconds are not the currency of a conflict, and settling one by which
    // beat happens to run longer is not an opinion about anything.
    //
    // `weight` is an opinion, so it decides when both sides carry one.
    // Otherwise the later beat goes: the earlier one has more downstream
    // `needs` hanging off it, so dropping it costs more of the video.
    const w = (id) => Number(current[index.get(id)].weight);
    const loser = (Number.isFinite(w(x)) && Number.isFinite(w(y)) && w(x) !== w(y))
      ? (w(x) < w(y) ? x : y)
      : (index.get(x) > index.get(y) ? x : y);
    const kept = loser === x ? y : x;

    const doomed = withDependants(current, [loser]);
    const gone = current.filter((b) => doomed.has(b.id)).map((b) => b.id);
    current = current.filter((b) => !doomed.has(b.id));
    dropped.push(...gone);
    notes.push(`${loser} cannot coexist with ${kept} — dropped ${gone.join(', ')}`);
    if (current.length < 3) {
      notes.push('⚠ resolving exclusions left fewer than 3 beats — check the conflicts in beats.json');
    }
  }

  return { beats: current, dropped, notes };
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
/**
 * The longest fit may stretch a hold: `pacing.maxHold`, else the measured
 * default. A choice about pace, so the profile may make it — a sales pitch
 * needs ~15 words a beat and 3.5s holds about nine. Bounded both ways: under
 * the floor every hold would be squeezed, and past 15s a held frame is a
 * still, not a beat. Thrown, because a quietly ignored setting is a video
 * the wrong length with nothing saying why.
 *
 * @param {{ maxHold?: unknown }} [pacing]
 */
export function holdCeiling(pacing = {}) {
  if (pacing?.maxHold === undefined) return HOLD_CEILING;
  const n = Number(pacing.maxHold);
  if (typeof pacing.maxHold !== 'number' || !Number.isFinite(n) || n < HOLD_FLOOR || n > 15) {
    throw new Error(`fit: pacing.maxHold must be a number of seconds from ${HOLD_FLOOR} to 15 `
      + `(got ${JSON.stringify(pacing.maxHold)}) — set it in beats.json "pacing", or tour --max-hold`);
  }
  return n;
}

function reshape(beats, pacing, deltaWanted) {
  const linger = deltaWanted > 0
    ? (b) => b.action === 'hold' || b.action === 'hover'
      || b.action === 'scroll' || b.action === 'awaitResult'
    : () => true;
  const adjustable = beats.filter((b) => Number.isFinite(Number(b.hold)) && linger(b));
  const total = adjustable.reduce((n, b) => n + Number(b.hold), 0);
  if (total <= 0 || adjustable.length === 0) return { beats, moved: 0 };

  // Shrinking, so every hold scales by the same factor and the video keeps its
  // rhythm; the bounds then clamp whatever that factor asks for.
  const factor = (total + deltaWanted) / total;
  let moved = 0;
  const out = beats.map((b) => {
    if (!Number.isFinite(Number(b.hold))) return b;
    if (deltaWanted > 0 && !linger(b)) return b;
    const was = Number(b.hold);
    const want = was * factor;
    const now = Math.round(Math.min(holdCeiling(pacing), Math.max(HOLD_FLOOR, want)) * 100) / 100;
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
  // Checked up front: a bad ceiling is refused even when no hold needs moving.
  holdCeiling(pacing);

  if (!Number.isFinite(target) || target <= 0) {
    throw new Error(`fit: "${opts.target}" is not a length to aim for`);
  }
  if (beats.length === 0) throw new Error('fit: there are no beats to fit');

  const before = estimate(beats, pacing).seconds;
  // Before any arithmetic: a pair that cannot coexist is broken at every
  // length, so this is not part of hitting a target — it just has to happen,
  // and fit is the one stage every cut passes through.
  const conflicts = resolveExclusions(beats, pacing);
  let current = conflicts.beats;
  const dropped = [...conflicts.dropped];
  notes.push(...conflicts.notes);
  // Stale tours used 6s–60s holds. Stretching to a long --target then left
  // those in the file; squeeze only runs when the cut is OVER the target.
  const linger = (b) => b.action === 'hold' || b.action === 'hover'
    || b.action === 'scroll' || b.action === 'awaitResult';
  current = current.map((b) => {
    if (!linger(b) || !Number.isFinite(Number(b.hold))) return b;
    const now = Math.min(holdCeiling(pacing), Math.max(HOLD_FLOOR, Number(b.hold)));
    return now === Number(b.hold) ? b : { ...b, hold: now };
  });
  // Counted separately from `dropped` purely so the report can keep the two
  // reasons apart. "dropped to fit" invites asking for a longer video, and a
  // longer video would not bring a conflict casualty back.
  const droppedToFit = [];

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
      // A beat and everything that depends on it go together — see
      // withDependants. Dropping a card click to save four seconds otherwise
      // leaves the beat it enabled behind, able only to fail.
      const doomed = withDependants(current, [entry.beat.id]);
      const without = current.filter((b) => !doomed.has(b.id));
      // Never drop below a video: an opening, one thing happening, and an end.
      if (without.length < 3) {
        notes.push('stopped dropping at 3 beats — below that it is not a walkthrough');
        break;
      }
      const lost = [...doomed].filter((id) => current.some((b) => b.id === id));
      dropped.push(...lost);
      droppedToFit.push(...lost);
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
        `every beat is at its ${holdCeiling(pacing)}s ceiling and the cut is still `
        + `${clock(under)} short — it needs more to show, not longer to show it.\n`
        + '    Give it more screens: cofisample tour --url … --target …');
    }
  }

  const after = estimate(current, pacing).seconds;
  if (droppedToFit.length > 0) {
    notes.push(`dropped to fit: ${droppedToFit.join(', ')}`);
  }
  return { beats: current, before, after, target, dropped, notes };
}
