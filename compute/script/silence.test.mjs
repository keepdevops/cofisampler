// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepSilent } from './silence.mjs';
import { composeScript } from '../../ui/cli/script-command.mjs';

// The planner makes plumbing silent: a `-back-` reload, a menu opener. On the
// 2:00 Cofiswarm take the writer gave 83-open-1 a line anyway; the echo pass
// then dropped that line, and with the field gone the beat SPOKE ITS CAPTION —
// "⟲ Prompt History" read aloud over a menu opening. Silence is a decision,
// and only a person (or --overwrite) undoes it.

const opener = { id: '83-open-1', action: 'click', caption: '⟲ Prompt History', narration: false };
const press = { id: '83-do-2', action: 'click', caption: 'Shutdown', narration: 'Old line.' };

// ── refusals ────────────────────────────────────────────────────────────────

test('a silent beat stays silent when the writer gives it a line', () => {
  const { beats, kept } = keepSilent([opener], [{ ...opener, narration: 'Open the history menu.' }]);
  assert.equal(beats[0].narration, false);
  assert.deepEqual(kept, ['83-open-1']);
});

test('a silent beat whose narration was stripped does not fall back to speaking its caption', () => {
  // The live case: echo strip deletes the field, and absent narration speaks
  // the caption (subtitles.mjs:spokenText).
  const { beats } = keepSilent([opener], [{ ...opener, narration: undefined }]
    .map(({ narration, ...b }) => b));
  assert.equal(beats[0].narration, false);
});

test('composeScript keeps a planned silence whatever the writer returns', async () => {
  const writer = {
    name: 'spy',
    write: async () => ({ lines: [{ id: '83-open-1', narration: 'Open the prompt history to review past work.' }] }),
  };
  const out = await composeScript({
    digest: { title: 'Cofi', headings: ['Workspace Prompt'], lede: 'Run your agents.' },
    beats: [opener], writer, log: () => {},
  });
  assert.equal(out.beats[0].narration, false);
});

// ── what must keep working ─────────────────────────────────────────────────

test('--overwrite lets the writer voice a silent beat', () => {
  const { beats, kept } = keepSilent([opener], [{ ...opener, narration: 'Open the history.' }], { overwrite: true });
  assert.equal(beats[0].narration, 'Open the history.');
  assert.deepEqual(kept, []);
});

test('a spoken beat is still rewritten', () => {
  const { beats } = keepSilent([press], [{ ...press, narration: 'Shut the swarm down.' }]);
  assert.equal(beats[0].narration, 'Shut the swarm down.');
});
