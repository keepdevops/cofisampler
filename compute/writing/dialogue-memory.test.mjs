// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Dialogue memory — short / mid / long-term phrasing for script + voiceover.
 *
 *   node --test compute/writing/dialogue-memory.test.mjs
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  phraseKey, createWorkingSet, noteLine, echoes, contradict,
  observePhrase, observeClaim, maybeClaim,
  recallDialogue, rememberDialogue, forgetDialogue,
  deriveDialoguePatterns, stripEchoNarration,
  PHRASE_CAP, CLAIM_CAP, AVOID_LIMIT, STOCK_BAN_LIMIT,
} from './dialogue-memory.mjs';
import { loadLearned, saveLearned, savePatternsDoc, loadPatternsDoc } from '../../data/learned-store.mjs';

let dir;
before(() => { dir = mkdtempSync(join(tmpdir(), 'cofisample-dialogue-')); });
after(() => rmSync(dir, { recursive: true, force: true }));

test('phraseKey strips decoration the same way retrieval does', () => {
  assert.equal(phraseKey('Everything lives under Projects.'), 'everything lives under projects');
  assert.equal(phraseKey('  Projects.  '), phraseKey('projects'));
});

test('echoes catches containment across beats', () => {
  const ws = createWorkingSet();
  noteLine(ws, { text: 'Ledgerly. Close your books without a spreadsheet.', kind: 'narration' });
  assert.equal(echoes(ws, 'Close your books without a spreadsheet.'), true);
  assert.equal(echoes(ws, 'Open the Projects screen.'), false);
});

test('stripEchoNarration keeps a narration that expands its own caption', () => {
  const { beats, notes } = stripEchoNarration([
    { id: 'deploy', caption: 'Deploy', narration: 'Deploy pushes the build to staging.' },
    { id: 'run', caption: 'Run report brings up Report generated for 40',
      narration: 'Run report brings up Report generated for 40 invoices.' },
  ]);
  assert.equal(beats[0].narration, 'Deploy pushes the build to staging.');
  assert.equal(beats[1].narration, 'Run report brings up Report generated for 40 invoices.');
  assert.deepEqual(notes, []);
});

test('stripEchoNarration drops a narration that only restates its own caption', () => {
  const { beats, notes } = stripEchoNarration([
    { id: 'a', caption: 'Everything lives under Projects', narration: 'Everything lives under Projects.' },
  ]);
  assert.equal(beats[0].narration, undefined);
  assert.equal(beats[0].caption, 'Everything lives under Projects');
  assert.match(notes[0], /a: narration only restates its caption/);
});

test('stripEchoNarration still drops a narration that echoes an earlier beat', () => {
  const { beats, notes } = stripEchoNarration([
    { id: 'a', caption: 'Ledgerly', narration: 'Close your books without a spreadsheet.' },
    { id: 'b', caption: 'Invoices', narration: 'Close your books without a spreadsheet.' },
    { id: 'c', caption: 'Reports', narration: 'Ledgerly, again.' },
  ]);
  assert.equal(beats[1].narration, undefined);
  assert.equal(beats[2].narration, undefined);
  assert.match(notes.join('\n'), /b: narration echoed an earlier line/);
  assert.match(notes.join('\n'), /c: narration echoed an earlier line/);
});

test('noteLine skips empty text', () => {
  const ws = createWorkingSet();
  noteLine(ws, { text: '  ', kind: 'caption' });
  assert.equal(ws.lines.length, 0);
});

test('observePhrase dedupes by key and bumps uses', () => {
  const store = { app: 'demo', phrases: {} };
  observePhrase(store, { text: 'Hello Projects', kind: 'narration', at: '2026-09-10' });
  observePhrase(store, { text: 'Hello Projects!', kind: 'narration', at: '2026-09-11' });
  const keys = Object.keys(store.phrases);
  assert.equal(keys.length, 1);
  assert.equal(store.phrases[keys[0]].uses, 2);
  assert.equal(store.phrases[keys[0]].lastUsed, '2026-09-11');
});

