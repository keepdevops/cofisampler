// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * How the beat panel reads and writes the spoken line.
 *
 * Caption is on screen; narration is spoken. `false` is a real value (keep this
 * beat silent), and an absent field means "speak the caption". Empty text in
 * the panel must become absent, not an empty string — spokenText would otherwise
 * treat "" as a spoken line of nothing.
 *
 *   node --test web/beats-fields.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readNarration, writeNarration, writePosition, readVoice, writeVoice } from './beats-fields.js';

test('an absent narration speaks the caption', () => {
  assert.deepEqual(readNarration({ caption: 'Hi' }), { text: '', silent: false });
});

test('a string narration is what the panel shows', () => {
  assert.deepEqual(
    readNarration({ caption: 'Hi', narration: 'Meet the product.' }),
    { text: 'Meet the product.', silent: false },
  );
});

test('narration false is a silent beat, not an empty spoken line', () => {
  assert.deepEqual(readNarration({ caption: 'Hi', narration: false }), { text: '', silent: true });
});

test('typing a line sets narration and clears silence', () => {
  const beat = { caption: 'Hi', narration: false };
  writeNarration(beat, { text: '  Meet the product.  ', silent: false });
  assert.equal(beat.narration, 'Meet the product.');
});

test('clearing the field drops narration so the caption is spoken again', () => {
  const beat = { caption: 'Hi', narration: 'Meet the product.' };
  writeNarration(beat, { text: '   ', silent: false });
  assert.equal('narration' in beat, false);
});

test('the silent flag is false, not an empty string', () => {
  const beat = { caption: 'Hi', narration: 'Meet the product.' };
  writeNarration(beat, { text: 'ignored when silent', silent: true });
  assert.equal(beat.narration, false);
});

test('writePosition only accepts the overlay slots', () => {
  const beat = {};
  writePosition(beat, 'center');
  assert.equal(beat.position, 'center');
  writePosition(beat, 'middle');
  assert.equal(beat.position, 'bottom');
});

test('a beat with no role reads as the profile voice, not as a role called ""', () => {
  assert.equal(readVoice({ id: '01-open' }), '');
});

test('a beat carrying a role reads it back', () => {
  assert.equal(readVoice({ id: '30-ask', voice: 'customer' }), 'customer');
});

test('choosing the profile voice deletes the key rather than writing an empty one', () => {
  // Same rule writeNarration follows: an empty string is a value, and
  // speakerFor would look up a role named "" and refuse the whole run.
  const beat = { id: '30-ask', voice: 'customer' };
  writeVoice(beat, '');
  assert.equal('voice' in beat, false);
});

test('a chosen role is written verbatim', () => {
  const beat = { id: '30-ask' };
  writeVoice(beat, 'customer');
  assert.equal(beat.voice, 'customer');
});
