// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Walk-again and Forget both overwrite the last cut at the length the chips
 * picked. The args that reach /api/run have to name force, target and writer
 * — without them the agent leaves beats.json alone and the preview is the
 * previous video.
 *
 *   node --test web/walk-args.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chosenTarget, lengthLabel, walkSpawnArgs, recutConfirm } from './walk-args.js';

const PRESETS = [
  { label: '0:30', target: '30' },
  { label: '1:00', target: '1:00' },
  { label: '2:00', target: '2:00' },
];

test('a chip the user picked beats the last video\'s length', () => {
  assert.equal(chosenTarget({ wantTarget: '30', preset: '2:00', presets: PRESETS }), '30');
});

test('with no chip pick, the current preset is the length they already chose', () => {
  assert.equal(chosenTarget({ preset: '2:00', presets: PRESETS }), '2:00');
});

test('a video that is not a preset falls back to a minute, not the last cut\'s seconds', () => {
  assert.equal(chosenTarget({ presets: PRESETS }), '1:00');
  assert.equal(chosenTarget({}), '1:00');
});

test('lengthLabel uses the chip text the UI already shows', () => {
  assert.equal(lengthLabel('30', PRESETS), '0:30');
  assert.equal(lengthLabel('1:00', PRESETS), '1:00');
  assert.equal(lengthLabel('99', PRESETS), '99');
});

test('walk args overwrite beats at that length and rewrite captions', () => {
  assert.deepEqual(walkSpawnArgs({ laps: 2, build: true, target: '1:00' }), {
    laps: 2,
    build: true,
    force: true,
    target: '1:00',
    writer: 'heuristic',
  });
});

test('--llm-path is opt-in on Walk, never implied by an LLM writer', () => {
  const off = walkSpawnArgs({ laps: 2, target: '1:00' });
  assert.equal(off['llm-path'], undefined);
  const on = walkSpawnArgs({ laps: 2, target: '1:00', llmPath: true });
  assert.equal(on['llm-path'], true);
  assert.equal(on['llm-explore'], undefined);
  const withWriter = walkSpawnArgs({
    laps: 2, target: '1:00',
    url: 'http://127.0.0.1:8092/v1', model: 'qwen2.5',
  });
  assert.equal(withWriter['llm-path'], undefined);
  assert.equal(withWriter['llm-explore'], undefined);
});

test('path ranking on a llama.cpp door names llama-server, not compatible', () => {
  const out = walkSpawnArgs({
    laps: 2,
    target: '1:00',
    url: 'http://127.0.0.1:8080/v1',
    llmPath: true,
  });
  assert.equal(out['llm-path'], true);
  assert.equal(out.llm, 'llama-server');
  assert.equal(out['llm-url'], 'http://127.0.0.1:8080/v1');
  assert.equal(out['llm-model'], undefined);
  assert.equal(out.writer, 'auto');
  assert.equal(out['llm-explore'], undefined);
});

test('path ranking on :8086 names llama-server without --llm-explore', () => {
  const out = walkSpawnArgs({
    laps: 3,
    target: '1:00',
    url: 'http://127.0.0.1:8086/v1',
    llmPath: true,
  });
  assert.equal(out['llm-path'], true);
  assert.equal(out.llm, 'llama-server');
  assert.equal(out['llm-url'], 'http://127.0.0.1:8086/v1');
  assert.equal(out['llm-explore'], undefined);
});

test('an LLM server writes the new captions instead of keeping the last narrative', () => {
  const out = walkSpawnArgs({
    laps: 3,
    target: '30',
    url: 'http://127.0.0.1:8092/v1',
    model: 'qwen2.5',
  });
  assert.equal(out.force, true);
  assert.equal(out.target, '30');
  assert.equal(out.writer, 'auto');
  assert.equal(out.llm, 'compatible');
  assert.equal(out['llm-url'], 'http://127.0.0.1:8092/v1');
  assert.equal(out['llm-model'], 'qwen2.5');
});

test('a matrix-safe agent id does not become the walk writer', () => {
  const out = walkSpawnArgs({
    laps: 3,
    target: '30',
    url: 'http://127.0.0.1:9000/v1',
    model: 'local_mlx_agent',
  });
  assert.equal(out.writer, 'heuristic');
  assert.equal(out.llm, undefined);
});

test('a walk with no length names the chips rather than silently using the last cut', () => {
  assert.throws(() => walkSpawnArgs({ laps: 3 }), /length|chip/i);
});

test('the confirm names the length, the old video, and the captions', () => {
  const forget = recutConfirm({ action: 'forget', label: '1:00' });
  assert.match(forget, /Forget/);
  assert.match(forget, /1:00/);
  assert.match(forget, /video/i);
  assert.match(forget, /caption/i);

  const walk = recutConfirm({ action: 'walk', label: '0:30' });
  assert.match(walk, /0:30/);
  assert.match(walk, /video|beats/i);
  assert.match(walk, /caption/i);
});
