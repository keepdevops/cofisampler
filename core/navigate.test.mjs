import { test } from 'node:test';
import assert from 'node:assert/strict';
import { vetChoice, chooseNext, normalizeAction, bareLabel, ACTION_SCHEMA } from './navigate.mjs';

const controls = [
  { label: 'Configure Agents', kind: 'button' },
  { label: 'Projects', kind: 'link' },
  { label: 'Deploy', kind: 'button' },
  { label: 'Delete workspace', kind: 'button' },
  { label: 'Search', kind: 'input' },
];

test('a real control is accepted', () => {
  const v = vetChoice({ action: 'click', label: 'Configure Agents', why: 'next step' }, controls);
  assert.equal(v.ok, true);
  assert.equal(v.control.label, 'Configure Agents');
});

test('a control that does not exist is refused — no hallucinated clicks', () => {
  const v = vetChoice({ action: 'click', label: 'Skip intro' }, controls);
  assert.equal(v.ok, false);
  assert.match(v.reason, /no control called "Skip intro"/);
});

test('destructive choices are refused however confidently suggested', () => {
  const v = vetChoice({ action: 'click', label: 'Delete workspace', why: 'to show cleanup' }, controls);
  assert.equal(v.ok, false);
  assert.match(v.reason, /destroys/);
});

test('the verbs that DEMONSTRATE the product are chosen, not refused', () => {
  // This is the whole point of a hero video. These were all refused once, and a
  // tour of an agent platform that never presses "Launch" films a settings page.
  const verbs = ['Deploy', 'Run', 'Launch', 'Execute', 'Submit',
    'Generate', 'Publish', 'Send', 'Invite', 'Create project', 'Save'];
  for (const label of verbs) {
    const v = vetChoice({ action: 'click', label }, [{ label, kind: 'button' }]);
    assert.equal(v.ok, true, `${label} should be pressed — it is what the product does`);
  }
});

test('only three things are held back, and each for a filmable reason', () => {
  const cases = [
    ['Log out', /end the session/],        // every later beat films a login screen
    ['Delete workspace', /destroys/],      // later beats were anchored to it
    ['Pay now', /real money/],             // not recoverable by re-running
  ];
  for (const [label, reason] of cases) {
    const v = vetChoice({ action: 'click', label }, [{ label, kind: 'button' }]);
    assert.equal(v.ok, false, `${label} should be refused`);
    assert.match(v.reason, reason);
  }
});

test('"Restore defaults" is a reset by another name', () => {
  // Found in a real tour: pressed fourth of five, it undid every configuration
  // beat before it, and the closing beat then added an agent to an empty
  // workspace. It destroys nothing NAMED, which is why it reads harmless.
  for (const label of ['↺ Restore defaults', 'Restore default', 'Revert to defaults']) {
    const v = vetChoice({ action: 'click', label }, [{ label, kind: 'button' }]);
    assert.equal(v.ok, false, `${label} should be refused`);
    assert.match(v.reason, /destroys/);
  }
  // Narrow on purpose — these restore something INTO existence and are worth
  // filming. Widening `restore` wholesale would cost them.
  for (const label of ['Restore from backup', 'Restore session']) {
    assert.equal(vetChoice({ action: 'click', label }, [{ label, kind: 'button' }]).ok, true, label);
  }
});

test('a destructive WORD inside a label is not a destructive control', () => {
  // "Deleted items" is a view. Anchoring is what separates it from "Delete all",
  // and an unanchored list would have refused the whole screen.
  for (const label of ['Deleted items', 'Payment history', 'Deployment log']) {
    const v = vetChoice({ action: 'click', label }, [{ label, kind: 'link' }]);
    assert.equal(v.ok, true, `${label} is a destination, not a verb`);
  }
  // Where anchoring is not enough: "Reset password help" leads with a verb that
  // usually is destructive, so it is refused. Losing a help page is the cheap
  // side of that trade — noted here so the behaviour is deliberate, not a bug
  // someone re-discovers.
  assert.equal(vetChoice({ action: 'click', label: 'Reset password help' },
    [{ label: 'Reset password help', kind: 'link' }]).ok, false);
});

test('a control already tried is not tried again', () => {
  const v = vetChoice({ action: 'click', label: 'Projects' }, controls, ['Projects']);
  assert.equal(v.ok, false);
  assert.match(v.reason, /already been tried/);
});

test('matching tolerates capitalisation, since models are careless about it', () => {
  const v = vetChoice({ action: 'click', label: 'configure agents' }, controls);
  assert.equal(v.ok, true);
  assert.equal(v.control.label, 'Configure Agents');
});

test('"done" ends the branch without being an error', () => {
  const v = vetChoice({ action: 'done', label: '' }, controls);
  assert.equal(v.ok, false);
  assert.equal(v.action, 'done');
});

test('an action herocap cannot take is refused', () => {
  const v = vetChoice({ action: 'drag', label: 'Projects' }, controls);
  assert.equal(v.ok, false);
  assert.match(v.reason, /not an action herocap can take/);
});

test('a typing choice carries its text, bounded', () => {
  const v = vetChoice({ action: 'type', label: 'Search', text: 'x'.repeat(500) }, controls);
  assert.equal(v.ok, true);
  assert.equal(v.text.length, 120);
});

test('a malformed reply is refused rather than crashing', () => {
  for (const bad of [null, {}, { action: 'click' }, { action: 'click', label: '   ' }]) {
    const v = vetChoice(bad, controls);
    assert.equal(v.ok, false);
  }
});

test('an unreachable model ends the branch instead of the tour', async () => {
  const dead = {
    name: 'dead',
    available: () => true,
    unavailableReason: () => '',
    complete: async () => { throw new Error('connect ECONNREFUSED'); },
  };
  const out = await chooseNext({ controls, llm: dead, engines: [dead] });
  assert.equal(out.ok, false);
  assert.match(out.reason, /could not be reached/);
});

