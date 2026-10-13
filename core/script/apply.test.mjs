// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyScript, beatPlan, CAPTION_HARD, NARRATION_MAX } from './apply.mjs';

const beats = () => [
  { id: '01-open', action: 'hold', selector: '#root', caption: 'Old.', hold: 3 },
  { id: '05-type', action: 'type', selector: 'input', text: 'Hello from cofisample' },
  { id: '90-do', action: 'click', selector: '#go', label: 'Publish', caption: 'Click.' },
];

test('applies captions and narration to matching beats', () => {
  const out = applyScript(beats(), {
    lines: [{ id: '01-open', caption: 'Ledgerly.', narration: 'Books that close themselves.' }],
  });
  assert.equal(out.changed, 1);
  assert.equal(out.beats[0].caption, 'Ledgerly.');
  assert.equal(out.beats[0].narration, 'Books that close themselves.');
});

test('does not mutate the beats it was given', () => {
  const original = beats();
  applyScript(original, { lines: [{ id: '01-open', caption: 'New.' }] });
  assert.equal(original[0].caption, 'Old.');
});

test('refuses a line for a beat that does not exist', () => {
  const out = applyScript(beats(), { lines: [{ id: 'invented', caption: 'Nope.' }] });
  assert.equal(out.changed, 0);
  assert.match(out.notes.join('\n'), /no beat "invented"/);
});

test('never lets a writer set a selector, action or hold', () => {
  const out = applyScript(beats(), {
    lines: [{ id: '90-do', selector: '#evil', action: 'hold', hold: 99, caption: 'Ship it.' }],
  });
  assert.equal(out.beats[2].selector, '#go');
  assert.equal(out.beats[2].action, 'click');
  assert.equal(out.beats[2].hold, undefined);
  assert.equal(out.beats[2].caption, 'Ship it.');
  assert.match(out.notes.join('\n'), /ignored "selector"/);
  assert.match(out.notes.join('\n'), /ignored "action"/);
});

test('never lets a writer invent highlight, theme or caption position', () => {
  const out = applyScript(beats(), {
    lines: [{
      id: '90-do', highlight: '#x', theme: 'light', position: 'center', caption: 'Ship it.',
    }],
  });
  assert.equal(out.beats[2].highlight, undefined);
  assert.equal(out.beats[2].position, undefined);
  assert.match(out.notes.join('\n'), /ignored "highlight"/);
  assert.match(out.notes.join('\n'), /ignored "theme"/);
  assert.match(out.notes.join('\n'), /ignored "position"/);
});

test('refuses a caption too long to lay out, and keeps the old one', () => {
  const long = 'x'.repeat(CAPTION_HARD + 1);
  const out = applyScript(beats(), { lines: [{ id: '01-open', caption: long }] });
  assert.equal(out.beats[0].caption, 'Old.');
  assert.match(out.notes.join('\n'), /cannot be laid out/);
});

test('warns about a caption that will wrap but still applies it', () => {
  const wrapping = 'x'.repeat(60);
  const out = applyScript(beats(), { lines: [{ id: '01-open', caption: wrapping }] });
  assert.equal(out.beats[0].caption, wrapping);
  assert.match(out.notes.join('\n'), /wraps to a second line/);
});

test('narration false makes a beat deliberately silent', () => {
  const out = applyScript(beats(), { lines: [{ id: '01-open', narration: false }] });
  assert.equal(out.beats[0].narration, false);
});

test('drops a narration no beat window could hold', () => {
  const out = applyScript(beats(), {
    lines: [{ id: '01-open', narration: 'w '.repeat(NARRATION_MAX) }],
  });
  assert.equal(out.beats[0].narration, undefined);
  assert.match(out.notes.join('\n'), /no beat window is that long/);
});

test('typeText rewrites what a type beat types', () => {
  const out = applyScript(beats(), { lines: [{ id: '05-type', typeText: 'Q3 revenue' }] });
  assert.equal(out.beats[1].text, 'Q3 revenue');
});

test('typeText is refused on a beat that does not type', () => {
  const out = applyScript(beats(), { lines: [{ id: '90-do', typeText: 'nope' }] });
  assert.equal(out.beats[2].text, undefined);
  assert.match(out.notes.join('\n'), /action is "click", not "type"/);
});

test('an empty typeText is silently ignored rather than reported', () => {
  const out = applyScript(beats(), { lines: [{ id: '90-do', typeText: '' }] });
  assert.equal(out.notes.some((n) => n.includes('typeText')), false);
});

