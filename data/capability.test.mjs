// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  parseLabel, fromNavigation, fromEffect, capabilitiesFromTake, mergeCapabilities, rememberCapabilities,
} from './capability.mjs';
import { loadLearned } from './learned-store.mjs';

const RUN = '2026-09-30T10:00:00.000Z';

test('a press label splits by position: verb, modifiers, head noun', () => {
  assert.deepEqual(parseLabel('🚀 Launch Agent Swarm', { press: true }),
    { verb: 'launch', noun: 'swarm', modifiers: ['agent'], object: 'Agent Swarm' });
  assert.deepEqual(parseLabel('+ Add Advanced Agent', { press: true }),
    { verb: 'add', noun: 'agent', modifiers: ['advanced'], object: 'Advanced Agent' });
});

test('numbers are not nouns; a one-word press has a verb and no noun', () => {
  assert.equal(parseLabel('Open Agent 3', { press: true }).noun, 'agent');
  assert.deepEqual(parseLabel('Launch', { press: true }),
    { verb: 'launch', noun: null, modifiers: [], object: '' });
});

test('a navigation label has no verb in it — every word is the thing', () => {
  assert.deepEqual(parseLabel('Reflective Loop'),
    { verb: 'open', noun: 'loop', modifiers: ['reflective'], object: 'Reflective Loop' });
});

test('a navigation capability is "open <label>" where it was pressed', () => {
  const c = fromNavigation({ name: 'Runs', text: 'Runs', from: 'Home', effect: { url: { from: '/', to: '/runs' } } }, RUN);
  assert.equal(c.verb, 'open');
  assert.equal(c.noun, 'runs');
  assert.equal(c.object, 'Runs');
  assert.equal(c.where, 'Home');
  assert.equal(c.source, 'explore');
  assert.equal(c.lastSeen, '2026-09-30');
});

test('a take capability comes from the press label and its chapter', () => {
  const c = fromEffect({ id: 'go', action: 'click', label: '🚀 Launch Agent Swarm', chapter: 'Graph', needs: 'to-2' },
    { appeared: { headings: ['Run log'] } }, RUN);
  assert.equal(c.verb, 'launch');
  assert.equal(c.noun, 'swarm');
  assert.deepEqual(c.modifiers, ['agent']);
  assert.equal(c.where, 'Graph');
  assert.equal(c.needs, 'to-2');
  assert.deepEqual(c.evidence, { beatId: 'go', screen: 'Graph', run: RUN });
});

test('a label with no words makes no capability', () => {
  assert.equal(fromEffect({ id: 'x', action: 'click', label: '🗑' }, null, RUN), null);
});

test('capabilitiesFromTake skips errors and carries chapters forward', () => {
  const beats = [{ id: 'a', chapter: 'Graph', action: 'hold' }, { id: 'b', action: 'click', label: 'Launch' }];
  const fx = { run: RUN, beats: { b: { effect: null, digest: {} }, a: { error: 'x' } } };
  const out = capabilitiesFromTake(beats, fx);
  assert.equal(out.length, 1);
  assert.equal(out[0].where, 'Graph');
});

test('same verb and noun merge across modifiers; a different noun does not', () => {
  const merged = mergeCapabilities({}, [
    fromEffect({ id: 'a', action: 'click', label: 'Launch Swarm', chapter: 'G' }, null, RUN),
    fromEffect({ id: 'b', action: 'click', label: 'Launch Agent Swarm', chapter: 'G' }, null, RUN),
    fromEffect({ id: 'c', action: 'click', label: 'Export CSV', chapter: 'G' }, null, RUN),
    fromEffect({ id: 'd', action: 'click', label: 'Export PDF', chapter: 'G' }, null, RUN),
    fromEffect({ id: 'e', action: 'click', label: 'Open Agent 3', chapter: 'G' }, null, RUN),
    fromEffect({ id: 'f', action: 'click', label: 'Open Agent 4', chapter: 'G' }, null, RUN),
  ]);
  const byId = Object.fromEntries(Object.values(merged).map((c) => [c.id, c]));
  assert.deepEqual(Object.keys(byId).sort(),
    ['g|export|csv', 'g|export|pdf', 'g|launch|swarm', 'g|open|agent']);
  assert.deepEqual(byId['g|launch|swarm'].variants, ['agent']);
  assert.equal(byId['g|open|agent'].seen, 2);
});

test('merge bumps seen and keeps the newer non-null effect', () => {
  const a = fromEffect({ id: 'b', action: 'click', label: 'Launch', chapter: 'G' }, { text: ['one'] }, RUN);
  const b = fromEffect({ id: 'b', action: 'click', label: 'Launch', chapter: 'G' }, null, '2026-10-01T00:00:00.000Z');
  const merged = mergeCapabilities(mergeCapabilities({}, [a]), [b]);
  const only = Object.values(merged);
  assert.equal(only.length, 1);
  assert.equal(only[0].seen, 2);
  assert.deepEqual(only[0].effect, { text: ['one'] });
  assert.equal(only[0].lastSeen, '2026-10-01');
});

test('rememberCapabilities persists into the learned store', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cap-'));
  try {
    rememberCapabilities('app', [fromEffect({ id: 'b', action: 'click', label: 'Launch', chapter: 'G' }, null, RUN)], { dir });
    assert.equal(Object.keys(loadLearned('app', { dir }).capabilities).length, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('typed text never becomes a capability — it can be a password', () => {
  const beats = [{ id: 'pw', action: 'type', text: 'hunter2 secret', chapter: 'Login' }];
  const fx = { run: RUN, beats: { pw: { effect: { appeared: { headings: ['Welcome'] } }, digest: {} } } };
  assert.deepEqual(capabilitiesFromTake(beats, fx), []);
  assert.equal(fromEffect(beats[0], fx.beats.pw.effect, RUN), null);
});

test('only presses become capabilities; awaitResult and waits do not', () => {
  const beats = [
    { id: 'a', action: 'click', label: 'Run report', chapter: 'R' },
    { id: 'b', action: 'awaitResult', label: 'Wait for report' },
    { id: 'c', action: 'selectOption', label: 'Choose Region' },
  ];
  const fx = { run: RUN, beats: { a: { effect: null }, b: { effect: null }, c: { effect: null } } };
  assert.deepEqual(capabilitiesFromTake(beats, fx).map((c) => c.evidence.beatId), ['a', 'c']);
});

test('count badges and punctuation are not part of a noun', () => {
  assert.equal(parseLabel('Inbox (12)').noun, 'inbox');
  assert.equal(parseLabel('Launch Swarm!', { press: true }).noun, 'swarm');
  const merged = mergeCapabilities({}, [
    fromEffect({ id: 'a', action: 'click', label: 'Open Inbox (3)', chapter: 'G' }, null, RUN),
    fromEffect({ id: 'b', action: 'click', label: 'Open Inbox (4)', chapter: 'G' }, null, RUN),
  ]);
  assert.deepEqual(Object.keys(merged), ['g|open|inbox']);
  assert.equal(merged['g|open|inbox'].seen, 2);
});
