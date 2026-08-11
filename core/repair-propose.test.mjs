/**
 * What to propose for a beat that failed, with no model involved.
 *
 * A beat already carries the durable identity of what it was pointing at — a
 * checkbox beat keeps its `label`, a tab beat its `text` — while the selector is
 * the fragile part that just broke. So the offline proposal is: find the control
 * the page is offering under that same name, and re-anchor to it. Nothing else
 * is a repair; everything else is a drop with a reason.
 *
 * This is why `--repair` needs no API key, which matters because every other
 * key path in herocap degrades to an offline default too.
 *
 * The refusals are all one refusal wearing different clothes: **do not guess
 * which control was meant.** Guessing produces a video that presses the wrong
 * thing and reports success, which is strictly worse than a beat that failed.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proposeRepair } from './repair-propose.mjs';

const beats = [
  { id: '20-to-1', action: 'tabTo', text: 'Data Prep', selector: 'button:nth-child(2)', caption: 'There is more under Data Prep.' },
  { id: '20-check-0', action: 'check', label: 'Offline (use cached model)', selector: 'div:nth-child(7) input' },
  { id: '20-check-1', action: 'check', label: 'Offline', selector: 'div:nth-child(24) input' },
  { id: '30-run', action: 'click', label: 'Run', selector: '#run' },
];

const fail = (id, offers) => ({ id, error: 'timeout', offers });

/* ── Refusals ─────────────────────────────────────────────────────────────── */

test('a label that is merely a prefix of another is not a match', () => {
  // Straight from profiles/distill: "Offline" and "Offline (use cached model)"
  // are two different checkboxes on the same screen. Anything fuzzier than
  // exact-after-normalising ticks the wrong one and the video looks fine.
  const out = proposeRepair({
    beats,
    failures: [fail('20-check-1', [
      { kind: 'checkboxes', text: 'Offline (use cached model)', selector: '#cached' },
    ])],
  });
  assert.equal(out.edits.length, 1);
  assert.equal(out.edits[0].selector, undefined, 'no re-anchor');
  assert.equal(out.edits[0].drop, true);
  assert.match(out.edits[0].reason, /Offline/);
});

test('two controls under the same name are an ambiguity, not a coin toss', () => {
  // The selector-identity bug in its newest costume: four things answering to
  // one name is exactly how a tour collapses to one port. Refusing here keeps
  // that a visible failure rather than a silently wrong pick.
  const out = proposeRepair({
    beats,
    failures: [fail('30-run', [
      { kind: 'buttons', text: 'Run', selector: '#run-top' },
      { kind: 'buttons', text: 'Run', selector: '#run-bottom' },
    ])],
  });
  assert.equal(out.edits[0].drop, true);
  assert.match(out.edits[0].reason, /two|2|more than one|ambiguous/i);
});

test('a control of the wrong kind under the right name is not the control', () => {
  // A "Run" button is not the "Run" checkbox the beat was ticking, and swapping
  // one for the other changes what the video demonstrates.
  const out = proposeRepair({
    beats,
    failures: [fail('20-check-1', [{ kind: 'buttons', text: 'Offline', selector: '#offline-btn' }])],
  });
  assert.equal(out.edits[0].drop, true);
});

test('a beat with nothing to identify it can only be dropped', () => {
  const out = proposeRepair({
    beats: [{ id: 'x', action: 'click', selector: '#gone' }],
    failures: [fail('x', [{ kind: 'buttons', text: 'Something', selector: '#something' }])],
  });
  assert.equal(out.edits[0].drop, true);
  assert.match(out.edits[0].reason, /name|label|identify/i);
});

test('every drop says why, because a drop is how the video gets shorter', () => {
  const out = proposeRepair({
    beats,
    failures: [fail('30-run', []), fail('20-check-1', [])],
  });
  assert.equal(out.edits.length, 2);
  for (const e of out.edits) {
    assert.equal(e.drop, true);
    assert.ok(e.reason && e.reason.trim().length > 0, `${e.id} was dropped with no reason`);
  }
});

test('it proposes nothing at all for a beat that did not fail', () => {
  const out = proposeRepair({ beats, failures: [fail('30-run', [])] });
  assert.deepEqual(out.edits.map((e) => e.id), ['30-run']);
});

/* ── The repair ───────────────────────────────────────────────────────────── */

test('the control offering the beat\'s own name is what it re-anchors to', () => {
  const out = proposeRepair({
    beats,
    failures: [fail('20-check-1', [
      { kind: 'checkboxes', text: 'Offline', selector: 'label[data-testid="offline"] input' },
      { kind: 'checkboxes', text: 'Offline (use cached model)', selector: '#cached' },
    ])],
  });
  assert.deepEqual(out.edits, [{ id: '20-check-1', selector: 'label[data-testid="offline"] input' }]);
});

test('a tab is identified by its text, the same way it was planned', () => {
  const out = proposeRepair({
    beats,
    failures: [fail('20-to-1', [{ kind: 'tabs', text: 'Data Prep', selector: '[role=tab]:nth-child(2)' }])],
  });
  assert.deepEqual(out.edits, [{ id: '20-to-1', selector: '[role=tab]:nth-child(2)' }]);
});

test('case and surrounding space are not identity', () => {
  const out = proposeRepair({
    beats,
    failures: [fail('30-run', [{ kind: 'buttons', text: '  RUN\n', selector: '#go' }])],
  });
  assert.deepEqual(out.edits, [{ id: '30-run', selector: '#go' }]);
});

test('re-anchoring to the selector it already has is not proposed', () => {
  // Otherwise the loop counts it as progress and spends another recording
  // discovering that nothing moved.
  const out = proposeRepair({
    beats,
    failures: [fail('30-run', [{ kind: 'buttons', text: 'Run', selector: '#run' }])],
  });
  assert.equal(out.edits[0].drop, true,
    'the page is offering exactly what already failed, so there is nothing to try');
});
