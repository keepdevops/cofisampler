// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TONES, EXAMPLES, exampleFor } from './tones.mjs';
import { write } from './cloud.mjs';
import { scoreLine } from './rank.mjs';
import { composeScript } from '../../ui/cli/script-command.mjs';
import { LENT_CAP } from '../plan/word-budget.mjs';

// One example line per pitch. With the room fixed (28 words lent to a press
// before a silent wait), Qwen2.5-14B under `--tone benefit` still wrote seven:
// "Launch the agent swarm to start processing." A model that size copies the
// SHAPE of an example far more reliably than it follows "feature then
// benefit" — and copies its WORDS just as readily, which is the refusal below.

// ── refusals ────────────────────────────────────────────────────────────────

test('a line that copies its example is refused', () => {
  const example = EXAMPLES.benefit;
  const copied = example.split(/\s+/).slice(0, 6).join(' ');
  assert.equal(scoreLine('narration', copied, { evidence: new Set(), example }).refused, true, copied);
});

test('examples are generic UI English — no one application\'s nouns, no banned words', () => {
  // Same rule as VIEW_ONLY in refusals.mjs: one product's vocabulary in a
  // general rule grants nothing on the next one, and leaks into its script.
  for (const [name, line] of Object.entries(EXAMPLES)) {
    assert.doesNotMatch(line, /\b(agents?|swarm|coordinator|orchestrator|cofiswarm|LLM)\b/i, name);
    for (const w of ['unleash', 'seamless', 'revolutionize', 'game-changing', 'empower']) {
      assert.doesNotMatch(line, new RegExp(w, 'i'), `${name}: ${w}`);
    }
  }
});

test('every example fits the room a line may borrow', () => {
  for (const [name, line] of Object.entries(EXAMPLES)) {
    assert.ok(line.split(/\s+/).length <= LENT_CAP, name);
  }
});

// ── the happy path ──────────────────────────────────────────────────────────

test('every pitch has an example', () => {
  assert.deepEqual(Object.keys(EXAMPLES).sort(), Object.keys(TONES).sort());
});

test('a named pitch sends its example to the writer, labelled as shape only', async () => {
  const seen = [];
  const engine = { name: 'fake', complete: async (o) => { seen.push(o); return { lines: [] }; } };
  await write({ engine, plan: [{ id: 'a', action: 'hold' }], name: 'X', style: TONES.benefit, example: EXAMPLES.benefit });
  assert.ok(seen[0].prompt.includes(EXAMPLES.benefit));
  assert.match(seen[0].prompt, /shape, not (?:its|the) words/i);
});

test('a brief of your own has no example to send', () => {
  assert.equal(exampleFor('Warm and plain.'), null);
  assert.equal(exampleFor(TONES.problem), EXAMPLES.problem);
});

test('composeScript hands the pitch\'s example to the writer', async () => {
  let got;
  const writer = { name: 'spy', write: async (ctx) => { got = ctx; return { lines: [] }; } };
  await composeScript({
    digest: { title: 'X', headings: ['Home'], lede: 'Run reports.' },
    beats: [{ id: 'a', action: 'hold', caption: 'X' }],
    writer, style: TONES.punchy, log: () => {},
  });
  assert.equal(got?.example, EXAMPLES.punchy);
});
