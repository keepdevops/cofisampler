/**
 * The voice roster is what the wizard's picker offers, so the property under
 * test is not "these are the voices" — it is that asking never throws and never
 * invents. A provider that cannot enumerate must answer [], because the picker
 * reads [] as "type a name" and a thrown error as a broken engine.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { voicesFor, voiceReport, PROVIDER_NAMES } from './index.mjs';
import * as cloud from './cloud.mjs';
import * as local from './local.mjs';

test('a provider with no voices() lists nothing rather than throwing', () => {
  assert.deepEqual(voicesFor({ name: 'nameless' }), []);
  assert.deepEqual(voicesFor(undefined), []);
});

test('a provider whose voices() throws is reported empty, not fatal', () => {
  const broken = { name: 'broken', voices() { throw new Error('no roster'); } };
  assert.deepEqual(voicesFor(broken), []);
});

test('cloud names OpenAI voices only when that is the key in play', () => {
  const saved = { o: process.env.OPENAI_API_KEY, e: process.env.ELEVENLABS_API_KEY };
  try {
    delete process.env.ELEVENLABS_API_KEY;
    process.env.OPENAI_API_KEY = 'sk-test';
    assert.ok(cloud.voices().includes('alloy'));
    // ElevenLabs ids belong to an account, so there is nothing honest to list.
    process.env.ELEVENLABS_API_KEY = 'el-test';
    assert.deepEqual(cloud.voices(), []);
  } finally {
    if (saved.o === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = saved.o;
    if (saved.e === undefined) delete process.env.ELEVENLABS_API_KEY; else process.env.ELEVENLABS_API_KEY = saved.e;
  }
});

test('a command-template engine admits it cannot list, and does not guess', () => {
  assert.deepEqual(local.voices({ command: 'piper -m {model} -f {out}' }), []);
  assert.deepEqual(local.voices({ voices: '/nonexistent/voices-v1.0.bin' }), []);
});

test('the report covers every provider and carries a reason when unusable', () => {
  const report = voiceReport({});
  assert.deepEqual(report.map((r) => r.name), PROVIDER_NAMES);
  for (const r of report) {
    assert.equal(typeof r.available, 'boolean');
    assert.ok(Array.isArray(r.voices));
    // Either it can be used, or it says what to do about it — never neither.
    assert.ok(r.available ? r.reason === null : typeof r.reason === 'string' && r.reason.length > 0);
  }
});
