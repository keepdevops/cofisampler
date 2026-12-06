// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/** What the team wrote, shown. node --test ui/cli/scripts-report.test.mjs */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderScripts, renderRun } from './scripts-report.mjs';

const pass = {
  scripts: [
    { writer: 'qwen', draft: [], edited: [{ id: '01-open', narration: 'Ledgerly keeps every invoice.' }, { id: '20-to-1', narration: 'Saves ten hours.' }] },
    { writer: 'llama', draft: [], edited: [{ id: '01-open', narration: 'Meet Ledgerly.' }, { id: '20-to-1', narration: 'Every invoice in one view.' }] },
  ],
  beats: [{ id: '01-open', narration: 'Ledgerly keeps every invoice.' }, { id: '20-to-1', narration: 'Every invoice in one view.' }],
  credit: { qwen: 1, llama: 1 },
  struck: [{ id: '20-to-1', field: 'narration', text: 'Saves ten hours.', why: 'checker qwen: claim not on screen' }],
  ungrounded: [], notes: ['qwen: fine'], frozen: false, calls: 4,
};

test('every writer\'s edited line per beat, the chosen one, and what was struck', () => {
  const md = renderScripts('hero', 2, pass, { tight: 0, echoes: 0 });
  assert.match(md, /^## hero — lap 2/m);
  assert.match(md, /\| beat \| qwen \| llama \| chosen \|/);
  assert.match(md, /\| 20-to-1 \| ~~Saves ten hours\.~~ ✗ \| Every invoice in one view\. \| llama \|/);
  assert.match(md, /Struck: 20-to-1 narration — checker qwen: claim not on screen/);
  assert.match(md, /Writer credit: qwen 1, llama 1 · model calls 4/);
});

test('a pipe in a line does not break the table', () => {
  const p = { ...pass, scripts: [{ writer: 'qwen', draft: [], edited: [{ id: 'a', narration: 'x | y' }] }], beats: [{ id: 'a', narration: 'x | y' }], struck: [] };
  assert.match(renderScripts('hero', 1, p), /x \\\| y/);
});

test('the run report: every film, its history, status, credit and the cap', () => {
  const md = renderRun({
    app: 'demo', laps: 2, stopped: 'every film finished', cap: { used: 9, limit: 24 },
    films: [
      { name: 'hero', status: 'finished', history: [{ lap: 1, score: 10, failures: 1 }, { lap: 2, score: 14, failures: 0 }], credit: { qwen: 3 }, scriptsPath: 'films/hero/work/scripts.md' },
      { name: 'howto', status: 'blocked', history: [{ lap: 1, score: 0, failures: 0 }], credit: {}, scriptsPath: null, why: 'capture failed: app not reachable' },
    ],
  });
  assert.match(md, /# demo — films agent/);
  assert.match(md, /Stopped: every film finished · laps 2 · narration calls 9\/24/);
  assert.match(md, /\| hero \| finished \| 10 → 14 \| 1 → 0 \| qwen 3 \|/);
  assert.match(md, /\| howto \| blocked — capture failed: app not reachable \|/);
});
