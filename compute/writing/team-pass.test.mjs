// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * One dialogue pass for one film, with fake writers — no model, no browser.
 *   node --test compute/writing/team-pass.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writePass } from './team-pass.mjs';
import { parseTeam, makeCap } from './writing-team.mjs';

const digest = { title: 'Ledgerly', headings: ['Invoices', 'Export'], lede: 'Every invoice in one view. Export to CSV.' };
const BEATS = [
  { id: '01-open', action: 'hold', caption: 'Ledgerly', chapter: 'Ledgerly' },
  { id: '20-to-1', action: 'click', caption: 'Invoices', chapter: 'Invoices', selector: '#inv' },
];
const base = { digest, digests: null, name: 'demo', budgets: { '01-open': 8, '20-to-1': 8 }, llm: {} };

/** A fake writer per model label, writing the given narration per beat. */
const fakeCompose = (byWriter, fail = new Set()) => async (o) => {
  const who = o.llm?.model || (o.writer === 'heuristic' ? 'heuristic' : 'x');
  if (fail.has(who)) throw new Error(`${who} timed out`);
  if (o.editOnly) return { beats: o.beats.map((b) => ({ ...b, narration: b.narration?.replace(' really', '') })) };
  return { beats: o.beats.map((b) => ({ ...b, narration: byWriter[who]?.[b.id] ?? b.narration })) };
};

test('every writer writes, every script is edited, and each script is kept', async () => {
  const team = parseTeam('writer=ollama:qwen,writer=ollama:llama,editor=ollama:qwen');
  const pass = await writePass({
    beats: BEATS, team, variants: 2, cap: makeCap(10), credit: {}, base,
    compose: fakeCompose({
      qwen: { '01-open': 'Ledgerly really keeps every invoice.', '20-to-1': 'Every invoice, one view.' },
      llama: { '01-open': 'Meet Ledgerly.', '20-to-1': 'Invoices, in one place.' },
    }),
  });
  assert.deepEqual(pass.scripts.map((s) => s.writer), ['qwen', 'llama']);
  assert.equal(pass.scripts[0].draft[0].narration, 'Ledgerly really keeps every invoice.');
  assert.equal(pass.scripts[0].edited[0].narration, 'Ledgerly keeps every invoice.', 'the editor ran on qwen');
  assert.equal(pass.calls, 4, '2 writes + 2 edits');
  assert.equal(Object.values(pass.credit).reduce((a, b) => a + b, 0) > 0, true);
});

test('a writer that fails sits out; the rest of the team carries on', async () => {
  const team = parseTeam('writer=ollama:qwen,writer=ollama:llama');
  const pass = await writePass({
    beats: BEATS, team, variants: 2, cap: makeCap(10), credit: {}, base,
    compose: fakeCompose({ llama: { '01-open': 'Meet Ledgerly.' } }, new Set(['qwen'])),
  });
  assert.deepEqual(pass.scripts.map((s) => s.writer), ['llama']);
  assert.match(pass.notes.join('\n'), /qwen: qwen timed out/);
});

test('every writer failing falls back to the heuristic writer, and says so', async () => {
  const team = parseTeam('writer=ollama:qwen');
  const pass = await writePass({
    beats: BEATS, team, variants: 1, cap: makeCap(10), credit: {}, base,
    compose: fakeCompose({ heuristic: { '01-open': 'Ledgerly.' } }, new Set(['qwen'])),
  });
  assert.deepEqual(pass.scripts.map((s) => s.writer), ['heuristic']);
  assert.match(pass.notes.join('\n'), /every writer failed — heuristic fallback/);
});

test('the cap is never exceeded, and a capped pass says dialogue is frozen', async () => {
  const team = parseTeam('writer=ollama:qwen,writer=ollama:llama,editor=ollama:qwen');
  const cap = makeCap(1);
  const pass = await writePass({
    beats: BEATS, team, variants: 2, cap, credit: {}, base,
    compose: fakeCompose({ qwen: { '01-open': 'Ledgerly keeps every invoice.' } }),
  });
  assert.equal(cap.used, 1);
  assert.equal(pass.frozen, true);
  assert.match(pass.notes.join('\n'), /narration cap reached \(1\/1\) — dialogue frozen/);
});

