// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TONES, toneBrief, styleFor } from './tones.mjs';
import { SYSTEM } from './cloud.mjs';

// Named sales pitches for the writer, so a person picks "benefit" instead of
// composing a brief. A name expands to the brief; anything else in
// narration.style is a brief already. --tone wins over the profile for one run.

// ── refusals ────────────────────────────────────────────────────────────────

test('an unknown tone is refused, naming the ones that exist', () => {
  assert.throws(() => toneBrief('salesy'), (err) => {
    for (const name of Object.keys(TONES)) assert.match(err.message, new RegExp(name));
    return /tone/.test(err.message);
  });
});

test('no preset loosens the writer\'s rules', () => {
  // A pitch is a voice. Every preset is held to rule 1 (evidence) and the
  // banned words by the same SYSTEM prompt; none may ask for what it forbids.
  for (const [name, brief] of Object.entries(TONES)) {
    assert.ok(brief.length <= 400, `${name} fits the narration.style limit`);
    for (const w of ['unleash', 'seamless', 'revolutionize', 'game-changing', 'empower']) {
      assert.doesNotMatch(brief, new RegExp(w, 'i'), `${name} asks for "${w}"`);
    }
  }
  assert.match(SYSTEM, /never from what such products/);
});

// ── the happy path ──────────────────────────────────────────────────────────

test('the four pitches exist and say what they are for', () => {
  assert.deepEqual(Object.keys(TONES).sort(), ['benefit', 'dry', 'problem', 'punchy']);
  assert.match(TONES.benefit, /benefit/i);
  assert.match(TONES.problem, /problem/i);
});

test('narration.style may name a pitch, or be a brief of its own', () => {
  assert.equal(styleFor({ style: 'benefit' }), TONES.benefit);
  assert.equal(styleFor({ style: 'Warm and plain.' }), 'Warm and plain.');
  assert.equal(styleFor({}), null);
});

test('--tone wins over the profile for one run', () => {
  assert.equal(styleFor({ style: 'Warm and plain.' }, 'problem'), TONES.problem);
});
