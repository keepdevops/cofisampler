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
  assert.match(v.reason, /destructive/);
});

test('choices that commit real work are refused', () => {
  // The pattern explorer refuses these by refusing buttons wholesale; a
  // navigator that can pick anything needs them named explicitly.
  for (const label of ['Deploy']) {
    const v = vetChoice({ action: 'click', label }, controls);
    assert.equal(v.ok, false, `${label} should be refused`);
    assert.match(v.reason, /commit real work/);
  }
});

test('every consequential verb is covered, not just the ones we met', () => {
  const verbs = ['Run', 'Launch', 'Submit', 'Confirm', 'Pay', 'Publish', 'Send', 'Buy', 'Invite'];
  for (const label of verbs) {
    const v = vetChoice({ action: 'click', label }, [{ label, kind: 'button' }]);
    assert.equal(v.ok, false, `${label} should be refused`);
    assert.match(v.reason, /commit real work/);
  }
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
  assert.match(out.reason, /destructive/);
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
  assert.match(v.reason, /destructive/);
});

test('a leading emoji cannot sneak a label past the refusal rules', () => {
  // The bug this exists for: /^launch/ never matches "🚀 Launch Agent Swarm",
  // so the single most consequential control on the screen was clickable.
  const real = [
    { label: '🚀 Launch Agent Swarm', kind: 'button' },
    { label: '+ Add Agent', kind: 'button' },
    { label: '🗑 Delete', kind: 'button' },
    { label: '✎ Edit', kind: 'button' },
  ];
  for (const label of ['🚀 Launch Agent Swarm', '+ Add Agent', '🗑 Delete']) {
    const v = vetChoice({ action: 'click', label }, real);
    assert.equal(v.ok, false, `${label} must be refused`);
  }
  // "✎ Edit" is deliberately NOT refused: opening an editor changes nothing.
  // Committing the edit is what matters, and "Save" is on the consequential list.
  assert.equal(vetChoice({ action: 'click', label: '✎ Edit' }, real).ok, true);
});

test('decoration is stripped for matching, not for identity', () => {
  assert.equal(bareLabel('🚀 Launch Agent Swarm'), 'Launch Agent Swarm');
  assert.equal(bareLabel('+ Add Agent'), 'Add Agent');
  assert.equal(bareLabel('→ Continue'), 'Continue');
  assert.equal(bareLabel('Workspace Prompt'), 'Workspace Prompt');
});

test('creating records is consequential — a tour shows a product', () => {
  for (const label of ['Add Agent', 'Create project', 'New workspace', 'Save changes']) {
    const v = vetChoice({ action: 'click', label }, [{ label, kind: 'button' }]);
    assert.equal(v.ok, false, `${label} should be refused`);
  }
});

test('--allow reaches past the rules, by decorated or bare name', () => {
  const real = [{ label: '🚀 Launch Agent Swarm', kind: 'button' }];
  for (const permitted of ['Launch Agent Swarm', '🚀 Launch Agent Swarm']) {
    const v = vetChoice({ action: 'click', label: '🚀 Launch Agent Swarm' }, real, [], [permitted]);
    assert.equal(v.ok, true, `--allow "${permitted}" should permit it`);
  }
});

test('--allow permits only what it names, not everything like it', () => {
  const real = [
    { label: '🚀 Launch Agent Swarm', kind: 'button' },
    { label: '⏹ Shutdown Agent Swarm', kind: 'button' },
    { label: '🗑 Delete', kind: 'button' },
  ];
  const allow = ['Launch Agent Swarm'];
  assert.equal(vetChoice({ action: 'click', label: '🚀 Launch Agent Swarm' }, real, [], allow).ok, true);
  assert.equal(vetChoice({ action: 'click', label: '🗑 Delete' }, real, [], allow).ok, false);
});

test('a destination-named control is fine — those are just navigation', () => {
  const real = [{ label: 'Workspace Prompt', kind: 'button' }, { label: '⟲ Prompt History', kind: 'button' }];
  for (const c of real) {
    assert.equal(vetChoice({ action: 'click', label: c.label }, real).ok, true, c.label);
  }
});
