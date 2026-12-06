// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { controlBeats, awaitBeat, shortOption } from './plan-controls.mjs';
import { pickConnection } from '../explore/probe-controls.mjs';

const box = (over = {}) => ({
  selector: '#a', text: 'Email me updates', tag: 'input', disabled: false, checked: false, ...over,
});

test('a checkbox that is off is preferred — the picture has to change', () => {
  const beats = controlBeats({
    checkboxes: [box({ selector: '#on', text: 'Already on', checked: true }), box({ selector: '#off' })],
  });
  const c = beats.find((b) => b.action === 'check');
  assert.equal(c.selector, '#off');
  assert.equal(c.checked, true);
});

test('checking states the end state, so a re-run is idempotent', () => {
  const [c] = controlBeats({ checkboxes: [box({ checked: true })] });
  assert.equal(c.checked, false, 'a ticked box is filmed being un-ticked, not toggled twice');
});

test('a destructive or noisy control is never ticked', () => {
  for (const text of ['Delete my account', 'Reset everything', 'Accept cookies', 'Send me the newsletter']) {
    const beats = controlBeats({ checkboxes: [box({ text })] });
    assert.equal(beats.some((b) => b.action === 'check'), false, text);
  }
  // "Dark mode" USED to be filtered as noise. It is a real feature a product
  // demo would show, and the job here is showing what the product does.
  assert.equal(controlBeats({ checkboxes: [box({ text: 'Dark mode' })] })
    .some((b) => b.action === 'check'), true);
});

test('a disabled control is never chosen', () => {
  const beats = controlBeats({ checkboxes: [box({ disabled: true })] });
  assert.equal(beats.length, 0);
});

test('one radio per group, and never the one already selected', () => {
  const beats = controlBeats({
    radios: [
      { selector: '#d', text: 'Daily', group: 'freq', checked: true, disabled: false },
      { selector: '#w', text: 'Weekly', group: 'freq', checked: false, disabled: false },
      { selector: '#m', text: 'Monthly', group: 'freq', checked: false, disabled: false },
    ],
  });
  const chosen = beats.filter((b) => b.action === 'choose');
  assert.equal(chosen.length, 1, 'one beat per group, not one per option');
  assert.equal(chosen[0].selector, '#w');
});

test('a select is skipped when its only option is the current value', () => {
  const same = controlBeats({
    selects: [{ selector: '#s', text: 'Plan', options: ['Free'], value: 'Free', disabled: false }],
  });
  assert.equal(same.some((b) => b.action === 'selectOption'), false);

  const real = controlBeats({
    selects: [{ selector: '#s', text: 'Plan', options: ['Free', 'Pro'], value: 'Free', disabled: false }],
  });
  const s = real.find((b) => b.action === 'selectOption');
  assert.equal(s.option, 'Pro');
});

test('a dropdown with several real options films more than one of them', () => {
  // One option proves the control exists. Sequence, Class and Pie behind an
  // Example dropdown filmed as a single "Sequence" beat is a click, not a tour
  // of the product. Cap is 3 so a 12-entry list does not become twelve beats.
  const beats = controlBeats({
    selects: [{
      selector: '#ex',
      text: 'Example',
      options: ['— insert —', 'Sequence', 'Component', 'Activity', 'Class', 'State'],
      value: '',
      disabled: false,
    }],
  });
  const picked = beats.filter((b) => b.action === 'selectOption').map((b) => b.option);
  assert.deepEqual(picked, ['Sequence', 'Component', 'Activity']);
});

test('every control gets a beat — a product with twelve toggles has twelve things to say', () => {
  const boxes = ['Cache results', 'Verbose logging', 'Retry on failure', 'Stream output']
    .map((text, i) => box({ text, selector: `#c${i}` }));
  const beats = controlBeats({ checkboxes: boxes });
  assert.equal(beats.filter((b) => b.action === 'check').length, 4,
    'one beat per control, not one per KIND — fit.mjs decides what survives');
});

test('weights descend, so a shorter cut drops the twelfth toggle before the first', () => {
  const boxes = ['A', 'B', 'C'].map((text, i) => box({ text, selector: `#c${i}` }));
  const w = controlBeats({ checkboxes: boxes }).map((b) => b.weight);
  assert.deepEqual(w, [...w].sort((a, b) => b - a), 'weights must be descending');
});

