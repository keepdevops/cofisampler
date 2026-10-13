// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { changesState, createEffectRecorder, writeEffects, EFFECTS_FILE } from './capture-effects.mjs';

function rig(reads) {
  let t = 0;
  const logs = [];
  const gaps = [];
  const queue = [...reads];
  const rec = createEffectRecorder({
    read: async () => { t += 0.1; const r = queue.shift(); if (r instanceof Error) throw r; return r; },
    wait: async () => { t += 0.45; },
    since: () => t,
    gaps,
    log: (m) => logs.push(m),
    run: '2026-09-30T00:00:00.000Z',
  });
  return { rec, logs, gaps };
}

test('which beats change state', () => {
  for (const action of ['click', 'check', 'choose', 'selectOption', 'connect', 'awaitResult']) {
    assert.equal(changesState({ action }), true, action);
  }
  for (const action of ['hover', 'scroll', 'hold', 'goto', 'tabTo', 'waitFor']) {
    assert.equal(changesState({ action }), false, action);
  }
  // builtin.type presses Enter unless `submit: false`, so the default submits.
  assert.equal(changesState({ action: 'type' }), true);
  assert.equal(changesState({ action: 'type', submit: true }), true);
  assert.equal(changesState({ action: 'type', submit: false }), false);
});

test('a hover is never probed', async () => {
  const { rec, gaps } = rig([]);
  await rec.before({ id: 'h', action: 'hover' });
  await rec.after({ id: 'h', action: 'hover' });
  assert.deepEqual(rec.file.beats, {});
  assert.equal(gaps.length, 0);
});

test('a click records its effect, the home digest, and two dead-air gaps', async () => {
  const d0 = { headings: ['Agents (2)'] };
  const d2 = { headings: ['Agents (3)'] };
  const { rec, gaps } = rig([d0, d0, d2]);
  await rec.before({ id: 'p', action: 'click' });
  await rec.after({ id: 'p', action: 'click' });
  assert.deepEqual(rec.file.beats.p, { effect: { counts: { Agents: '2→3' } }, digest: d2 });
  assert.deepEqual(rec.file.home, d0);
  assert.equal(rec.file.run, '2026-09-30T00:00:00.000Z');
  assert.equal(gaps.length, 2);
  assert.match(gaps[0].reason, /effect probe before p/);
});

test('a probe that throws is logged, stored as { error }, and does not throw', async () => {
  const { rec, logs } = rig([new Error('page closed')]);
  await rec.before({ id: 'p', action: 'click' });
  await rec.after({ id: 'p', action: 'click' });
  assert.deepEqual(rec.file.beats.p, { error: 'page closed' });
  assert.ok(logs.some((m) => /effect for p not recorded: page closed/.test(m)));
});

test('writeEffects writes the file; a failed write is logged, not thrown', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fx-'));
  const logs = [];
  try {
    writeEffects(dir, { run: 'r', beats: {} }, (m) => logs.push(m));
    assert.equal(JSON.parse(readFileSync(join(dir, EFFECTS_FILE), 'utf8')).run, 'r');
    writeEffects(join(dir, 'missing', 'deeper'), { run: 'r' }, (m) => logs.push(m));
    assert.ok(logs.some((m) => /could not write/.test(m)));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
