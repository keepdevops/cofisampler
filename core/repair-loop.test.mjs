// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The loop that turns a 25-of-33 failure from a manual afternoon into a
 * starting point.
 *
 * Everything valuable here is about what it will NOT do. An agent scored on
 * "0 failed" deletes its way to an empty video and reports success; a loop that
 * cannot tell a lap that moved from a lap that did not burns a whole recording
 * per guess. So: convergence is only ever claimed from a full pass, a lap that
 * changed nothing ends the run, and the budget being spent is said out loud.
 *
 * capture and propose are injected — the rules hold without a browser, an app
 * or a key, which is the only reason they can be tested at all.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repairLoop } from './repair-loop.mjs';

const beats = () => [
  { id: '01-open', action: 'hold', hold: 3, caption: 'Distillation Launcher', weight: 90 },
  { id: '10-tab', action: 'tabTo', hold: 3, caption: 'Data Prep', selector: 'button:nth-child(2)', weight: 60 },
  { id: '10-check', action: 'check', hold: 2, caption: 'Deep filter output', selector: 'input[name="cb-3"]', needs: '10-tab', weight: 50 },
  { id: '20-run', action: 'click', hold: 3, caption: 'Run the pipeline', selector: '#run', weight: 80 },
  { id: '99-outro', action: 'hold', hold: 3, caption: 'Thanks', weight: 90 },
];

/** A capture that fails the named beats, offering `candidates` for each. */
const captureFailing = (plan) => {
  const laps = [];
  const capture = async (cut) => {
    const spec = plan[Math.min(laps.length, plan.length - 1)];
    laps.push(cut.map((b) => b.id));
    return {
      beats: cut.map((b) => ({ id: b.id })),
      failures: cut.filter((b) => spec[b.id])
        .map((b) => ({ id: b.id, error: 'timeout', candidates: spec[b.id] })),
    };
  };
  capture.laps = laps;
  return capture;
};

const quiet = () => {};

/* ── Refusals ─────────────────────────────────────────────────────────────── */

test('convergence is never declared from an --only run', async () => {
  // --only skips the beats that established state, so a beat depending on tab
  // position passes alone and fails in the full pass. Reaching "0 failed" that
  // way is the loop lying to itself, and there is no cheap way to detect it
  // afterwards — so it is refused at the door rather than caveated in a note.
  await assert.rejects(
    () => repairLoop({
      beats: beats(), only: ['10-check'], log: quiet,
      capture: captureFailing([{}]), propose: async () => ({ edits: [] }),
    }),
    /only/i);
});

test('the budget being spent is reported, and is not success', async () => {
  // A different candidate offered each lap, so every lap is real progress by
  // the loop's own measure and only the budget can stop it.
  const capture = captureFailing([
    { '10-check': ['#deep-a'] }, { '10-check': ['#deep-b'] }, { '10-check': ['#deep-c'] },
  ]);
  const out = await repairLoop({
    beats: beats(), laps: 3, log: quiet, capture,
    propose: async ({ failures }) => ({
      edits: failures.map((f) => ({ id: f.id, selector: f.candidates[0] })),
    }),
  });
  assert.equal(out.converged, false);
  assert.equal(capture.laps.length, 3, 'the budget is laps of capture, not laps of proposal');
  assert.match(out.notes.join('\n'), /3 laps?/);
  assert.deepEqual(out.failures.map((f) => f.id), ['10-check']);
});

test('a lap that changed nothing ends the run instead of spending the budget', async () => {
  // Every lap costs a whole recording. If a proposal moved nothing, the next
  // capture is by construction identical, so re-running it is pure waste.
  const capture = captureFailing([{ '10-check': ['#deep'] }]);
  const out = await repairLoop({
    beats: beats(), laps: 5, log: quiet, capture,
    propose: async () => ({ edits: [] }),
  });
  assert.equal(capture.laps.length, 1);
  assert.equal(out.converged, false);
  assert.match(out.notes.join('\n'), /nothing|no change/i);
});

test('an invented selector never reaches the beats, and the lap is not counted as progress', async () => {
  // The guardrail is applyRepair's; this pins that the loop actually goes
  // through it rather than merging edits itself.
  const capture = captureFailing([{ '10-check': ['#deep'] }]);
  const out = await repairLoop({
    beats: beats(), laps: 5, log: quiet, capture,
    propose: async () => ({ edits: [{ id: '10-check', selector: '#looks-right-matches-nothing' }] }),
  });
  assert.equal(out.beats.find((b) => b.id === '10-check').selector, 'input[name="cb-3"]');
  assert.equal(capture.laps.length, 1, 'a refused edit is not a reason to re-record');
  assert.match(out.notes.join('\n'), /never saw|not among|did not see/i);
});

test('a proposal that throws stops the loop loudly rather than passing as a quiet lap', async () => {
  const capture = captureFailing([{ '10-check': ['#deep'] }]);
  const seen = [];
  const out = await repairLoop({
    beats: beats(), laps: 5, log: (m) => seen.push(m), capture,
    propose: async () => { throw new Error('model returned prose'); },
  });
  assert.equal(out.converged, false);
  assert.match(seen.join('\n') + out.notes.join('\n'), /model returned prose/);
  assert.equal(capture.laps.length, 1);
});

