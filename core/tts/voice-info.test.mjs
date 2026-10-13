// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kokoroVoiceInfo, sayVoiceLine } from './voice-info.mjs';

test('every Kokoro prefix on this machine maps to a gender', () => {
  // The 17 prefixes actually present in voices-v1.0.bin. The second character
  // is the gender; the first is the language.
  const cases = {
    af_heart: ['female', 'en-US'], am_michael: ['male', 'en-US'],
    bf_alice: ['female', 'en-GB'], bm_george: ['male', 'en-GB'],
    ef_dora: ['female', 'es'], em_alex: ['male', 'es'],
    ff_siwis: ['female', 'fr-FR'],
    hf_alpha: ['female', 'hi'], hm_omega: ['male', 'hi'],
    if_sara: ['female', 'it'], im_nicola: ['male', 'it'],
    jf_alpha: ['female', 'ja'], jm_kumo: ['male', 'ja'],
    pf_dora: ['female', 'pt-BR'], pm_alex: ['male', 'pt-BR'],
    zf_xiaobei: ['female', 'zh'], zm_yunjian: ['male', 'zh'],
  };
  for (const [id, [gender, locale]] of Object.entries(cases)) {
    assert.deepEqual(kokoroVoiceInfo(id), { id, gender, locale }, id);
  }
});

test('an id matching no pattern is still listed, as unknown', () => {
  // A future Kokoro release with a new prefix must stay SELECTABLE. Dropping
  // it would make a voice that exists impossible to choose, which is worse
  // than not knowing its gender.
  assert.deepEqual(kokoroVoiceInfo('qq_newvoice'),
    { id: 'qq_newvoice', gender: 'unknown', locale: null });
  assert.deepEqual(kokoroVoiceInfo('nounderscore'),
    { id: 'nounderscore', gender: 'unknown', locale: null });
});

test('locale is BCP-47 with a hyphen, never an underscore', () => {
  assert.equal(kokoroVoiceInfo('af_heart').locale, 'en-US');
  assert.equal(sayVoiceLine('Albert              en_US    # Hello!').locale, 'en-US');
});

test('a say line yields a name and a locale, and never a gender', () => {
  assert.deepEqual(sayVoiceLine('Albert              en_US    # Hello! My name is Albert.'),
    { id: 'Albert', gender: 'unknown', locale: 'en-US' });
  // Names with spaces and parentheses are real: macOS ships them.
  assert.deepEqual(sayVoiceLine('Grandma (English (UK))    en_GB    # Hello!'),
    { id: 'Grandma (English (UK))', gender: 'unknown', locale: 'en-GB' });
});

test('a blank or malformed line is not a voice', () => {
  assert.equal(sayVoiceLine(''), null);
  assert.equal(sayVoiceLine('   '), null);
});

test('gender is never inferred from a first name', () => {
  // The rule the spec argues for at length. These are real macOS voices whose
  // names carry a strong Western prior in one direction or another; all of
  // them must come back unknown. If this test ever goes red because someone
  // added a name table, read the spec's "We do not guess" section first.
  for (const name of ['Alice', 'Albert', 'Soumya', 'Aman', 'Amira', 'Alva']) {
    assert.equal(sayVoiceLine(`${name}    en_US    # hi`).gender, 'unknown', name);
  }
});
