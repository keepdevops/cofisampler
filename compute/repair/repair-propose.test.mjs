// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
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
 * key path in cofisample degrades to an offline default too.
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

/* ── an earlier run that worked is evidence ─────────────────────────────── */

const twoRuns = {
  beats: [{ id: '20-go', action: 'click', label: 'Run', selector: '#stale' }],
  failures: [{
    id: '20-go',
    offers: [
      { kind: 'buttons', text: 'Run', selector: '#run-a' },
      { kind: 'buttons', text: 'Run', selector: '#run-b' },
    ],
  }],
};

test('two controls with one name are still dropped when nothing was learned', () => {
  const [edit] = proposeRepair(twoRuns).edits;
  assert.equal(edit.drop, true);
  assert.match(edit.reason, /cannot be known/);
});

test('a remembered anchor says which of the two this beat meant', () => {
  const { edits } = proposeRepair({ ...twoRuns, anchors: { Run: { chose: { selector: '#run-b' } } } });
  assert.deepEqual(edits, [{ id: '20-go', selector: '#run-b' }]);
});

test('a remembered anchor the screen is not offering decides nothing', () => {
  // The whitelist still rules: a repair may only re-anchor to something a probe
  // actually reported. A store that is out of date must not smuggle one past it.
  const [edit] = proposeRepair({ ...twoRuns, anchors: { Run: { chose: { selector: '#gone' } } } }).edits;
  assert.equal(edit.drop, true);
});

test('an anchor for a different label decides nothing', () => {
  const [edit] = proposeRepair({ ...twoRuns, anchors: { Deploy: { chose: { selector: '#run-a' } } } }).edits;
  assert.equal(edit.drop, true);
});

test('a beat named by text rather than label still finds its anchor', () => {
  const byText = {
    beats: [{ id: '20-tab', action: 'tabTo', text: 'Reports', selector: '#stale' }],
    failures: [{
      id: '20-tab',
      offers: [
        { kind: 'tabs', text: 'Reports', selector: '#t1' },
        { kind: 'tabs', text: 'Reports', selector: '#t2' },
      ],
    }],
    anchors: { Reports: { chose: { selector: '#t2' } } },
  };
  assert.deepEqual(proposeRepair(byText).edits, [{ id: '20-tab', selector: '#t2' }]);
});

/* ── a beat that destroyed a later beat's precondition ──────────────────── */

const destroyed = {
  beats: [
    { id: '10-pick', action: 'selectOption', selector: '#ex', option: 'Sequence', label: 'Example' },
    { id: '20-type', action: 'type', selector: '.cm-content', text: 'Hello from cofisample' },
    { id: '30-go', action: 'click', selector: 'button', text: 'Graph', label: 'Graph' },
    { id: '40-connect', action: 'connect', from: '[data-id=a-source]', to: '[data-id=b-target]' },
  ],
  // The screen is NOT bare — a node editor with no diagram still offers all its
  // navigation. What it offers none of is ports, which is what connect needs.
  failures: [{ id: '40-connect', error: 'the "from" port never appeared',
    offers: [{ kind: 'buttons', text: 'Graph', selector: 'button' }] }],
  overwrote: [{ id: '20-type', selector: '.cm-content', chars: 42 }],
};

test('the beat that overwrote the document is moved, not the failing one dropped', () => {
  // Dropping reaches zero failures by deleting the best shot in the video. The
  // graph connection is what the app DOES; the placeholder typing is decoration.
  const { edits } = proposeRepair(destroyed);
  assert.deepEqual(edits, [{
    id: '20-type', moveAfter: '40-connect',
    reason: edits[0].reason,
  }]);
  assert.match(edits[0].reason, /overwrote|cleared/i);
  assert.match(edits[0].reason, /40-connect/);
});

test('without the capture evidence it falls back to today\'s drop', () => {
  // No guessing. The rule fires on something capture OBSERVED itself doing —
  // `type` clears the field before it types — never on a theory about the app.
  const { edits } = proposeRepair({ ...destroyed, overwrote: [] });
  assert.equal(edits[0].id, '40-connect');
  assert.equal(edits[0].drop, true);
});

test('a beat that ran AFTER the failure is not blamed for it', () => {
  const late = { ...destroyed, overwrote: [{ id: '50-late', selector: '.cm-content', chars: 9 }] };
  late.beats = [...destroyed.beats, { id: '50-late', action: 'type', selector: '.cm-content', text: 'x' }];
  assert.equal(proposeRepair(late).edits[0].drop, true);
});

test('a beat something between it and the failure needs is left alone', () => {
  // Moving it would take its dependant with it, or strand one. fit.mjs already
  // treats `needs` as load-bearing; a repair must not quietly break the chain.
  const chained = JSON.parse(JSON.stringify(destroyed));
  chained.beats[2].needs = '20-type';
  assert.equal(proposeRepair(chained).edits[0].drop, true);
});

test('the screen still offering what the beat wanted is not a destroyed precondition', () => {
  // The control is right there — this is an anchoring problem, and the existing
  // rule handles it. Blaming an earlier beat would hide a real re-anchor.
  const offered = {
    ...destroyed,
    beats: [...destroyed.beats.slice(0, 3), { id: '40-go2', action: 'click', selector: '#stale', label: 'Run' }],
    failures: [{ id: '40-go2', error: 'nothing matches', offers: [{ kind: 'buttons', text: 'Run', selector: '#run' }] }],
  };
  assert.deepEqual(proposeRepair(offered).edits, [{ id: '40-go2', selector: '#run' }]);
});

test('only one move is proposed per lap', () => {
  // The loop re-captures after every lap, so one change at a time keeps the
  // evidence for the next proposal honest.
  const two = { ...destroyed,
    failures: [{ id: '30-go', error: 'nothing matches button', offers: [] }, ...destroyed.failures] };
  assert.equal(proposeRepair(two).edits.filter((e) => e.moveAfter).length, 1);
});

test('a screen still offering a control of that kind is an anchoring problem', () => {
  // The ports are right there — blaming an earlier beat would hide a re-anchor.
  const stillThere = { ...destroyed,
    failures: [{ id: '40-connect', error: 'never appeared',
      offers: [{ kind: 'ports', text: null, selector: '[data-id=a-source]' }] }] };
  assert.ok(!proposeRepair(stillThere).edits.some((e) => e.moveAfter));
});
