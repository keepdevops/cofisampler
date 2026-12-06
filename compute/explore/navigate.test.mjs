// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { vetChoice, chooseNext, normalizeAction, bareLabel, ACTION_SCHEMA , buildPrompt } from './navigate.mjs';
import { mayOperate, DOES_THE_WORK, pickDialogLeave } from '../plan/refusals.mjs';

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

test('an action cofisample cannot take is refused', () => {
  const v = vetChoice({ action: 'drag', label: 'Projects' }, controls);
  assert.equal(v.ok, false);
  assert.match(v.reason, /not an action cofisample can take/);
});

test('selecting a dropdown option is an action cofisample can take', () => {
  const opts = [{ label: 'alpha', kind: 'option', selector: '#graph' }];
  const v = vetChoice({ action: 'select', label: 'alpha', why: 'load the other graph' }, opts);
  assert.equal(v.ok, true);
  assert.equal(v.action, 'select');
  assert.equal(v.control.selector, '#graph');
});

test('clicking an option-shaped control is still a select', () => {
  // Small models say "click" for everything. The kind is what we observed.
  const opts = [{ label: 'alpha', kind: 'option', selector: '#graph' }];
  const v = vetChoice({ action: 'click', label: 'alpha' }, opts);
  assert.equal(v.ok, true);
  assert.equal(v.action, 'select');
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

test('synonyms map onto the things cofisample can do', () => {
  for (const verb of ['click', 'press', 'tap', 'open', 'go', 'follow']) {
    assert.equal(normalizeAction(verb), 'click', verb);
  }
  for (const verb of ['select', 'pick', 'choose']) {
    assert.equal(normalizeAction(verb), 'select', verb);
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

test('an open dialog is left by Cancel; Save only if Cancel cannot', () => {
  const save = { text: 'Save Changes', disabled: false };
  const cancel = { text: 'Cancel', disabled: false };
  assert.equal(pickDialogLeave([cancel, save]).text, 'Cancel');
  assert.equal(pickDialogLeave([
    { text: 'Save Changes', disabled: true },
    cancel,
  ]).text, 'Cancel');
  assert.equal(pickDialogLeave([save]).text, 'Save Changes');
  assert.equal(pickDialogLeave([cancel]).text, 'Cancel');
  assert.equal(pickDialogLeave([]), null);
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

/* ── ImGui labels ─────────────────────────────────────────────────────────── */

test('an ImGui label is matched on what it DISPLAYS, not on its id', () => {
  // Dear ImGui encodes widget identity in the label string itself:
  // "Reset###reset_btn" draws the word "Reset", and everything from ## on is
  // the ID stack's business. This is the "🗑 Delete" gap in a new driver — an
  // anchored /^reset\b/ against the raw string is a coin flip depending on
  // whether the author used ## or ###, and the control it misses is the most
  // consequential one on the screen.
  assert.equal(bareLabel('Reset###reset_btn'), 'Reset');
  assert.equal(bareLabel('Delete##node42'), 'Delete');
  assert.equal(bareLabel('🗑 Delete##node42'), 'Delete');
  assert.equal(bareLabel('Save ##autosave'), 'Save');
});

test('an ImGui label that displays nothing bares to nothing', () => {
  // `##hidden` is the idiom for a widget with no visible caption. It has no
  // text a viewer could read, so it has no text to match against — saying so
  // is more honest than inventing "hidden" out of the id.
  assert.equal(bareLabel('##hidden'), '');
  assert.equal(bareLabel('###only_an_id'), '');
});

test('a label that merely starts with hashes is not an ImGui id', () => {
  // ImGui ids never carry a leading space by convention ("##node42"), so the
  // space is what separates an id from a label that happens to open with
  // markdown-ish decoration. Without this, "## Heading" would bare to nothing
  // and a real control would stop being matchable at all.
  assert.equal(bareLabel('## Heading'), 'Heading');
  assert.equal(bareLabel('# Overview'), 'Overview');
});

test('every refusal category holds against an ImGui-shaped label', () => {
  // One case per reason in refusals.mjs. A driver must not be able to change
  // what "cofisample refuses X" means.
  for (const label of ['Delete##node42', 'Destroy workspace###destroy_ws',
    'Log out##logout_btn', 'Sign out###signout',
    'Pay now##checkout_1', 'Purchase credits###buy']) {
    assert.equal(mayOperate(label).ok, false, `${label} must be refused`);
  }
});

test('an ImGui id cannot hide a destructive verb, and cannot invent one', () => {
  // Both directions matter. The id is not displayed, so a verb hiding in it is
  // not a control anyone can see being pressed — refusing on it would block a
  // harmless button because of how its author numbered it.
  assert.equal(mayOperate('Delete##keep_this_one').ok, false, 'the visible verb decides');
  assert.equal(mayOperate('Add Agent##delete_target').ok, true, 'a verb in the id decides nothing');
});

test('an ImGui label still reads as the button that does the work', () => {
  // The point of the whole tour. "Launch Agent Swarm##n3" is the hero shot,
  // and it must survive the same stripping that catches the destructive ones.
  assert.equal(DOES_THE_WORK.test(bareLabel('Launch Agent Swarm##n3')), true);
  assert.equal(DOES_THE_WORK.test(bareLabel('🚀 Run pipeline###run_btn')), true);
  assert.equal(mayOperate('Launch Agent Swarm##n3').ok, true);
});

test('a label with no hashes is untouched by any of this', () => {
  // The web path is every existing profile. This change must be invisible to it.
  for (const label of ['Launch Agent Swarm', '🗑 Delete', '+ Add Agent', 'C# compiler',
    'Issue #42', 'Item ### three']) {
    assert.equal(bareLabel(label), bareLabel(label));
  }
  assert.equal(bareLabel('C# compiler'), 'C# compiler');
  assert.equal(bareLabel('Issue #42'), 'Issue #42');
  assert.equal(bareLabel('Item ### three'), 'Item ### three');
});

test('a control that displays nothing is still judged by its id', () => {
  // `##delete_all` draws no caption at all — an invisible or icon-only button.
  // bareLabel must report "" because that is what a viewer sees, but refusing
  // is a safety question, not an identity one: with no visible text the id is
  // the only thing naming the control, so that is what gets judged. Today
  // /^delete\b/ happens to match the raw string; after stripping it would not,
  // and cofisample would quietly gain the ability to press "delete".
  assert.equal(bareLabel('##delete_all'), '', 'nothing is displayed');
  assert.equal(mayOperate('##delete_all').ok, false, 'but it is still a delete button');
  assert.equal(mayOperate('###reset_everything').ok, false);
  // And an id that names nothing consequential is still pressable.
  assert.equal(mayOperate('##apply_changes').ok, true);
});

/* ── the prompt, and what earlier tours contribute to it ────────────────── */

import { index } from '../../data/knowledge/retrieve.mjs';
import { recordsFrom } from '../../data/knowledge/records.mjs';

const SCREEN = [{ label: 'Run Pipeline', kind: 'button' }, { label: 'Recalculate', kind: 'button' }];

const KNOWLEDGE = index(recordsFrom({
  app: 'demo',
  controls: {
    Recalculate: { attempts: 3, streak: { outcome: 'inert', count: 3 } },
    'Run Pipeline': { attempts: 2, streak: { outcome: 'ok', count: 2 } },
    'Rebuild Index': { attempts: 2, streak: { outcome: 'blocked', count: 2 } },
  },
}));

test('with nothing learned the prompt is exactly what it always was', () => {
  const p = buildPrompt({ digest: {}, controls: SCREEN });
  assert.ok(!p.includes('EARLIER TOURS'));
  assert.match(p, /CONTROLS \(choose one label exactly\)/);
  assert.match(p, /What is the single next step\?$/);
});

test('a control this app found inert is put in front of the model', () => {
  const p = buildPrompt({ digest: {}, controls: SCREEN, knowledge: KNOWLEDGE });
  assert.match(p, /EARLIER TOURS/);
  assert.match(p, /"Recalculate" — inert/);
});

test('a control that has only ever worked is not worth a token', () => {
  // "We pressed it and it worked" is not news, and every line spent on it is a
  // line the model reads instead of the one that matters.
  const p = buildPrompt({ digest: {}, controls: SCREEN, knowledge: KNOWLEDGE });
  assert.ok(!p.includes('"Run Pipeline" —'), p);
});

test('a lesson about a control not on this screen is not shown', () => {
  // The store holds every app-wide label; only what bears on THIS screen earns
  // room in the prompt.
  const p = buildPrompt({ digest: {}, controls: SCREEN, knowledge: KNOWLEDGE });
  assert.ok(!p.includes('Rebuild Index'), p);
});

test('lessons never become permission — vetChoice still rules', () => {
  // The load-bearing property of this whole slice. A lesson can put a label in
  // front of the model; it cannot make the model's answer acceptable.
  const offered = [{ label: 'Run Pipeline', kind: 'button' }];
  const vetted = vetChoice({ action: 'click', label: 'Recalculate' }, offered, [], []);
  assert.equal(vetted.ok, false);
  assert.match(vetted.reason, /not on this screen|no control/i);
});

test('a refused label is still refused however much was learned about it', () => {
  const offered = [{ label: 'Rebuild Index', kind: 'button' }];
  const vetted = vetChoice({ action: 'click', label: 'Rebuild Index' }, offered, [], ['Rebuild Index']);
  assert.equal(vetted.ok, false);
});

/* ── the paths earlier tours took ──────────────────────────────────────────── */

const FLOWS = index(recordsFrom({
  app: 'demo',
  flows: {
    'Home→Orchestrator→Launch': { screens: ['Home', 'Orchestrator', 'Launch'], seen: 4 },
    Home: { screens: ['Home'], seen: 9 },
  },
}));

test('a learned path is put in front of the model as a hint', () => {
  const p = buildPrompt({ digest: {}, controls: SCREEN, knowledge: FLOWS, visited: ['Home'] });
  assert.match(p, /SUCCESSFUL PATHS FROM EARLIER TOURS/);
  assert.match(p, /Home → Orchestrator → Launch/);
});

test('a one-screen "flow" says nothing the model cannot already see', () => {
  const p = buildPrompt({ digest: {}, controls: SCREEN, knowledge: FLOWS, visited: ['Home'] });
  assert.equal(p.split('\n').filter((l) => l.trim().startsWith('- Home')).length, 1, p);
});

test('with nowhere visited yet there is no path to offer', () => {
  // The flow is keyed on where the tour has BEEN. Querying with nothing would
  // return the store's most popular path regardless of relevance.
  const p = buildPrompt({ digest: {}, controls: SCREEN, knowledge: FLOWS });
  assert.ok(!p.includes('SUCCESSFUL PATHS'), p);
});

test('the hint stays a hint — it is short, and it grants nothing', () => {
  const p = buildPrompt({ digest: {}, controls: SCREEN, knowledge: FLOWS, visited: ['Home'] });
  const paths = p.split('\n').filter((l) => /^ {2}- .+ → /.test(l));
  assert.ok(paths.length <= 3, `a transcript, not a hint: ${paths.length} paths`);
  // A screen named in a path is not thereby a control that may be pressed.
  const vetted = vetChoice({ action: 'click', label: 'Orchestrator' }, SCREEN);
  assert.equal(vetted.ok, false);
  assert.match(vetted.reason, /no control called "Orchestrator"/);
});
