// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The `say` provider's "not installed" hint.
 *
 * voices() returns `{ id, gender, locale }` objects now, not plain strings.
 * missingVoiceHint is the seam that used to be inlined in synthesize()'s
 * catch path — pulled out so this can be asserted without actually failing a
 * `say` invocation. The regression this guards: `installed.includes(voice)`
 * against objects is always false, and `.join(', ')` on objects renders
 * "[object Object]" instead of a usable voice name.
 *
 *   node --test compute/tts/say.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { missingVoiceHint } from './say.mjs';

const ROSTER = [
  { id: 'Samantha', gender: 'unknown', locale: 'en-US' },
  { id: 'Daniel', gender: 'unknown', locale: 'en-GB' },
  { id: 'Albert', gender: 'unknown', locale: 'en-US' },
];

test('a voice that is installed gets no hint', () => {
  assert.equal(missingVoiceHint(ROSTER, 'Samantha'), '');
});

test('a voice that is not installed gets a hint listing real ids', () => {
  const hint = missingVoiceHint(ROSTER, 'Nonexistent');
  assert.match(hint, /not installed/);
  assert.match(hint, /Samantha/);
  assert.match(hint, /Daniel/);
  assert.doesNotMatch(hint, /\[object Object\]/);
});

test('an empty roster gets no hint — nothing useful to list', () => {
  assert.equal(missingVoiceHint([], 'Samantha'), '');
});