test('phrase cap evicts oldest lowest-use first', () => {
  const store = { app: 'demo', phrases: {} };
  for (let i = 0; i < PHRASE_CAP + 5; i++) {
    observePhrase(store, {
      text: `Line number ${i} unique`,
      kind: 'narration',
      at: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`,
      runId: `r${i}`,
    });
  }
  assert.equal(Object.keys(store.phrases).length, PHRASE_CAP);
});

test('maybeClaim requires digest token and assertive verb', () => {
  const digest = {
    buttons: ['Deploy'],
    help: [{ label: 'Deploy', text: 'Starts a swarm on this workspace' }],
  };
  assert.ok(maybeClaim('Deploy starts a swarm on this workspace', digest));
  assert.equal(maybeClaim('Next we look around.', digest), null);
  assert.equal(maybeClaim('Deploy starts a swarm', { buttons: [] }), null);
});

test('contradict finds an opposing claim softly', () => {
  const pack = { avoid: [], claims: ['Deploy starts a swarm'], stockBan: [] };
  const ws = createWorkingSet();
  const hit = contradict(ws, 'Deploy never starts anything', pack);
  assert.ok(hit?.against);
  assert.equal(contradict(ws, 'Open Projects from the sidebar', pack), null);
});

test('recallDialogue returns capped avoid, claims, stockBan', () => {
  saveLearned({
    app: 'rec',
    phrases: {
      a: { text: 'Alpha line about projects', kind: 'narration', uses: 5, lastUsed: '2026-09-10' },
      b: { text: 'Beta caption', kind: 'caption', uses: 1, lastUsed: '2026-09-01' },
    },
    claims: {
      c: { text: 'Deploy starts a swarm', source: 'help', uses: 1, lastUsed: '2026-09-10' },
    },
  }, { dir });
  savePatternsDoc({
    patterns: [],
    dialogueStock: [{ stem: 'powerful way to', apps: 3, uses: 9 }],
  }, { dir });

  const pack = recallDialogue('rec', { dir });
  assert.ok(pack.avoid.includes('Alpha line about projects'));
  assert.ok(pack.claims.includes('Deploy starts a swarm'));
  assert.ok(pack.stockBan.includes('powerful way to'));
  assert.ok(pack.avoid.length <= AVOID_LIMIT);
  assert.ok(pack.stockBan.length <= STOCK_BAN_LIMIT);
});

test('rememberDialogue persists lines and dry paths leave disk alone when empty', () => {
  const out = rememberDialogue('mem', [
    { text: 'Everything lives under Projects', kind: 'narration', beatId: '20', screen: 'Projects' },
    { text: 'Projects', kind: 'caption', beatId: '20', screen: 'Projects' },
  ], { dir, digest: { buttons: ['Projects'], headings: ['Projects'] } });
  assert.ok(out.added >= 1);
  const store = loadLearned('mem', { dir });
  assert.ok(Object.values(store.phrases).some((p) => /projects/i.test(p.text)));
});

test('forgetDialogue clears phrases and claims only', () => {
  saveLearned({
    app: 'keep-ui',
    controls: { Run: { attempts: 1 } },
    phrases: { k: { text: 'Gone soon', kind: 'narration', uses: 1, lastUsed: '2026-09-10' } },
    claims: { c: { text: 'A claim', source: 'narration', uses: 1, lastUsed: '2026-09-10' } },
  }, { dir });
  forgetDialogue('keep-ui', { dir });
  const store = loadLearned('keep-ui', { dir });
  assert.ok(store.controls.Run);
  assert.deepEqual(store.phrases, {});
  assert.deepEqual(store.claims, {});
});

test('deriveDialoguePatterns needs stems across enough apps', () => {
  const stock = deriveDialoguePatterns([
    { app: 'a', phrases: { x: { text: 'a powerful way to ship', uses: 2 } } },
    { app: 'b', phrases: { x: { text: 'the powerful way to build', uses: 2 } } },
    { app: 'c', phrases: { x: { text: 'our powerful way to scale', uses: 2 } } },
  ], { minApps: 3 });
  assert.ok(stock.some((s) => s.stem.includes('powerful way to')));
});

test('rememberDialogue surfaces bad profile names', () => {
  assert.throws(
    () => rememberDialogue('../escape', [{ text: 'hi', kind: 'narration' }], { dir }),
    /name/i,
  );
});

test('CLAIM_CAP is finite and PHRASE_CAP covers a long video', () => {
  assert.ok(PHRASE_CAP >= 200);
  assert.ok(CLAIM_CAP >= 80);
});

test('a take never counts its own lines against itself', () => {
  const name = 'take-scope';
  rememberDialogue(name, [{ text: 'Launch brings up Run log.', kind: 'narration', beatId: 'go' }], { dir, runId: 'take-1' });
  rememberDialogue(name, [{ text: 'An older script said this.', kind: 'narration', beatId: 'x' }], { dir, runId: 'take-0' });
  const same = recallDialogue(name, { dir, exceptRun: 'take-1' });
  assert.ok(!same.avoid.includes('Launch brings up Run log.'));
  assert.ok(same.avoid.includes('An older script said this.'));
  // Without a take to except, everything still counts — other scripts keep
  // their anti-repetition.
  assert.ok(recallDialogue(name, { dir }).avoid.includes('Launch brings up Run log.'));
});