test('a model that names a real control drives the decision', async () => {
  const engine = {
    name: 'fake',
    available: () => true,
    unavailableReason: () => '',
    complete: async () => ({ action: 'click', label: 'Projects', text: '', why: 'a new screen' }),
  };
  const out = await chooseNext({ controls, llm: engine, engines: [engine] });
  assert.equal(out.ok, true);
  assert.equal(out.control.label, 'Projects');
});

test('a model choosing something destructive is overruled by code', async () => {
  const engine = {
    name: 'reckless',
    available: () => true,
    unavailableReason: () => '',
    complete: async () => ({ action: 'click', label: 'Delete workspace', text: '', why: 'why not' }),
  };
  const out = await chooseNext({ controls, llm: engine, engines: [engine] });
  assert.equal(out.ok, false);
  assert.match(out.reason, /destroys/);
});

test('no controls means nothing to decide', async () => {
  const out = await chooseNext({ controls: [] });
  assert.equal(out.ok, false);
});

test('the schema requires every field, so strict engines accept it', () => {
  assert.deepEqual(ACTION_SCHEMA.required, ['action', 'label', 'text', 'why']);
  assert.equal(ACTION_SCHEMA.additionalProperties, false);
});

test('a small model saying "navigate" is understood, not refused', () => {
  // Real reply from a local qwen2.5-coder-7b: it answered "navigate", which is
  // unambiguous English and simply not one of the three enum words.
  const v = vetChoice({ action: 'navigate', label: 'Configure Agents' }, controls);
  assert.equal(v.ok, true);
  assert.equal(v.action, 'click');
});

test('synonyms map onto the three things herocap can do', () => {
  for (const verb of ['click', 'press', 'tap', 'select', 'open', 'go', 'follow']) {
    assert.equal(normalizeAction(verb), 'click', verb);
  }
  for (const verb of ['type', 'enter', 'fill', 'input']) {
    assert.equal(normalizeAction(verb), 'type', verb);
  }
  for (const verb of ['done', 'finish', 'stop', 'none']) {
    assert.equal(normalizeAction(verb), 'done', verb);
  }
  assert.equal(normalizeAction('teleport'), 'teleport');
});

test('a forgiving verb still cannot widen what gets done', () => {
  // "navigate" is accepted as click — but the control is vetted exactly as before.
  const v = vetChoice({ action: 'navigate', label: 'Delete workspace' }, controls);
  assert.equal(v.ok, false);
  assert.match(v.reason, /destroys/);
});

test('a leading emoji cannot sneak a label past the refusal rules', () => {
  // The anchored patterns never match a string starting with a wastebasket, so
  // decoration is stripped before matching. Now that the list is short, this is
  // what stops "🗑 Delete" — and only that.
  const real = [
    { label: '🚀 Launch Agent Swarm', kind: 'button' },
    { label: '+ Add Agent', kind: 'button' },
    { label: '🗑 Delete', kind: 'button' },
    { label: '⏻ Log out', kind: 'button' },
  ];
  for (const label of ['🗑 Delete', '⏻ Log out']) {
    assert.equal(vetChoice({ action: 'click', label }, real).ok, false, `${label} must be refused`);
  }
  // The two that make the video: pressed, decoration and all.
  for (const label of ['🚀 Launch Agent Swarm', '+ Add Agent']) {
    assert.equal(vetChoice({ action: 'click', label }, real).ok, true, `${label} must be pressed`);
  }
});

test('decoration is stripped for matching, not for identity', () => {
  assert.equal(bareLabel('🚀 Launch Agent Swarm'), 'Launch Agent Swarm');
  assert.equal(bareLabel('+ Add Agent'), 'Add Agent');
  assert.equal(bareLabel('→ Continue'), 'Continue');
  assert.equal(bareLabel('Workspace Prompt'), 'Workspace Prompt');
});

test('creating records is what a product DOES — those are pressed', () => {
  for (const label of ['Add Agent', 'Create project', 'New workspace', 'Save changes']) {
    const v = vetChoice({ action: 'click', label }, [{ label, kind: 'button' }]);
    assert.equal(v.ok, true, `${label} should be pressed`);
  }
});

test('--refuse holds back a control, by decorated or bare name', () => {
  const real = [{ label: '🚀 Launch Agent Swarm', kind: 'button' }];
  for (const named of ['Launch Agent Swarm', '🚀 Launch Agent Swarm']) {
    const v = vetChoice({ action: 'click', label: '🚀 Launch Agent Swarm' }, real, [], [named]);
    assert.equal(v.ok, false, `--refuse "${named}" should hold it back`);
    assert.match(v.reason, /left alone/);
  }
});

test('--refuse holds back only what it names, not everything like it', () => {
  const real = [
    { label: '🚀 Launch Agent Swarm', kind: 'button' },
    { label: '⏹ Shutdown Agent Swarm', kind: 'button' },
  ];
  const refuse = ['Launch Agent Swarm'];
  assert.equal(vetChoice({ action: 'click', label: '🚀 Launch Agent Swarm' }, real, [], refuse).ok, false);
  assert.equal(vetChoice({ action: 'click', label: '⏹ Shutdown Agent Swarm' }, real, [], refuse).ok, true);
});

test('a destination-named control is fine — those are just navigation', () => {
  const real = [{ label: 'Workspace Prompt', kind: 'button' }, { label: '⟲ Prompt History', kind: 'button' }];
  for (const c of real) {
    assert.equal(vetChoice({ action: 'click', label: c.label }, real).ok, true, c.label);
  }
});
