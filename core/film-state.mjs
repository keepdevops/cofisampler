// @ts-check
/**
 * One film across laps, decided without a browser: what a capture proved, which
 * lap is its best, and whether it is finished, still open, or blocked.
 *
 * Pure: every function returns a new state. films-agent.mjs owns the side
 * effects; this owns the decisions, so each one has a test.
 */

import { progressOf, plateaued } from './agent-score.mjs';

/** A film blocked this many times is retried; once more and it stops. */
export const MAX_BLOCKED = 1;
/** Laps of dialogue that did not improve before writing stops for a film. */
const DIALOGUE_STALE_LAPS = 2;

/**
 * What one capture of one film proved, as scoreLap evidence.
 * @param {{ timeline?: any, effects?: any[], dropped?: number, tight?: number, echoes?: number, seen?: string[] }} o
 */
export function filmEvidence(o = {}) {
  /** @type {string[]} */
  const chapters = [...new Set((o.timeline?.beats || []).map((/** @type {any} */ b) => b.chapter).filter(Boolean))];
  const seen = new Set(o.seen || []);
  return {
    screens: chapters.length,
    newScreens: chapters.filter((c) => !seen.has(c)).length,
    captureFailures: (o.timeline?.failures || []).length,
    dropped: o.dropped || 0,
    effects: (o.effects || []).filter((e) => e && Object.keys(e).length > 0).length,
    echoes: o.echoes || 0,
    tight: o.tight || 0,
  };
}

/** @param {string} name */
export function initFilm(name) {
  return {
    name, status: 'open', laps: [], best: null, blocked: 0,
    dialogueDone: false, dialogueStale: 0, seen: [], why: null,
  };
}

/**
 * Is lap `a` better than lap `b`? Fewer failed beats first — a clean film
 * ships; then score.
 * @param {{ failures: number, score: number }} a @param {{ failures: number, score: number }|null} b
 */
export function betterLap(a, b) {
  if (!b) return true;
  if (a.failures !== b.failures) return a.failures < b.failures;
  return a.score > b.score;
}

/**
 * Fold one captured lap into a film's state.
 * @param {any} state
 * @param {any} lap  { lap, score, breakdown, failures, out, pass, tight?, chapters?,
 *                     dialogueClean?, dialogueImproved? }
 */
export function recordLap(state, lap) {
  const laps = [...state.laps, { ...lap, progress: progressOf(lap.breakdown) }];
  const best = betterLap(lap, state.best) ? lap : state.best;
  const stale = lap.dialogueClean || lap.dialogueImproved ? 0 : state.dialogueStale + 1;
  const dialogueDone = state.dialogueDone || Boolean(lap.dialogueClean) || stale >= DIALOGUE_STALE_LAPS;
  const seen = [...new Set([...state.seen, ...(lap.chapters || [])])];
  const clean = lap.failures === 0;
  const flat = plateaued(laps.map((l) => l.progress));
  const status = clean && flat && dialogueDone ? 'finished' : 'open';
  return { ...state, laps, best, dialogueStale: stale, dialogueDone, seen, status, blocked: 0 };
}

/**
 * A lap where the film could not be captured at all.
 * @param {any} state @param {string} why
 */
export function recordBlocked(state, why) {
  const blocked = state.blocked + 1;
  return { ...state, blocked, why, status: blocked > MAX_BLOCKED ? 'blocked' : 'open' };
}
