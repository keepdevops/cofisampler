// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * capture → read the failures → propose → applyRepair → capture again.
 *
 * Today a 25-of-33 failure is a manual afternoon. This makes it a starting
 * point: the loop re-anchors what it can to selectors a probe actually reported,
 * drops what it cannot with a reason, and stops.
 *
 * `capture` and `propose` are injected. That is not test convenience — it is
 * where the seam belongs. Everything this module decides (is that progress? is
 * this convergence? has the budget gone?) is arithmetic over plain objects, and
 * none of it should need a browser or a model to be true.
 *
 * ── Three things it refuses ───────────────────────────────────────────────
 *
 * **Convergence from an `--only` run.** `--only` skips the beats that
 * established state, so a beat depending on tab position passes alone and fails
 * in the full pass. Reaching "0 failed" that way is the loop lying to itself.
 * Use `--only` by hand to check a repaired beat in seconds; never to declare the
 * run done.
 *
 * **Another lap after a lap that changed nothing.** Every lap costs a whole
 * recording (~2 minutes). If applyRepair accepted no edit, the next capture is
 * identical by construction.
 *
 * **Reporting success it did not reach.** The budget is a real outcome, and it
 * is said with the beats that are still failing, not as a shrug.
 */

import { applyRepair } from './repair.mjs';
import { tightLines } from '../plan/word-budget.mjs';

/** Laps of *recording*, so the default is minutes rather than an afternoon. */
export const DEFAULT_LAPS = 3;

const ids = (list) => (list || []).map((f) => f.id);

/**
 * Repair a profile's beats until a full capture passes, or until the budget or
 * the proposals run out.
 *
 * @param opts {
 *   beats,            the cut to repair
 *   capture,          async (beats) => timeline — one full recording
 *   propose,          async ({ failures, candidates, beats }) => { edits }
 *   pacing, laps, only, log
 * }
 * @returns { beats, timeline, converged, laps, changed, dropped, notes, failures }
 */
export async function repairLoop(opts = {}) {
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const { capture, propose } = opts;
  if (typeof capture !== 'function') throw new Error('repairLoop: no capture given');
  if (typeof propose !== 'function') throw new Error('repairLoop: no propose given');
  if (opts.only) {
    // Refused at the door rather than caveated in a note: there is no cheap way
    // to notice afterwards that a partial pass was what declared success.
    throw new Error(
      'repair: --only cannot be combined with --repair. A partial pass skips the '
      + 'beats that established state, so it can reach "0 failed" on a cut that '
      + 'still fails in full. Check one repaired beat with --only by hand, then '
      + 'run the repair over the whole profile.');
  }

  const budget = Math.max(1, Number(opts.laps ?? DEFAULT_LAPS));
  const pacing = opts.pacing || {};
  let beats = opts.beats || [];
  const notes = [];
  const dropped = [];
  let changed = 0;
  let timeline = null;
  let lap = 0;
  // The FIRST lap's failures, against the beats as they were written. That is
  // the only lap whose failures are evidence about how the profile was
  // anchored: every later lap runs a cut this loop has already edited, and on a
  // converged run the last lap's failures are — by definition — empty.
  let initialFailures = [];
  let initialBeats = beats;

  while (lap < budget) {
    lap += 1;
    log(`▸ repair lap ${lap} of ${budget}`);
    timeline = await capture(beats);
    const failures = timeline?.failures || [];
    if (lap === 1) { initialFailures = failures; initialBeats = beats; }

    if (failures.length === 0) {
      log(`✓ 0 failed after ${lap} lap(s)`);
      return done(true);
    }
    log(`  ${failures.length} failed: ${ids(failures).join(', ')}`);

    if (lap === budget) {
      notes.push(`gave up after ${budget} laps — still failing: ${ids(failures).join(', ')}`);
      break;
    }

    // What the page offered at the instant each beat broke. It cannot be
    // recovered later: a probe run now sees a different screen.
    const candidates = Object.fromEntries(
      failures.map((f) => [f.id, [].concat(f.candidates || [])]));

    let repair;
    try {
      // `overwrote` rides along with the failures it explains: which beats threw
      // away content that was already on screen. Only this lap's capture can
      // know it, so it cannot be recovered from the beats afterwards.
      repair = await propose({ failures, candidates, beats, overwrote: timeline?.overwrote || [] });
    } catch (err) {
      // A proposal that blows up is a broken lap, not a quiet one. Swallowing it
      // would spend the rest of the budget re-recording the same failure.
      log(`  ⚠ the repair proposal failed: ${err.message}`);
      notes.push(`stopped at lap ${lap} — the repair proposal failed: ${err.message}`);
      break;
    }

    let out;
    try {
      out = applyRepair(beats, repair, candidates);
    } catch (err) {
      log(`  ⚠ the repair was not usable: ${err.message}`);
      notes.push(`stopped at lap ${lap} — the repair was not usable: ${err.message}`);
      break;
    }

    for (const n of out.notes) {
      log(`  · ${n}`);
      notes.push(n);
    }

    if (out.changed === 0) {
      // Not a failure of nerve: the next capture would be byte-for-byte the same
      // decision, and it costs a recording to find that out.
      notes.push(`stopped at lap ${lap} — nothing in the proposal was applied, so `
        + 'another recording would fail identically');
      break;
    }

    beats = out.beats;
    dropped.push(...out.dropped);
    changed += out.changed;
  }

  return done(false);

  function done(converged) {
    // A drop leaves the surrounding narration describing a step the video no
    // longer contains. Same warning `fit` gives for the same reason.
    if (dropped.length > 0) {
      const tight = tightLines(beats, pacing);
      notes.push(`${dropped.length} beat(s) were cut — the dialogue still describes them. `
        + 'Rewrite it:  cofisample script --profile . --writer auto'
        + (tight.length > 0 ? `  (${tight.length} line(s) also no longer fit)` : ''));
      log(`  ⚠ ${notes[notes.length - 1]}`);
    }
    if (!converged) {
      log(`✗ not repaired: ${ids(timeline?.failures).join(', ') || 'unknown'}`);
    }
    return {
      beats, timeline, converged, laps: lap, changed, dropped, notes,
      // What is still broken, first-class. A caller deciding whether to go on to
      // degap/render should not have to reach through the timeline for it.
      failures: timeline?.failures || [],
      // And what broke on the FIRST lap, with the cut it broke on. A caller
      // learning from this run wants these, not `failures`: on a converged run
      // `failures` is empty, and on any lap after the first the cut has already
      // been edited by this loop, so a failure there is not evidence about how
      // the profile was originally anchored.
      initialFailures, initialBeats,
    };
  }
}
