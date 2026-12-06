// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { write, SYSTEM } from './cloud.mjs';
import { composeScript } from '../../ui/cli/script-command.mjs';
import { loadProfile } from '../../data/profile.mjs';

// `narration.style` — the profile author's brief for HOW the narration sounds.
// The writer's prompt said only what not to do ("Write plainly", no
// "seamless"), and a local 7B given only prohibitions wrote "View real-time
// cache usage." for every beat. The brief is a voice, never a licence: it
// cannot loosen what a line may claim.

const STYLE = 'a developer showing a teammate what their local swarm can do; dry, confident, specific';

const plan = [{ id: '01-open', action: 'hold', chapter: 'Home' }];
const fake = () => {
  const seen = [];
  return {
    seen,
    engine: { name: 'fake', complete: async (o) => { seen.push(o); return { lines: [] }; } },
  };
};

function profileWith(narration) {
  const dir = mkdtempSync(join(tmpdir(), 'style-'));
  writeFileSync(join(dir, 'beats.json'), JSON.stringify({ video: { url: 'http://app.test/' }, beats: [{ id: '01-open', action: 'hold', caption: 'Hi' }] }));
  writeFileSync(join(dir, 'profile.mjs'),
    `export default { name: 'p', beats: './beats.json', narration: ${JSON.stringify(narration)} };`);
  return dir;
}

// ── refusals ────────────────────────────────────────────────────────────────

test('a style that is not a string stops the profile loading, naming the field', async () => {
  const dir = profileWith({ enabled: true, style: 42 });
  try {
    await assert.rejects(loadProfile(dir), /narration\.style/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a style long enough to be a second prompt is refused at load, naming the limit', async () => {
  // A brief is a sentence or two. Four hundred characters of instructions is
  // a rewrite of the system prompt, sent into every request.
  const dir = profileWith({ enabled: true, style: 'x'.repeat(401) });
  try {
    await assert.rejects(loadProfile(dir), /narration\.style.*400/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the voice brief cannot loosen what a line may claim', () => {
  // The model is told the order of authority, not just handed a brief.
  assert.match(SYSTEM, /VOICE/);
  assert.match(SYSTEM, /never what (?:a line|it) claims?/i);
  assert.match(SYSTEM, /revolutionize/, 'the banned words stay banned');
});

test('no style, no VOICE section — the prompt is unchanged', async () => {
  const { engine, seen } = fake();
  await write({ engine, plan, name: 'Cofi' });
  assert.equal(/VOICE/.test(seen[0].prompt), false);
});

// ── the happy path ──────────────────────────────────────────────────────────

test('the brief reaches the prompt, labelled as the voice to write in', async () => {
  const { engine, seen } = fake();
  await write({ engine, plan, name: 'Cofi', style: STYLE });
  assert.match(seen[0].prompt, /VOICE[^\n]*\n.*dry, confident, specific/);
});

test('composeScript hands the profile style to whichever writer runs', async () => {
  let got;
  const writer = { name: 'spy', write: async (ctx) => { got = ctx; return { lines: [] }; } };
  await composeScript({
    digest: { title: 'Cofi', headings: ['Choose Coordinator'], lede: 'It defines how agents collaborate.' },
    beats: [{ id: '01-open', action: 'hold', caption: 'Cofi' }],
    writer, style: STYLE, log: () => {},
  });
  assert.equal(got?.style, STYLE);
});

test('a voice may ask for feature → benefit, but the benefit must come from the evidence', () => {
  // Rule 5 banned a marketing voice outright, so a brief asking for "feature →
  // benefit" changed nothing: the 14B wrote "Edit agent settings to reduce
  // memory usage." under a punchy brief and a dry one alike.
  assert.doesNotMatch(SYSTEM, /No second person plural marketing voice/);
  assert.match(SYSTEM, /benefit/i);
  assert.match(SYSTEM, /benefit[^.]*EVIDENCE|EVIDENCE[^.]*benefit/i, 'a benefit is tied to the evidence');
  assert.match(SYSTEM, /never from what (?:such|similar) products/i);
  for (const w of ['unleash', 'seamless', 'revolutionize', 'game-changing', 'empower']) {
    assert.match(SYSTEM, new RegExp(w), `"${w}" stays banned`);
  }
});
