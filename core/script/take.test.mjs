import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadTake, digestsByChapter, planEffects, inertPresses } from './take.mjs';

const beats = [
  { id: 'open', action: 'hold', chapter: 'Home' },
  { id: 'go', action: 'click', label: 'Launch' },
  { id: 'dud', action: 'click', label: 'Refresh' },
];
const timeline = { run: 'r1', beats: beats.map((b, i) => ({ id: b.id, start: i * 3, end: i * 3 + 3 })) };
const effects = {
  run: 'r1', driver: 'cdp', home: { headings: ['Home'] },
  beats: {
    go: { effect: { appeared: { headings: ['Run log'] } }, digest: { headings: ['Run log'] } },
    dud: { effect: null, digest: { headings: ['Home'] } },
  },
};

function work(files) {
  const dir = mkdtempSync(join(tmpdir(), 'take-'));
  for (const [name, body] of Object.entries(files)) {
    writeFileSync(join(dir, name), typeof body === 'string' ? body : JSON.stringify(body));
  }
  return dir;
}

function refuses(files, pattern, bs = beats) {
  const dir = work(files);
  try { assert.throws(() => loadTake(dir, bs), pattern); } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('a matching take loads', () => {
  const dir = work({ 'effects.json': effects, 'timeline.json': timeline });
  try { assert.equal(loadTake(dir, beats).effects.run, 'r1'); } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('refusals name the fix', () => {
  refuses({ 'timeline.json': timeline }, /no effects recorded.*re-run capture/);
  refuses({ 'effects.json': effects }, /no timeline\.json.*re-run capture/);
  refuses({ 'effects.json': '{', 'timeline.json': timeline }, /effects\.json is not valid JSON.*re-run capture/);
  refuses({ 'effects.json': { driver: 'native', unsupported: true }, 'timeline.json': timeline }, /native driver.*cdp/);
  refuses({ 'effects.json': { ...effects, run: 'r0' }, 'timeline.json': timeline }, /different take.*re-run capture/);
  refuses({ 'effects.json': { ...effects, home: null }, 'timeline.json': timeline }, /no state-changing beats.*cofisample script/);
});

test('a partial capture (--only) is refused naming the unfilmed beats', () => {
  const partial = { ...timeline, beats: timeline.beats.slice(0, 2) };
  refuses({ 'effects.json': effects, 'timeline.json': partial }, /dud not filmed.*re-run capture/);
});

test('beats removed since the take are refused', () => {
  refuses({ 'effects.json': effects, 'timeline.json': timeline }, /beats changed since the take/, beats.slice(0, 2));
});

test('per-chapter digests come from the last filmed digest on that chapter', () => {
  assert.deepEqual(digestsByChapter(beats, effects), { Home: { headings: ['Home'] } });
});

test('planEffects keeps null (inert) apart from absent (not probed)', () => {
  assert.deepEqual(planEffects(beats, effects), {
    go: { appeared: { headings: ['Run log'] } }, dud: null,
  });
  assert.deepEqual(inertPresses(beats, effects).map((b) => b.id), ['dud']);
});
