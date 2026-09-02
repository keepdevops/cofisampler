/**
 * Turning /api/voices' roster into options for the provider/voice pickers.
 *
 * The two cases that must never look alike: a provider that is not installed
 * (disabled, with the fix in the label) and a provider that IS installed but
 * cannot enumerate its own roster (enabled, but asking for a typed name).
 * voiceReport conflates neither, and this must not either.
 *
 *   node --test web/voice-picker.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { voiceOptions } from './voice-picker.js';

test('an unavailable provider is offered but marked, with its reason', () => {
  const out = voiceOptions({ providers: [
    { name: 'local', available: false, reason: 'pip install kokoro-onnx', voices: [] },
    { name: 'say', available: true, reason: '', voices: ['Daniel'] },
  ] });
  const local = out.find((o) => o.value === 'local');
  assert.equal(local.disabled, true);
  assert.match(local.label, /kokoro-onnx/);
});

test('an available engine that lists no voices asks for a typed name', () => {
  // voicesFor returns [] for an engine that cannot enumerate — ElevenLabs ids,
  // for one. That is "type a name", never "this engine has no voices".
  const out = voiceOptions({ providers: [{ name: 'cloud', available: true, reason: '', voices: [] }] });
  assert.equal(out.find((o) => o.value === 'cloud').freeText, true);
});

test('an engine that lists a roster is not free-text and keeps its voices', () => {
  const out = voiceOptions({ providers: [
    { name: 'say', available: true, reason: '', voices: ['Daniel', 'Samantha'] },
  ] });
  const say = out.find((o) => o.value === 'say');
  assert.equal(say.disabled, false);
  assert.equal(say.freeText, false);
  assert.deepEqual(say.voices, ['Daniel', 'Samantha']);
});

test('a missing report is an empty picker, not a throw', () => {
  assert.deepEqual(voiceOptions({}), []);
  assert.deepEqual(voiceOptions(undefined), []);
});