test('collapses the whitespace a multi-line reply carries', () => {
  const out = applyScript(beats(), { lines: [{ id: '01-open', caption: '  Two\n  words  ' }] });
  assert.equal(out.beats[0].caption, 'Two words');
});

test('keeps the first of two lines written for the same beat', () => {
  const out = applyScript(beats(), {
    lines: [{ id: '01-open', caption: 'First.' }, { id: '01-open', caption: 'Second.' }],
  });
  assert.equal(out.beats[0].caption, 'First.');
  assert.match(out.notes.join('\n'), /written twice/);
});

test('throws when the writer returned no lines array', () => {
  assert.throws(() => applyScript(beats(), { text: 'here is your script!' }), /no "lines" array/);
  assert.throws(() => applyScript(beats(), null), /no "lines" array/);
});

test('reports the beats it left alone', () => {
  const out = applyScript(beats(), { lines: [{ id: '01-open', caption: 'One.' }] });
  assert.match(out.notes.join('\n'), /2 beat\(s\) left as they were: 05-type, 90-do/);
});

test('the plan shows a writer what beats do, never how they find things', () => {
  const plan = beatPlan(beats());
  assert.deepEqual(plan[2], {
    id: '90-do', action: 'click', target: 'Publish', currentCaption: 'Click.',
  });
  assert.equal(JSON.stringify(plan).includes('#go'), false);
  assert.equal(JSON.stringify(plan).includes('input'), false);
});

test('a connect beat is shown as named ends, not selectors', () => {
  const plan = beatPlan([{
    id: '20-connect', action: 'connect',
    from: '#a-out', to: '#b-in',
    fromLabel: 'Coordinator', toLabel: 'Researcher',
    caption: 'Wire it up.',
  }]);
  assert.deepEqual(plan[0], {
    id: '20-connect', action: 'connect',
    from: 'Coordinator', to: 'Researcher',
    currentCaption: 'Wire it up.',
  });
  assert.equal(JSON.stringify(plan).includes('#a-out'), false);
});

test('a selectOption beat is shown as the field and the chosen value', () => {
  const plan = beatPlan([{
    id: '15-model', action: 'selectOption',
    selector: 'select#m', option: 'Qwen 2.5', label: 'Agent model',
  }]);
  assert.deepEqual(plan[0], {
    id: '15-model', action: 'selectOption',
    target: 'Agent model', option: 'Qwen 2.5',
  });
  assert.equal(JSON.stringify(plan).includes('select#m'), false);
});

test('fromTake refuses typeText — the query was already typed on camera', () => {
  const testBeats = [{ id: 'ask', action: 'type', text: 'invoices', caption: 'Search' }];
  const out = applyScript(testBeats, { lines: [{ id: 'ask', typeText: 'unpaid invoices', caption: 'Find unpaid ones' }] }, { fromTake: true });
  assert.equal(out.beats[0].text, 'invoices');
  assert.equal(out.beats[0].caption, 'Find unpaid ones');
  assert.ok(out.notes.some((n) => /ask: typeText refused/.test(n)));
});

test('without fromTake typeText still writes a type beat', () => {
  const testBeats = [{ id: 'ask', action: 'type', text: 'invoices' }];
  const out = applyScript(testBeats, { lines: [{ id: 'ask', typeText: 'unpaid invoices' }] });
  assert.equal(out.beats[0].text, 'unpaid invoices');
});

test('beatPlan never hands a writer a selector or a positional node name for a wire', () => {
  const plan = beatPlan([
    { id: 'named', action: 'connect', from: '#o', to: '#i', fromLabel: 'Loader', toLabel: 'Model' },
    { id: 'raw', action: 'connect', from: 'div.h:nth-of-type(2)', to: '#i',
      fromLabel: 'div.h:nth-of-type(2)', toLabel: 'node@540,140' },
    { id: 'bare', action: 'connect', from: '#o', to: '#i' },
  ]);
  assert.equal(plan[0].from, 'Loader');
  assert.equal(plan[0].to, 'Model');
  for (const p of plan.slice(1)) {
    assert.equal('from' in p, false, JSON.stringify(p));
    assert.equal('to' in p, false, JSON.stringify(p));
  }
  assert.doesNotMatch(JSON.stringify(plan), /nth-of-type|node@|#o|#i/);
});
