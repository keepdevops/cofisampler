// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeScript } from '../../ui/cli/script-command.mjs';
import { TONES } from './tones.mjs';

// The offline writer has no voice to change. A --tone run that resolved to it
// wrote the identical script under every pitch, and said nothing — which reads
// as "the tones do not work" rather than "no model was asked".

const digest = { title: 'Cofi', headings: ['Choose Coordinator'], lede: 'It defines how agents collaborate.' };
const beats = [{ id: '01-open', action: 'hold', caption: 'Cofi' }];

test('an explicit --tone refuses the offline writer, naming the fix', async () => {
  await assert.rejects(
    composeScript({ digest, beats, writer: 'heuristic', style: TONES.benefit, tone: 'benefit', log: () => {} }),
    (err) => /--tone benefit/.test(err.message) && /heuristic/.test(err.message) && /--writer cloud/.test(err.message),
  );
});

test('a profile style under the offline writer is said aloud, not refused', async () => {
  const lines = [];
  await composeScript({ digest, beats, writer: 'heuristic', style: 'my own brief', log: (m) => lines.push(m) });
  assert.ok(lines.some((l) => /narration\.style/.test(l) && /heuristic/.test(l)), lines.join('\n'));
});

test('a model writer under --tone is untouched by the guard', async () => {
  let got;
  const writer = { name: 'spy', write: async (ctx) => { got = ctx; return { lines: [] }; } };
  await composeScript({ digest, beats, writer, style: TONES.punchy, tone: 'punchy', log: () => {} });
  assert.equal(got?.style, TONES.punchy);
});

test('a tour with --tone and no model writer refuses before it walks anything', async () => {
  const { tourCommand } = await import('../../ui/cli/tour-command.mjs');
  for (const writer of [undefined, 'heuristic']) {
    await assert.rejects(
      tourCommand({ flags: { url: 'http://127.0.0.1:9/', tone: 'benefit', writer }, log: () => {} }),
      /--tone benefit needs a model/,
      `writer ${writer}`,
    );
  }
});

test('editOnly rewrites only what is over budget, and never drafts', async () => {
  // The writing team's editor: it must not rewrite a whole script (that is a
  // writer's job), only tighten the lines that do not fit.
  const calls = [];
  const editor = {
    name: 'editor-spy',
    write: async (ctx) => {
      calls.push(ctx.retry ? 'retry' : 'draft');
      return { lines: ctx.plan.map((p) => ({ id: p.id, narration: 'Cofi coordinates agents.' })) };
    },
  };
  const long = { id: '01-open', action: 'hold', caption: 'Cofi',
    narration: 'Cofi is a platform that defines how agents collaborate with each other on every task you have.' };
  const out = await composeScript({
    digest, beats: [long], writer: editor, editOnly: true, budgets: { '01-open': 5 }, log: () => {},
  });
  assert.deepEqual(calls, ['retry']);
  assert.equal(out.beats[0].narration, 'Cofi coordinates agents.');
});