test('a repair is never asked for when nothing failed', async () => {
  let asked = 0;
  const out = await repairLoop({
    beats: beats(), log: quiet, capture: captureFailing([{}]),
    propose: async () => { asked += 1; return { edits: [] }; },
  });
  assert.equal(asked, 0, 'a clean capture must not cost a model call');
  assert.equal(out.converged, true);
  assert.equal(out.changed, 0);
});

/* ── What it gave up ──────────────────────────────────────────────────────── */

test('a drop is reported by what the video lost, and names the command that rewrites the words', async () => {
  const capture = captureFailing([{ '10-check': [] }, {}]);
  const out = await repairLoop({
    beats: beats(), laps: 3, log: quiet, capture,
    propose: async () => ({
      edits: [{ id: '10-check', drop: true, reason: 'the control is gone when SFT is chosen' }],
    }),
  });
  assert.equal(out.converged, true);
  assert.deepEqual(out.dropped, ['10-check']);
  const notes = out.notes.join('\n');
  assert.match(notes, /Deep filter output/, 'the scene, not the id');
  assert.match(notes, /SFT is chosen/, 'the reason survives to the report');
  assert.match(notes, /cofisample script/, 'dropping beats leaves the dialogue describing a cut that no longer exists');
});

test('a discovered conflict is written into the beats so the next run knows it', async () => {
  // The whole value over guessing by hand: a fact learned at two minutes a lap
  // becomes something the profile keeps.
  const capture = captureFailing([{ '10-check': ['#deep'] }, {}]);
  const out = await repairLoop({
    beats: beats(), laps: 3, log: quiet, capture,
    propose: async () => ({ edits: [{ id: '10-check', excludes: ['20-run'] }] }),
  });
  assert.equal(out.converged, true);
  assert.deepEqual(out.beats.find((b) => b.id === '10-check').excludes, ['20-run']);
});

/* ── The loop ─────────────────────────────────────────────────────────────── */

test('it re-captures the WHOLE cut after a repair, not just the beat that was fixed', async () => {
  const capture = captureFailing([{ '10-check': ['#deep'] }, {}]);
  await repairLoop({
    beats: beats(), laps: 3, log: quiet, capture,
    propose: async ({ failures }) => ({
      edits: failures.map((f) => ({ id: f.id, selector: f.candidates[0] })),
    }),
  });
  assert.equal(capture.laps.length, 2);
  assert.equal(capture.laps[1].length, 5, 'the second lap films every beat again');
});

test('it converges and hands back the repaired beats for writing', async () => {
  const capture = captureFailing([{ '10-check': ['#deep'], '10-tab': ['#tab'] }, {}]);
  const out = await repairLoop({
    beats: beats(), laps: 3, log: quiet, capture,
    propose: async ({ failures }) => ({
      edits: failures.map((f) => ({ id: f.id, selector: f.candidates[0] })),
    }),
  });
  assert.equal(out.converged, true);
  assert.equal(out.laps, 2);
  assert.equal(out.changed, 2);
  assert.equal(out.beats.find((b) => b.id === '10-check').selector, '#deep');
  assert.equal(out.beats.find((b) => b.id === '10-tab').selector, '#tab');
  assert.equal(out.timeline.failures.length, 0, 'the timeline handed back is the one that succeeded');
});

test('what the probe offered for a failing beat is what the proposal is shown', async () => {
  // A proposal that cannot see the candidates can only invent, and every
  // invention costs a lap. This is the input side of the same rule.
  let saw = null;
  await repairLoop({
    beats: beats(), laps: 2, log: quiet,
    capture: captureFailing([{ '10-check': ['#deep', '#deep-2'] }, {}]),
    propose: async (arg) => {
      saw = arg;
      return { edits: [{ id: '10-check', selector: '#deep' }] };
    },
  });
  assert.deepEqual(saw.candidates, { '10-check': ['#deep', '#deep-2'] });
  assert.deepEqual(saw.failures.map((f) => f.id), ['10-check']);
  assert.ok(Array.isArray(saw.beats), 'and the cut it is repairing');
});


/* ── what a caller can learn from the run ───────────────────────────────── */

test("the first lap's failures survive a converged repair", async () => {
  // A converged run ends with `failures` empty, so a caller recording what
  // broke has to be handed the FIRST lap or it learns nothing. This is how a
  // successful repair silently taught cofisample nothing about a real application.
  const beats = [{ id: 'a', action: 'click', label: 'Run', selector: '#stale' }];
  let lap = 0;
  const out = await repairLoop({
    beats,
    log: () => {},
    capture: async () => {
      lap += 1;
      return lap === 1
        ? { failures: [{ id: 'a', error: 'gone', candidates: ['#run'], offers: [{ kind: 'buttons', text: 'Run', selector: '#run' }] }] }
        : { failures: [] };
    },
    propose: async () => ({ edits: [{ id: 'a', selector: '#run' }] }),
  });

  assert.equal(out.converged, true);
  assert.deepEqual(out.failures, [], 'the run ended clean');
  assert.equal(out.initialFailures.length, 1);
  assert.equal(out.initialFailures[0].id, 'a');
  // And the cut those failures happened on, which is NOT the repaired one.
  assert.equal(out.initialBeats[0].selector, '#stale');
  assert.equal(out.beats[0].selector, '#run');
});

test('a run that never failed reports no initial failures', async () => {
  const out = await repairLoop({
    beats: [{ id: 'a', action: 'click' }],
    log: () => {},
    capture: async () => ({ failures: [] }),
    propose: async () => ({ edits: [] }),
  });
  assert.deepEqual(out.initialFailures, []);
});