test('a claim no screen supports never ships: the checker flags it, a grounded line replaces it', async () => {
  // Both lines mention invoices (grounded), so ranking may pick either; the
  // checker flags only the "ten hours" claim. Whichever was chosen, it must
  // not be the one that ships.
  const team = parseTeam('writer=ollama:qwen,writer=ollama:llama,checker=ollama:qwen');
  const pass = await writePass({
    beats: BEATS, team, variants: 2, cap: makeCap(10), credit: {}, base,
    compose: fakeCompose({
      qwen: { '20-to-1': 'Every invoice saves you ten hours.' },
      llama: { '20-to-1': 'Every invoice in one view.' },
    }),
    check: async (m, lines) => lines.filter((l) => /hours/.test(l.text)).map((l) => l.id),
  });
  assert.equal(pass.beats.find((b) => b.id === '20-to-1').narration, 'Every invoice in one view.');
  assert.ok(pass.struck.every((x) => /hours/.test(x.text)));
});

test('a selector-like or unknown-beat line never reaches the script', async () => {
  // applyScript's whitelist and the ranker's refusal (rankBeats drops a line
  // when every candidate is refused, and the caption is spoken instead): a bad
  // generation can write a poor line but never a broken beat.
  const team = parseTeam('writer=ollama:qwen');
  const pass = await writePass({
    beats: BEATS, team, variants: 1, cap: makeCap(10), credit: {}, base,
    // A selector shape the ranker's SELECTORISH rule recognises (compute/script/rank.mjs).
    compose: async (o) => ({ beats: o.beats.map((b) => ({ ...b, narration: b.id === '20-to-1' ? 'div.cf-screen > button:nth-child(2)' : b.narration })) }),
  });
  assert.notEqual(pass.beats.find((b) => b.id === '20-to-1').narration, 'div.cf-screen > button:nth-child(2)');
  assert.equal(pass.beats.length, BEATS.length);
});

// ── final-review fixes ──────────────────────────────────────────────────────

test('a film past the cap still gets heuristic dialogue, and the run says it is frozen', async () => {
  // The cap froze the pass before any script, and the film then shipped with
  // no dialogue at all — the cut is made with no writer.
  const team = parseTeam('writer=ollama:qwen');
  const pass = await writePass({
    beats: BEATS, team, variants: 1, cap: makeCap(0), credit: {}, base,
    compose: fakeCompose({ heuristic: { '01-open': 'Ledgerly.' } }),
  });
  assert.equal(pass.frozen, true);
  assert.deepEqual(pass.scripts.map((s) => s.writer), ['heuristic']);
  assert.equal(pass.beats.find((b) => b.id === '01-open').narration, 'Ledgerly.');
});

test('a heuristic team member costs nothing from the cap — it calls no model', async () => {
  const team = parseTeam('writer=heuristic');
  const cap = makeCap(1);
  await writePass({ beats: BEATS, team, variants: 1, cap, credit: {}, base, compose: fakeCompose({}) });
  assert.equal(cap.used, 0);
});

test('the grounding fallback never swaps in a line the ranker refuses', async () => {
  // A selector-shaped alternative that also names an on-screen word is
  // "grounded" by word match; it must still never be spoken.
  const team = parseTeam('writer=ollama:qwen,writer=ollama:llama');
  const pass = await writePass({
    beats: BEATS, team, variants: 2, cap: makeCap(10), credit: {}, base,
    compose: fakeCompose({
      qwen: { '20-to-1': 'Nice and quick.' },
      llama: { '20-to-1': 'div.cf-screen > button:nth-child(2) Invoices' },
    }),
  });
  assert.doesNotMatch(String(pass.beats.find((b) => b.id === '20-to-1').narration), /nth-child/);
});
