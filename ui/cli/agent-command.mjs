// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * `cofisample agent` — tour an application repeatedly, each lap starting from what
 * the last one learned.
 *
 *   cofisample agent --url http://localhost:3000 --target 2:00 --laps 3
 *
 * One lap is one whole `tour`: recall what earlier runs found out, walk the app,
 * write down what this walk found out, optionally build the video, then score
 * what the lap was worth. The point of a second lap is that it is not a repeat —
 * the store it starts from now names the screens, the flows, the controls that
 * did nothing and the controls that trapped the walk, so `explore` follows a
 * route that worked and `plan` stops choosing presses that were inert.
 *
 * ── The learning cycle is not duplicated here ─────────────────────────────
 *
 * `walkApp` in tour-command.mjs already does recall → walk → remember, and
 * learned-cycle.mjs's header is explicit that this cycle lives in ONE place
 * above the drivers. So the agent does not remember a second time: a second fold
 * would count every flow twice and inflate `seen`, which is the number
 * `flowRankBoost` ranks by — the agent would teach itself that its own route was
 * twice as well travelled as it is.
 *
 * What the agent adds is OBSERVATION. It recalls before and after each lap and
 * diffs the two stores, which is what makes "lap 3 reached two screens lap 2
 * never saw" a reported fact rather than a hope. Learning still adds data, never
 * a mechanism: nothing here matches a label against anything, and every refusal
 * still comes from compute/plan/refusals.mjs by way of the store.
 *
 * ── A stalled lap changes the approach before it gives up ─────────────────
 *
 * The evidence would otherwise be used for exactly one decision — whether to
 * stop — and every lap ran with identical flags, so a lap that found nothing new
 * could only find nothing new again. `agent-strategy.mjs` turns a stall into the
 * next thing to TRY: follow the app forward, wait longer, widen the budget.
 *
 * That earns the app ONE second chance, not an open-ended search. `MAX_DEFERRALS`
 * is 1 because the alternative is worse than stopping early: a two-screen
 * application would otherwise spend every remaining lap re-walking itself under
 * slightly different flags, and each of those laps is real traffic against
 * someone's running app. A different approach that also finds nothing is the
 * application talking, not the flags — the same reasoning that makes
 * `PLATEAU_LAPS` 2 rather than 1.
 *
 * ── Building is opt-in ───────────────────────────────────────────────────
 *
 * `capture` needs a Chromium and `render` needs ffmpeg, and a lap is useful
 * without either: the screens, the flows and the lessons are all written by the
 * walk. So `--build` is a flag, the loop runs without it, and a machine with no
 * toolchain still gets every lap's report.
 */

import { recall, reinforce } from '../../data/learned-cycle.mjs';
import { loadLearned, saveLearned } from '../../data/learned-store.mjs';
import { refusalsFrom } from '../../data/learned.mjs';
import { workBoost } from '../../compute/plan/refusals.mjs';
import { tourCommand } from './tour-command.mjs';
import {
  scoreLap, explain, plateaued, progressOf, PLATEAU_GAIN, PLATEAU_LAPS,
} from '../../compute/agent/agent-score.mjs';
import { adapt, describe } from '../../compute/agent/agent-strategy.mjs';
import { graphKey } from '../../compute/explore/path-graph.mjs';
import {
  attemptId, pickCandidate, mergeAttempt, lockAttempt, rememberBeam,
  hasUnseen, pathCounts, isPathLoser, probeFromScreens,
} from '../../compute/explore/path-attempt.mjs';
import { rankPathBeam } from '../../compute/explore/path-propose.mjs';
import { llmConfigFrom, llmEngineFrom } from '../../compute/llm/config.mjs';

/** Laps to run when none was asked for. */
export const DEFAULT_LAPS = 3;
/**
 * The most laps one command may spend.
 *
 * Low on purpose, the same way `capture --laps` is: each one opens and walks the
 * whole of someone's live application, so twenty is not a slower setting, it is
 * an hour of traffic against their app.
 */
export const MAX_LAPS = 5;

/**
 * How many times a change of approach may postpone stopping.
 *
 * One. See the header: an app that finds nothing under a genuinely different
 * tactic is a small app, and every further lap is another walk of it.
 */
export const MAX_DEFERRALS = 1;

/**
 * How many laps to run — refused rather than clamped.
 *
 * A `--laps 40` that quietly became 5 would look like it had been honoured and
 * report a plateau the operator never asked to stop at.
 */