test('two controls sharing a row label are not both filmed', () => {
  // A role matrix labels both its Reader and Writer checkbox by the row they sit
  // in, so they arrive with identical text. Filtering the list once up front let
  // both through and the video ticked "Read documents" twice, same caption.
  const beats = controlBeats({
    checkboxes: [
      { text: 'Read documents', selector: '#r1', disabled: false, checked: false },
      { text: 'Read documents', selector: '#w1', disabled: false, checked: false },
    ],
  });
  assert.equal(beats.filter((b) => b.action === 'check').length, 1);
});

test('the same control on six screens is filmed once', () => {
  const seen = new Set();
  const sidebar = { checkboxes: [box({ text: 'Compact view' })] };
  const first = controlBeats(sidebar, { seen });
  const second = controlBeats(sidebar, { seen });
  assert.equal(first.length, 1);
  assert.equal(second.length, 0, 'a sidebar toggle is not a new beat on every screen');
});

// ── graph connections ──────────────────────────────────────────────────────

test('a connection is drawn between two different nodes', () => {
  const pair = pickConnection([
    { selector: '#o1', side: 'source', node: 'Loader', disabled: false },
    { selector: '#i1', side: 'target', node: 'Loader', disabled: false },
    { selector: '#i2', side: 'target', node: 'Model', disabled: false },
  ]);
  assert.equal(pair.from.selector, '#o1');
  assert.equal(pair.to.selector, '#i2', 'a node wired to itself demonstrates nothing');
});

test('with no side information it still pairs across nodes', () => {
  const pair = pickConnection([
    { selector: '#a', node: 'One', disabled: false },
    { selector: '#b', node: 'One', disabled: false },
    { selector: '#c', node: 'Two', disabled: false },
  ]);
  assert.equal(pair.from.selector, '#a');
  assert.equal(pair.to.selector, '#c');
});

test('fewer than two usable ports is no connection', () => {
  assert.equal(pickConnection([]), null);
  assert.equal(pickConnection([{ selector: '#a', disabled: false }]), null);
  assert.equal(pickConnection([
    { selector: '#a', disabled: false }, { selector: '#b', disabled: true },
  ]), null);
});

test('an empty path pick does not invent a wire to score against ∅', () => {
  const ports = [
    { selector: '#o1', side: 'source', node: 'Loader', disabled: false },
    { selector: '#i1', side: 'target', node: 'Transform', disabled: false },
  ];
  const invented = controlBeats({ ports }).filter((b) => b.action === 'connect');
  const empty = controlBeats({ ports }, {
    graph: { wires: [], models: [] },
  }).filter((b) => b.action === 'connect');
  assert.equal(invented.length, 1);
  assert.equal(empty.length, 0);
});

test('a named graph is wired instead of pickConnection\'s first pair', () => {
  const ports = [
    { selector: '#o1', side: 'source', node: 'Loader', disabled: false },
    { selector: '#i1', side: 'target', node: 'Transform', disabled: false },
    { selector: '#o2', side: 'source', node: 'Coder', disabled: false },
    { selector: '#i2', side: 'target', node: 'Reviewer', disabled: false },
  ];
  const auto = controlBeats({ ports }).find((b) => b.action === 'connect');
  const named = controlBeats({ ports }, {
    graph: { wires: [{ from: 'Coder', to: 'Reviewer' }], models: [] },
  }).filter((b) => b.action === 'connect');
  assert.equal(named.length, 1);
  assert.equal(named[0].from, '#o2');
  assert.equal(named[0].to, '#i2');
  assert.notEqual(named[0].from, auto.from);
});

test('a graph model pick films that option, not the first three on the select', () => {
  const selects = [{
    selector: '#m',
    text: 'LLM model',
    options: ['tiny', 'base', 'large'],
    value: 'tiny',
    disabled: false,
  }];
  const named = controlBeats({ selects }, {
    graph: { wires: [], models: [{ field: 'LLM model', value: 'large' }] },
  }).filter((b) => b.action === 'selectOption');
  assert.deepEqual(named.map((b) => b.option), ['large']);
});

test('a connection beat names both ends', () => {
  const beats = controlBeats({
    ports: [
      { selector: '#o', side: 'source', node: 'Loader', disabled: false },
      { selector: '#i', side: 'target', node: 'Model', disabled: false },
    ],
  });
  const c = beats.find((b) => b.action === 'connect');
  assert.equal(c.from, '#o');
  assert.equal(c.to, '#i');
  assert.match(c.caption, /Loader → Model/);
});

