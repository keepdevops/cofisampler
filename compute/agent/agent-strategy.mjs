// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * How the agent changes its own approach between laps.
 *
 * `agent-score.mjs` says what a lap was worth; this says what to DO about it.
 * Without it the loop is self-evaluating but not self-learning: every lap ran
 * with byte-identical flags, so a second lap that found nothing new could only
 * find nothing new again, and the loop's one reaction was to give up. Three laps
 * of the same tactics is one tour billed three times.
 *
 * ── One change per lap ────────────────────────────────────────────────────
 *
 * `adapt` returns at most ONE change. Two at once and the next lap's score
 * cannot say which of them worked, which makes the whole ladder unfalsifiable —
 * the same reason `duration.mjs` asks for a recording before a constant moves.
 * A lap is expensive enough that spending one to learn one fact is the right
 * trade.
 *
 * ── It only ever touches what nobody decided ──────────────────────────────
 *
 * A flag the operator typed is an instruction, not a default. `--no-press` means
 * they do not want anything pressed on their production app; an agent that
 * "learned" its way past that would be doing the one thing the flag existed to
 * forbid. So `locked` names every flag that arrived from the command line and
 * this refuses to move any of them, exactly as `server-run.mjs` refuses a value
 * rather than clamping it.
 *
 * Each flag is adapted at most once per run, which is also what stops the ladder
 * oscillating: `max-screens` cannot be raised for a stalled lap and then lowered
 * for a crowded one, tugging back and forth while the operator watches.
 *
 * ── What is deliberately NOT on the ladder ────────────────────────────────
 *
 * Nothing consequential. `--force` is not here, so a lap can never decide to
 * overwrite a profile someone hand-fitted. No rung removes a `--refuse` or
 * touches `compute/plan/refusals.mjs`, so the set of things cofisample will not press is
 * the same on lap 5 as on lap 1. Widening what cofisample NOTICES is the whole
 * business of this file; what it is willing to DO is not negotiable by a score.
 *
 * **`--llm-explore` and `--llm-path` are deliberately absent**, though a model
 * is often the most effective answer to a stalled walk. Turning either on
 * sends the screens of the operator's application to a model, and
 * compute/llm/index.mjs is explicit that this must never happen by accident —
 * `compatible.mjs` is tried before the cloud engines precisely because an
 * exported `ANTHROPIC_API_KEY` often is not a decision. It also spends the
 * operator's money. A score is not consent, so the ladder cannot reach for
 * them; every rung here is free and local, and asking a model stays something
 * a person types.
 */

import { DEFAULT_MAX_SCREENS } from '../explore/explore.mjs';

/** How much to move the screen budget when it is the thing in the way. */
export const SCREENS_STEP = 6;
/**
 * The most screens a lap may be talked into visiting.
 *
 * A ceiling because every screen is a real page load against someone's running
 * application, and an agent that raised this without limit would turn a stalled
 * tour into a crawl of the whole site.
 */
export const SCREENS_CEILING = 24;
/** Beats dropped at fit before the plan counts as too big for its target. */
export const DROPPED_CROWDED = 3;
/** Seconds to add when the app looks slower than the walk assumed. */
export const SETTLE_STEP = 1;
/** The longest settle a lap may talk itself into. */
export const SETTLE_CEILING = 5;

/** Did this lap learn anything it did not already know? */
const stalled = (ev = {}) => (
  Number(ev.newScreens || 0) === 0
  && Number(ev.flows || 0) === 0
  && Number(ev.payoffs || 0) === 0
  && Number(ev.wires || 0) === 0
  && Number(ev.models || 0) === 0
);

/**
 * The tactics, cheapest first.
 *
 * Order is cost, not effectiveness. `deep` costs nothing; settling longer costs
 * wall-clock on every screen; raising the screen budget costs page loads against
 * someone's running application. Trying them in that order means the rung that
 * spends the operator's time or their app's traffic is only reached once the free
 * one has been shown not to help.
 */
const RUNGS = [
  {
    flag: 'deep',
    when: stalled,
    next: (flags) => (flags.deep ? null : true),
    why: 'nothing new from the front door — following the app forward instead',
  },
  {
    // Slow apps read as empty ones: the probe fires before the screen has
    // rendered, so a lap finds three controls where there are thirty. Suspected
    // only once discovery has stalled, because that is the symptom.
    flag: 'settle',
    when: stalled,
    next: (flags) => {
      const now = Number(flags.settle ?? 1.5);
      return now >= SETTLE_CEILING ? null : Math.min(now + SETTLE_STEP, SETTLE_CEILING);
    },
    why: 'the app may be answering slower than the walk waits — settling longer',
  },
  {
    flag: 'max-screens',
    when: stalled,
    next: (flags) => {
      const now = Number(flags['max-screens'] ?? DEFAULT_MAX_SCREENS);
      return now >= SCREENS_CEILING ? null : Math.min(now + SCREENS_STEP, SCREENS_CEILING);
    },
    why: 'the screen budget ran out before the application did — visiting more',
  },
  {
    // Not a stall: this lap did too MUCH. fit dropped beats to reach --target,
    // so the video is a cut of a plan that never fitted, and the cheapest fix is
    // to plan less rather than to film faster.
    flag: 'max-screens',
    when: (ev) => Number(ev.dropped || 0) >= DROPPED_CROWDED,
    next: (flags) => {
      const now = Number(flags['max-screens'] ?? DEFAULT_MAX_SCREENS);
      return now <= 2 ? null : Math.max(2, now - SCREENS_STEP);
    },
    why: 'more screens were planned than the target can hold — planning fewer',
  },
];

/**
 * What to change before the next lap, or null when there is nothing left to try.
 *
 * @param flags     the flags this lap ran with
 * @param evidence  the lap's counts, as `lapEvidence` returns them
 * @param o { locked, adapted } — flags the operator set, and flags already moved
 * @returns { flag, from, to, why, flags } or null
 */
export function adapt(flags = {}, evidence = {}, o = {}) {
  const locked = new Set(o.locked || []);
  const adapted = new Set(o.adapted || []);

  for (const rung of RUNGS) {
    if (locked.has(rung.flag) || adapted.has(rung.flag)) continue;
    if (!rung.when(evidence)) continue;
    const to = rung.next(flags);
    if (to == null) continue;               // this rung has nothing left to give
    return {
      flag: rung.flag,
      from: flags[rung.flag] ?? null,
      to,
      why: rung.why,
      flags: { ...flags, [rung.flag]: to },
    };
  }
  return null;
}

/** The change, as a line an operator can read and disagree with. */
export function describe(step) {
  if (!step) return null;
  const value = step.to === true ? '' : ` ${step.to}`;
  const was = step.from == null ? '' : ` (was ${step.from})`;
  return `--${step.flag}${value}${was} — ${step.why}`;
}