export function lapsFrom(value) {
  if (value == null || value === '') return DEFAULT_LAPS;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > MAX_LAPS) {
    throw new Error(
      `agent: --laps wants a whole number of laps, 1–${MAX_LAPS} (got "${value}"). `
      + 'Each lap walks the whole application.');
  }
  return n;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function refuseList(flags = {}) {
  const raw = flags.refuse;
  if (Array.isArray(raw)) return raw.filter(Boolean);
  return String(raw || '').split(',').map((s) => s.trim()).filter(Boolean);
}

function persistAttempts(name, learnedOpts, fn) {
  const store = loadLearned(name, learnedOpts);
  store.attempts = fn(store.attempts || {});
  saveLearned(store, learnedOpts);
  return store.attempts;
}

/**
 * What a store knows, reduced to the things a lap can move.
 *
 * Labels and names only — the point is to diff two of these, and comparing whole
 * records would report "changed" every time a `lastSeen` date was rewritten.
 */
export function stateOf(store) {
  const controls = Object.entries(store?.controls || {});
  const withOutcome = (outcome) => controls
    .filter(([, rec]) => rec?.streak?.outcome === outcome).map(([label]) => label);
  return {
    screens: Object.keys(store?.screens || {}),
    flows: Object.keys(store?.flows || {}),
    refusals: refusalsFrom(store),
    working: withOutcome('ok'),
    inert: withOutcome('inert'),
  };
}

/** In `after` and not in `before`. */
const gained = (before = [], after = []) => {
  const had = new Set(before);
  return after.filter((x) => !had.has(x));
};

/**
 * What one lap changed, as evidence to score and as a sentence to print.
 *
 * Pure: two states in, plain counts out. The press counts come from the STORE
 * rather than from the beat list, and deliberately — a beat is a plan, and what
 * the agent is scoring is whether pressing the thing actually did something,
 * which only the walk can say. It also means a lap that re-walks ground it
 * already covered scores nothing here, which is precisely the signal the plateau
 * rule needs.
 *
 * @param before  stateOf() before the lap
 * @param after   stateOf() after it
 * @param o { screens, dropped, captureFailures } — what the tour itself reported
 */
export function lapEvidence(before, after, o = {}) {
  const newScreens = gained(before.screens, after.screens);
  const newFlows = gained(before.flows, after.flows);
  const newRefusals = gained(before.refusals, after.refusals);
  const newWorking = gained(before.working, after.working);
  const newInert = gained(before.inert, after.inert);
  // The flow tail: a control that did work AND is the kind of work a hero video
  // exists to show. workBoost is imported rather than restated so plan.mjs,
  // scaffold.mjs and the agent cannot disagree about what a payoff is.
  const payoffs = newWorking.filter((label) => workBoost(label) > 0);

  return {
    changed: {
      screens: newScreens, flows: newFlows, refused: newRefusals,
      working: newWorking, inert: newInert, payoffs,
    },
    evidence: {
      screens: Number(o.screens || 0),
      newScreens: newScreens.length,
      flows: newFlows.length,
      // Counted once: a payoff is already scored as a payoff, and scoring it as
      // an ordinary press as well would pay twice for one control.
      presses: newWorking.length - payoffs.length,
      payoffs: payoffs.length,
      inert: newInert.length,
      refused: newRefusals.length,
      dropped: Number(o.dropped || 0),
      captureFailures: Number(o.captureFailures || 0),
    },
  };
}

/** What a lap found, in the words an operator can act on. */
function reportLap(lap, log) {
  log(`  score ${lap.score}`);
  for (const line of explain(lap.breakdown)) log(`    · ${line}`);
  const c = lap.changed;
  if (c.screens.length > 0) log(`  + screens no earlier lap saw: ${c.screens.join(', ')}`);
  if (c.flows.length > 0) log(`  + flows recorded: ${c.flows.join(', ')}`);
  if (c.payoffs.length > 0) log(`  + reached the payoff: ${c.payoffs.join(', ')}`);
  if (c.refused.length > 0) log(`  − now refused: ${c.refused.join(', ')}`);
  if (c.inert.length > 0) log(`  − pressed and nothing changed: ${c.inert.join(', ')}`);
  if (lap.failures.length > 0) log(`  − failed on camera: ${lap.failures.join(', ')}`);
  const pathed = (lap.evidence?.wires || 0) + (lap.evidence?.models || 0);
  if (pathed > 0 && lap.graphKey && lap.graphKey !== '∅') {
    log(`  + path ${lap.graphKey}`);
  }
  if (c.screens.length === 0 && c.flows.length === 0 && c.working.length === 0 && pathed === 0) {
    log('  · nothing new — this lap covered ground the store already had');
  }
}