test('an icon-only node is never captioned by its position', () => {
  const beats = controlBeats({
    ports: [
      { selector: '#o', side: 'source', node: 'node@312,140', disabled: false },
      { selector: '#i', side: 'target', node: 'Model', disabled: false },
    ],
  });
  const c = beats.find((b) => b.action === 'connect');
  assert.equal(c.caption, 'Wire it up.');
  // The label stays: path-attempt keys stored graphs by it.
  assert.equal(c.fromLabel, 'node@312,140');
});

test('the same wire is not dragged twice across two screens', () => {
  // The node editor is reachable from more than one screen, so controlBeats
  // runs over the same ports again with the same `seen`. Every other control
  // kind here consulted it; connections did not, and the repeat is invisible in
  // the recording — the second drag lands on the coordinates of the first, so
  // the picture shows one wire while the fixture's own state line says two.
  const ports = [
    { selector: '#o', side: 'source', node: 'Loader', disabled: false },
    { selector: '#i', side: 'target', node: 'Model', disabled: false },
  ];
  const seen = new Set();
  const first = controlBeats({ ports }, { seen, id: '10' });
  const second = controlBeats({ ports }, { seen, id: '20' });
  assert.equal(first.filter((b) => b.action === 'connect').length, 1);
  assert.equal(second.filter((b) => b.action === 'connect').length, 0,
    'the same pair on a second screen is the same demonstration');
});

test('a different pair on a later screen is still worth filming', () => {
  // Keyed on the pair, not on "a connection was filmed once". A second editor
  // with different ports is a different thing to show.
  const seen = new Set();
  const first = controlBeats({
    ports: [
      { selector: '#o', side: 'source', node: 'Loader', disabled: false },
      { selector: '#i', side: 'target', node: 'Model', disabled: false },
    ],
  }, { seen, id: '10' });
  const second = controlBeats({
    ports: [
      { selector: '#o2', side: 'source', node: 'Model', disabled: false },
      { selector: '#i2', side: 'target', node: 'Sink', disabled: false },
    ],
  }, { seen, id: '20' });
  assert.equal(first.filter((b) => b.action === 'connect').length, 1);
  assert.equal(second.filter((b) => b.action === 'connect').length, 1);
});

test('the same wire the other way round is still the same wire', () => {
  const seen = new Set();
  controlBeats({
    ports: [
      { selector: '#o', side: 'source', node: 'Loader', disabled: false },
      { selector: '#i', side: 'target', node: 'Model', disabled: false },
    ],
  }, { seen, id: '10' });
  const again = controlBeats({
    ports: [
      { selector: '#i', side: 'source', node: 'Model', disabled: false },
      { selector: '#o', side: 'target', node: 'Loader', disabled: false },
    ],
  }, { seen, id: '20' });
  assert.equal(again.filter((b) => b.action === 'connect').length, 0);
});

// ── waiting for results ────────────────────────────────────────────────────

test('the result beat waits before it holds', () => {
  const b = awaitBeat({});
  assert.equal(b.action, 'awaitResult');
  assert.ok(b.timeout >= 10, 'a real application needs real time to answer');
  assert.ok(b.hold > 0, 'and the result has to stay on screen once it arrives');
});

test('the result beat outweighs ordinary scenes, so a short cut keeps it', () => {
  const b = awaitBeat({});
  assert.ok(b.weight > 50, 'filming the trigger without the result is the wrong trade');
});

test('it narrows to a selector or text when the caller knows one', () => {
  const b = awaitBeat({ selector: '.msg', text: 'Done' });
  assert.equal(b.selector, '.msg');
  assert.equal(b.text, 'Done');
  // and carries neither when nobody knows — the general "page stopped changing"
  assert.equal('selector' in awaitBeat({}), false);
});

test('a placeholder option is not a demonstration', () => {
  for (const junk of ['No saved graphs', 'Select a graph…', 'None', '— none —', 'Choose one']) {
    const beats = controlBeats({
      selects: [{ selector: '#s', text: 'Graph', options: [junk], value: '', disabled: false }],
    });
    assert.equal(beats.some((b) => b.action === 'selectOption'), false, junk);
  }
  // a real option alongside placeholders is still found
  const ok = controlBeats({
    selects: [{ selector: '#s', text: 'Graph', options: ['No saved graphs', 'Pipeline A'], value: '', disabled: false }],
  });
  assert.equal(ok.find((b) => b.action === 'selectOption').option, 'Pipeline A');
});

