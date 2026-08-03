import { test } from 'node:test';
import assert from 'node:assert/strict';
import { controlBeats, awaitBeat, shortOption } from './plan-controls.mjs';
import { pickConnection } from './probe-controls.mjs';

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
  for (const text of ['Delete my account', 'Reset everything', 'Dark mode', 'Accept cookies']) {
    const beats = controlBeats({ checkboxes: [box({ text })] });
    assert.equal(beats.some((b) => b.action === 'check'), false, text);
  }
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

test('each kind of control is demonstrated once across the whole video', () => {
  const done = new Set();
  const screen = { checkboxes: [box()] };
  const first = controlBeats(screen, { done });
  const second = controlBeats(screen, { done });
  assert.equal(first.length, 1);
  assert.equal(second.length, 0, 'the second screen with a checkbox adds nothing');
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
  // Agent Smith's model picker offers absolute paths 71 characters long. The
  // last segment says what was chosen; the directory in front of it does not.
  assert.equal(
    shortOption('/Users/Shared/llama/models/medium/qwen2.5-coder-7b-instruct-q4_k_m.gguf'),
    'qwen2.5-coder-7b-instruct-q4_k_m.gguf');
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
  const full = '/Users/Shared/llama/models/medium/Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf';
  const beats = controlBeats({
    selects: [{ selector: '#m', text: 'Model', options: ['Use default', full], value: 'Use default', disabled: false }],
  });
  const b = beats.find((x) => x.action === 'selectOption');
  assert.equal(b.option, full, 'the beat must carry the FULL option');
  assert.ok(b.caption.length < full.length, 'the caption is the short one');
});
