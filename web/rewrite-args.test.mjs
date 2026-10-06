/**
 * A tone is a brief for a model; the offline writer ignores it, and `tour` and
 * `script` refuse the pair. These pin that neither form can send it.
 *
 *   node --test web/rewrite-args.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toneUsable, syncTone, rewriteSpawnArgs } from './rewrite-args.js';

test('only a model writer can carry a tone', () => {
  assert.equal(toneUsable('auto'), true);
  assert.equal(toneUsable('cloud'), true);
  assert.equal(toneUsable('heuristic'), false);
  assert.equal(toneUsable(''), false);
});

test('beside the offline writer the tone is disabled AND cleared', () => {
  // A disabled select still holding "punchy" would still be read and sent.
  const writer = { value: 'heuristic' };
  const tone = { value: 'punchy', disabled: false };
  const note = { textContent: '' };
  syncTone(writer, tone, note);
  assert.equal(tone.disabled, true);
  assert.equal(tone.value, '');
  assert.match(note.textContent, /LLM/);

  writer.value = 'auto';
  syncTone(writer, tone, note);
  assert.equal(tone.disabled, false);
  assert.equal(note.textContent, '');
});

test('rewrite args name the writer and tone script accepts', () => {
  assert.deepEqual(rewriteSpawnArgs({ writer: 'auto', tone: 'punchy' }), { writer: 'auto', tone: 'punchy' });
  assert.deepEqual(rewriteSpawnArgs({ writer: 'heuristic' }), { writer: 'heuristic' });
});

test('a tone with the offline writer is refused before it reaches the server', () => {
  assert.throws(() => rewriteSpawnArgs({ writer: 'heuristic', tone: 'dry' }), /LLM writer/);
});

test('overwrite only travels with from-take, the path that tracks hand edits', () => {
  assert.deepEqual(rewriteSpawnArgs({ fromTake: true, overwrite: true }),
    { writer: 'auto', 'from-take': true, overwrite: true });
  assert.ok(!('overwrite' in rewriteSpawnArgs({ overwrite: true })));
});

test('the LLM fields ride along for a model writer, never for the offline one', () => {
  const url = 'http://127.0.0.1:8080/v1';
  const withModel = rewriteSpawnArgs({ writer: 'auto', url, model: 'm' });
  assert.ok(withModel.llm, 'a filled LLM URL should reach script');
  assert.ok(!('llm' in rewriteSpawnArgs({ writer: 'heuristic', url, model: 'm' })));
});