/**
 * Run the loop.
 *
 * @param opts { flags, log, learnedOpts, tour, scaffold, build }
 *        `tour`, `scaffold` and `build` are injected for the same reason
 *        tourCommand injects its scaffold: cli.mjs owns writing files and
 *        starting processes, and this stays testable with neither.
 *        `scaffold(toured)` returns the profile directory it wrote.
 *        `build(dir)` returns { ok, failures } — beat ids that failed.
 * @returns { name, laps, stopped, toured, dir }
 */
export async function agentCommand(opts = {}) {
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const flags = opts.flags || {};
  const tour = opts.tour || tourCommand;
  const learnedOpts = opts.learnedOpts;
  const want = lapsFrom(flags.laps);
  const name = flags.name || new URL(flags.url).hostname.replace(/[^a-z0-9]+/gi, '-');

  const laps = [];
  let stopped = 'laps';
  let toured = null;
  let dir = null;

  // What this lap runs with, which is no longer what the last lap ran with.
  let lapFlags = { ...flags, name };
  // Every flag that came from the command line, so the ladder cannot move one.
  // Read once, before any adaptation, or a flag this loop set on lap 2 would
  // look like the operator's own instruction on lap 3.
  const locked = Object.keys(flags);
  const adapted = new Set();
  let deferrals = 0;

  for (let n = 1; n <= want; n += 1) {
    log('');
    log(`▸ lap ${n} of ${want}`);
    const before = stateOf(recall(name, learnedOpts, () => {}).store);
    if (n > 1) {
      log(`  starting from ${before.screens.length} known screen(s), `
        + `${before.flows.length} flow(s), ${before.refusals.length} refusal(s)`);
    }

    if (flags['prefer-attempt']) {
      persistAttempts(name, learnedOpts, (a) => lockAttempt(a, flags['prefer-attempt']));
    }
    const picked = pickCandidate(loadLearned(name, learnedOpts).attempts);
    lapFlags = { ...lapFlags, graph: picked.graph };
    log(`  path ${graphKey(picked.graph)}`);

    toured = await tour({ flags: lapFlags, log, learnedOpts });
    const after = stateOf(recall(name, learnedOpts, () => {}).store);

    // Written every lap, because --build has to have something to build and
    // because the profile on disk should be the best cut so far, not the first.
    // This lap's own directory, kept separate from the run's: a lap that could
    // not write must not have an EARLIER lap's profile built for it. That is the
    // stale-cut mismatch the whole pipeline guards against, and it would ship as
    // a video of the previous lap reported as this one.
    let wrote = null;
    if (opts.scaffold) {
      try {
        wrote = opts.scaffold(toured);
        dir = wrote;
      } catch (err) {
        // A profile that already exists is refused by scaffoldProfile, naming
        // --force. That must not end the loop: the lessons this lap wrote are
        // already in the store and every later lap still benefits from them.
        log(`  ⚠ nothing written: ${err.message}`);
      }
    }

    let failures = [];
    let takeEffects = [];
    if (wrote && opts.build) {
      const built = await opts.build(wrote);
      failures = built?.failures || [];
      takeEffects = built?.effects || [];
      log(built?.ok && failures.length === 0
        ? '  ✓ built' : `  ✗ build did not come out clean (${failures.length} failure(s))`);
    }

    const { changed, evidence: baseEv } = lapEvidence(before, after, {
      screens: (toured.screens || []).length,
      dropped: toured.dropped || 0,
      captureFailures: failures.length,
    });
    const path = pathCounts({
      build: Boolean(flags.build && wrote && opts.build),
      beats: toured.beats || [],
      effects: takeEffects,
      echoes: toured.echoes || 0,
    });
    const evidence = { ...baseEv, ...path };
    const { score, breakdown } = scoreLap(evidence);
    const progress = progressOf(breakdown);
    const lost = isPathLoser(progress, path, picked.graph);
    const beam = await rankPathBeam({
      enabled: Boolean(flags['llm-path']),
      probe: probeFromScreens(toured.screens),
      attempts: loadLearned(name, learnedOpts).attempts,
      refuse: refuseList(flags),
      llm: llmEngineFrom(flags),
      config: llmConfigFrom(flags),
      engines: opts.engines || [],
      log,
    });
    persistAttempts(name, learnedOpts, (a) => rememberBeam(
      mergeAttempt(a, {
        graph: picked.graph,
        score,
        path,
        breakdown,
        beatIds: (toured.beats || []).map((b) => b.id),
        lastSeen: today(),
        lost,
      }),
      beam,
    ));
    if (flags.prefer) {
      if (failures.length > 0) {
        throw new Error(
          `agent: --prefer refuses a lap that failed on camera (${failures.join(', ')}). `
          + 'Re-run without --prefer, or film a clean take.');
      }
      persistAttempts(name, learnedOpts, (a) => lockAttempt(a, attemptId(picked.graph)));
      if (!flags.build) {
        log('  · lock is unfilmed — pass --build to put the path on camera');
      }
    }
    const lap = {
      lap: n,
      score,
      breakdown,
      progress,
      evidence,
      changed,
      failures,
      dir: wrote,
      seconds: toured.seconds,
      graphKey: graphKey(picked.graph),
    };
    laps.push(lap);
    reportLap(lap, log);

    // The route that got here was worth walking, so say so in the store. This is
    // what makes the next lap prefer it over one that wandered and filmed
    // nothing — `confidence` in knowledge/flows.mjs weighs a payoff above a bare
    // visit. Annotation only: `remember` inside the tour already recorded that
    // the route was walked, and folding it twice would inflate `seen`.
    if (evidence.payoffs > 0) {
      reinforce(name, {
        screens: (toured.screens || []).map((s) => s.name),
        opts: learnedOpts,
        log,
      });
    }

    // A lap that learned nothing is the signal to try something else, and it is
    // read on EVERY such lap rather than only on a plateau: waiting for the
    // streak would spend a second identical lap to learn what this one said.
    if (lap.progress < PLATEAU_GAIN && deferrals < MAX_DEFERRALS) {
      const step = adapt(lapFlags, evidence, { locked, adapted });
      if (step) {
        adapted.add(step.flag);
        lapFlags = { ...step.flags, name };
        lap.adapted = step;
        log(`  ▸ changing approach: ${describe(step)}`);
      }
    }

    // Stopping is only honest once a stalled run has been given a genuinely
    // different approach and still found nothing — otherwise the loop reports the
    // app as exhausted when what ran out was its own imagination.
    if (plateaued(laps.map((l) => l.progress)) && !lap.adapted) {
      if (hasUnseen(loadLearned(name, learnedOpts).attempts)) {
        log('  ▸ still have unscored graphs — filming the next candidate');
      } else {
        stopped = 'plateau';
        log(`▸ stopping: ${PLATEAU_LAPS} laps in a row found less than ${PLATEAU_GAIN} `
          + `points' worth of anything new${deferrals > 0 ? ', including one under a '
            + 'different approach' : ''} — the store has what this app is going to give`);
        break;
      }
    }
    if (lap.adapted) deferrals += 1;
  }

  log('');
  log(`▸ ${laps.length} lap(s): ${laps.map((l) => l.score).join(' → ')}`
    + `  (stopped on ${stopped === 'plateau' ? 'a plateau' : '--laps'})`);

  // Said once, at the end, when NO lap managed to write.
  //
  // The per-lap warning is easy to lose in a hundred lines of walk output, and
  // everything after it reads like success: three laps, rising scores, a flow
  // recorded. But the profile on disk is untouched, so a `build` that follows
  // films the OLD beats.json and reports it as this run's video — the same class
  // of stale-cut mismatch render.sh refuses a leftover audio track for.
  //
  // Scores are still worth printing above: the lessons DID land in the store, and
  // the next tour is better for them whether or not a profile was written.
  if (opts.scaffold && laps.length > 0 && laps.every((l) => !l.dir)) {
    log(`▸ nothing was written: "${name}" already has a profile, so what these `
      + 'laps learned is in the store but not in a video.');
    log('  Pass --force to overwrite it, or --dir to write a second profile beside it.');
  }
  return { name, laps, stopped, toured, dir };
}