test('a control the route already presses is not filmed twice', () => {
  const radios = [{ selector: '#o', text: 'Orchestrator', group: 'g', checked: false, disabled: false }];
  assert.equal(controlBeats({ radios }).length, 1);
  assert.equal(
    controlBeats({ radios }, { filmed: ['Orchestrator'] }).length, 0,
    'the route clicks it; a choose beat would be the same action captioned twice');
});

test('an option is shortened to the part that carries the meaning', () => {
  // A local-model picker offers absolute paths 60+ characters long. The
  // last segment says what was chosen; the directory in front of it does not.
  assert.equal(
    shortOption('/opt/models/library/medium/example-coder-7b-instruct-q4_k_m.gguf'),
    'example-coder-7b-instruct-q4_k_m.gguf');
  assert.equal(shortOption('Small'), 'Small');
  assert.equal(shortOption(''), '');
  // still capped, for a long name with no path to strip
  assert.ok(shortOption('x'.repeat(80)).length <= 52);
  assert.match(shortOption('x'.repeat(80)), /…$/);
});

test('a shortened caption never changes what gets selected', () => {
  // The bug: the probe capped option text at 60 chars, selectOption then tried
  // to select by the truncated string and timed out. Shortening is for display
  // only — the beat carries the full option.
  const full = '/opt/models/library/medium/example-chat-8b-instruct-q4_k_m.gguf';
  const beats = controlBeats({
    selects: [{ selector: '#m', text: 'Model', options: ['Use default', full], value: 'Use default', disabled: false }],
  });
  const b = beats.find((x) => x.action === 'selectOption');
  assert.equal(b.option, full, 'the beat must carry the FULL option');
  assert.ok(b.caption.length < full.length, 'the caption is the short one');
});

test('a route that already picked a radio skips the whole group, not just that label', () => {
  // Exclusive cards: the walk clicks Orchestrator to open a screen, and the
  // home probe still offers Fan-Out as a choose. Filming both is two members
  // of one group — the second click can only fail. Any app with a radio grid.
  const beats = controlBeats({
    radios: [
      { selector: '#a', text: 'Orchestrator', group: 'coord', checked: false, disabled: false },
      { selector: '#b', text: 'Fan-Out / Map-Reduce', group: 'coord', checked: false, disabled: false },
    ],
  }, { filmed: ['Orchestrator'] });
  assert.equal(beats.filter((b) => b.action === 'choose').length, 0);
});

test('a radio group the route never touched is still chosen once', () => {
  const beats = controlBeats({
    radios: [
      { selector: '#d', text: 'Daily', group: 'freq', checked: true, disabled: false },
      { selector: '#w', text: 'Weekly', group: 'freq', checked: false, disabled: false },
    ],
  }, { filmed: ['Save'] });
  const chosen = beats.filter((b) => b.action === 'choose');
  assert.equal(chosen.length, 1);
  assert.equal(chosen[0].text, 'Weekly');
});

test('a control beat depends on the beat that reached its screen', () => {
  // "A beat is never dropped alone." A tick on a screen you have to navigate to
  // only works because the navigation ran, and fit removes dependants
  // transitively — so without `needs`, fit can drop the click that opens a menu
  // to save two seconds and keep the four beats that tick things inside it.
  //
  // Found on a native tour, where it is total: the ImGui File menu's items do
  // not exist on screen at all until File is clicked.
  const beats = controlBeats(
    { checkboxes: [{ selector: '#a', text: 'Word Wrap', checked: false }] },
    { id: '20', needs: '20-to-1' },
  );
  assert.equal(beats[0].needs, '20-to-1');
});

test('a control beat on the home screen depends on nothing', () => {
  // Home is where the capture already is. A `needs` pointing at a beat that
  // does not exist would make fit drop the beat every time.
  const beats = controlBeats(
    { checkboxes: [{ selector: '#a', text: 'Word Wrap', checked: false }] },
    { id: '20' },
  );
  assert.ok(!('needs' in beats[0]));
});
