// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What one lap of the autonomous agent was worth, and when to stop lapping.
 *
 * Streaks and counted evidence, in the spirit of `learned.mjs` — no weights that
 * were fitted to anything, no bandit, no model. Every number below is a stated
 * opinion about what a hero video needs, and a reader who disagrees can change
 * one line and see exactly which laps move.
 *
 * ── Pure, and the breakdown is the point ──────────────────────────────────
 *
 * `scoreLap` takes plain counts and returns a number PLUS the arithmetic that
 * produced it. An unexplained score is not actionable: "lap 3 scored 14" tells
 * an operator nothing, and "lap 3 scored 14 — two new screens, one payoff, one
 * beat dropped" tells them whether to run a fourth. So the breakdown is a
 * returned value rather than something the log reconstructs, and both the CLI
 * and the web UI print the same one.
 *
 * A count that is not a whole number ≥ 0 is refused rather than coerced, for the
 * reason server-run.mjs gives about its own allowlist: quietly reading `NaN`
 * screens as zero hides a caller that lost its evidence, and the only symptom
 * would be an agent that reports a plateau it never reached.
 */

/**
 * Points per unit of evidence.
 *
 * The ordering is the reading order of the breakdown: what the lap achieved,
 * then what it cost. `newScreen` outranks `screen` and `payoff` outranks
 * everything because reaching FURTHER is the entire reason to run a second lap —
 * a lap that re-walks the same three screens perfectly should score close to
 * nothing and trip the plateau, which is what makes stopping early honest.
 */
export const POINTS = {
  // Breadth this lap filmed at all. Small: a lap that only repeats the last
  // one still scores here, and it must not be able to look like progress.
  screen: 1,
  // A screen no earlier lap had ever reached. This is the lesson compounding.
  newScreen: 5,
  // A control newly demonstrated to DO something — the store said `ok`.
  press: 3,
  // A Launch/Run/Deploy-style control that worked: the flow tail, the payoff
  // shot the whole video exists for. See workBoost in compute/plan/refusals.mjs.
  payoff: 8,
  // A screen sequence the store had not recorded before.
  flow: 2,
  // Pressed, and the screen did not change. Not a trap (see learned.mjs) — just
  // a beat that films four seconds of nothing.
  inert: -1,
  // A control this lap proved unusable. Real knowledge, and a capability the
  // video no longer has.
  refused: -4,
  // Beats fit had to drop to hit --target. The cut got shorter than the app.
  dropped: -2,
  // A beat that failed on camera. The most expensive thing here: it is the one
  // failure that ships as a broken take rather than as a smaller video.
  captureFailure: -6,
  // Path beam (one filmed graph per lap): named wires, model values, take effects.
  wire: 4,
  modelPick: 3,
  effect: 2,
  echo: -1,
  // A line longer than its beat's word budget: narrate speeds it up or it runs
  // over the cut. Films score their dialogue with this and `echo`.
  tight: -1,
};

/** The evidence fields, so a typo in a caller is a refusal and not a zero. */
export const FIELDS = {
  screens: 'screen',
  newScreens: 'newScreen',
  presses: 'press',
  payoffs: 'payoff',
  flows: 'flow',
  inert: 'inert',
  refused: 'refused',
  dropped: 'dropped',
  captureFailures: 'captureFailure',
  wires: 'wire',
  models: 'modelPick',
  effects: 'effect',
  echoes: 'echo',
  tight: 'tight',
};

/** A count, or a message naming the field — never a coerced zero. */
function countOf(field, value) {
  if (value == null) return 0;
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(
      `agent-score: ${field} must be a whole number of things seen (got "${value}")`);
  }
  return value;
}

/**
 * Score one lap from what it found.
 *
 * @param lap { screens, newScreens, presses, payoffs, flows, inert, refused,
 *              dropped, captureFailures, wires, models, effects, echoes } — plain counts, all optional
 * @returns { score, breakdown: [{ what, count, each, points }] }
 * @throws on an unknown field, or a count that is not a whole number ≥ 0
 */
export function scoreLap(lap = {}) {
  for (const field of Object.keys(lap)) {
    if (!FIELDS[field]) {
      throw new Error(`agent-score: "${field}" is not evidence this knows how to `
        + `score. One of: ${Object.keys(FIELDS).join(', ')}`);
    }
  }
  const breakdown = [];
  let score = 0;
  for (const [field, point] of Object.entries(FIELDS)) {
    const count = countOf(field, lap[field]);
    // Zero of something is not worth a line — the breakdown is read, not parsed.
    if (count === 0) continue;
    const each = POINTS[point];
    breakdown.push({
      what: field, count, each, points: count * each,
    });
    score += count * each;
  }
  return { score, breakdown };
}

/** One line per term, for a log that has to explain itself. */
export function explain(breakdown = []) {
  return breakdown.map(({ what, count, each, points }) => (
    `${what} ×${count} @ ${each} = ${points > 0 ? '+' : ''}${points}`));
}

/** Points a lap must earn from NEW knowledge to count as progress. */
export const PLATEAU_GAIN = 3;
/** Consecutive stalled laps before the loop gives up. */
export const PLATEAU_LAPS = 2;

/**
 * The terms that mean this lap learned something it did not already know.
 *
 * `screens` is deliberately not among them: it counts everything the lap filmed,
 * so it grows as the store grows. Judging a plateau on the whole score compared
 * with the previous lap's — the obvious implementation, and the first one written
 * here — declared a plateau on a run that was finding two brand-new screens
 * EVERY lap, because two new screens a lap is a flat score, and a flat score
 * read as no progress. What has to stall is discovery, not the total.
 */
const NEW_KNOWLEDGE = new Set(['newScreens', 'flows', 'presses', 'payoffs', 'wires', 'models', 'effects']);

/** How much of a lap's score came from finding something new. */
export function progressOf(breakdown = []) {
  return breakdown
    .filter((b) => NEW_KNOWLEDGE.has(b.what))
    .reduce((a, b) => a + b.points, 0);
}

/**
 * Has the agent stopped learning?
 *
 * Takes each lap's `progressOf`, not its score — see NEW_KNOWLEDGE.
 *
 * A streak, not a single stalled lap, and for exactly the reason `REFUSE_AFTER`
 * exists in learned.mjs: one flat lap can be an app that was mid-deploy or an
 * LLM that timed out, and stopping on it would leave the next lap's knowledge
 * unused. Two in a row is the app, not the run — and each further lap is another
 * full walk of someone's live application, which is what makes stopping the
 * courteous default rather than a saving.
 */
export function plateaued(progresses = [], opts = {}) {
  const need = opts.laps ?? PLATEAU_LAPS;
  const gain = opts.gain ?? PLATEAU_GAIN;
  if (progresses.length < need) return false;
  return progresses.slice(-need).every((x) => x < gain);
}
