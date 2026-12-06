// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STAGES, stageArgs, vetOption } from './server-run.mjs';
import { TONES } from '../../compute/script/tones.mjs';

// --tone and --max-hold from the browser. Values from the web UI become spawn
// argv (/api/run) or tour flags (/api/connect, through vetOption), so each is
// refused rather than clamped or dropped — a dropped tone would write the
// video in the default voice with nothing saying the choice was lost.

// ── refusals ────────────────────────────────────────────────────────────────

test('a tone the engine does not know is refused', () => {
  assert.throws(() => vetOption('tone', 'salesy'), /tone must be one of/);
});

test('a dash-leading tone never survives', () => {
  assert.throws(() => vetOption('tone', '--profile'), /tone/);
});

test('a hold ceiling outside 1.6–15s is refused, not clamped', () => {
  for (const v of [1, 30, 'six', '7']) assert.throws(() => vetOption('max-hold', v), /max-hold/, String(v));
});

// ── the happy path ──────────────────────────────────────────────────────────

test('every pitch the writer knows is one the browser may pick', () => {
  for (const name of Object.keys(TONES)) assert.equal(vetOption('tone', name), name);
});

test('script and tour both take a tone; tour takes a hold ceiling', () => {
  assert.ok(STAGES.script.opts.includes('tone'));
  assert.deepEqual(stageArgs(STAGES.script.opts, { tone: 'problem' }), ['--tone', 'problem']);
  assert.equal(vetOption('max-hold', 6.5), '6.5');
});
