// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The films agent's lap loop with every side effect faked: walk, cut, write,
 * save, capture. Decisions only.
 *   node --test compute/films/films-agent.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmsAgent, walkFromMap } from './films-agent.mjs';

const SCREENS = [
  { name: 'Home', kind: 'home' },
  { name: 'Setup', from: 'Home', steps: [{ selector: '#s', text: 'Setup' }] },
  { name: 'Step 2', from: 'Setup', steps: [{ selector: '#s', text: 'Setup' }, { selector: '#n', text: 'Next' }] },
];

function harness({ failFor = {}, blocked = new Set(), blockOn = {}, pass = null } = {}) {
  const calls = { walk: 0, cut: [], capture: [], write: [], save: [], files: {}, restore: [] };
  let clock = 0;
  const deps = {
    walk: async () => { calls.walk += 1; return { name: 'demo', kind: 'own-app', refuse: [], screens: SCREENS, skipped: [] }; },
    cut: async (walk, film) => { calls.cut.push(film); return { name: 'demo', beats: [{ id: '01-open', chapter: 'Home' }], pacing: {}, dropped: 0, notes: [], screens: walk.screens }; },
    write: async (out, film) => { calls.write.push(film); return pass ? { ...pass, beats: out.beats } : null; },
    save: async (out, film) => { calls.save.push(film); return `/p/demo-${film}`; },
    capture: async (dir) => {
      const film = dir.split('-').pop();
      calls.capture.push(film);
      clock += 60_000;
      const n = calls.capture.filter((f) => f === film).length;
      if (blocked.has(film) || (blockOn[film] || []).includes(n)) return { ok: false, timeline: null, effects: [], why: 'app not reachable' };
      const failures = (failFor[film] || [])[n - 1] ?? 0;
      return { ok: true, timeline: { beats: [{ chapter: 'Home' }], failures: Array.from({ length: failures }, (_, i) => ({ id: `f${i}` })) }, effects: [] };
    },
    writeFile: (p, t) => { calls.files[p] = t; },
    snapshot: async (dir) => `snap:${dir}:${calls.capture.length}`,
    restore: async (dir, snap) => { calls.restore.push(snap); },
    mapPath: (app) => `/p/${app}.map.json`,
  };
  return { calls, deps, now: () => clock };
}

test('lap 1 walks once; later laps do not walk again', async () => {
  const h = harness();
  await filmsAgent({ flags: { films: 'hero,pitch', laps: 3 }, deps: h.deps, now: h.now, log: () => {} });
  assert.equal(h.calls.walk, 1);
});

test('a finished film is not cut or captured again', async () => {
  const h = harness();
  const r = await filmsAgent({ flags: { films: 'hero', laps: 5 }, deps: h.deps, now: h.now, log: () => {} });
  const hero = r.films.find((f) => f.name === 'hero');
  assert.equal(hero.status, 'finished');
  assert.ok(h.calls.capture.length < 5, `captured ${h.calls.capture.length} times`);
});

test('a film blocked twice stops with the reason, and the run exits non-zero', async () => {
  const h = harness({ blocked: new Set(['hero']) });
  const r = await filmsAgent({ flags: { films: 'hero', laps: 3 }, deps: h.deps, now: h.now, log: () => {} });
  assert.equal(r.films[0].status, 'blocked');
  assert.match(r.films[0].why, /app not reachable/);
  assert.equal(r.exitCode, 1);
  assert.equal(h.calls.capture.length, 2, 'once, then one retry');
});

test('the budget stops the run between steps, and says so', async () => {
  const h = harness({ failFor: { hero: [1, 1, 1, 1] } });
  const r = await filmsAgent({ flags: { films: 'hero', laps: 5, budget: '90s' }, deps: h.deps, now: h.now, log: () => {} });
  assert.equal(r.stopped, 'budget reached');
  assert.ok(h.calls.capture.length <= 2);
});

test('a worse last lap leaves the film at its best version — as captured, repairs and all', async () => {
  // hero captures clean on lap 1, then fails on lap 2: lap 1's captured
  // beats.json (which `capture --repair` may have rewritten) is restored.
  const h = harness({ failFor: { hero: [0, 2] } });
  const r = await filmsAgent({ flags: { films: 'hero', laps: 2 }, deps: h.deps, now: h.now, log: () => {} });
  assert.equal(r.films[0].history.at(-1).failures, 2);
  assert.deepEqual(h.calls.restore, ['snap:/p/demo-hero:1']);
  assert.equal(r.films[0].bestLap, 1);
});

test('a film the walk cannot fill is skipped by name, not looped on', async () => {
  const h = harness();
  h.deps.walk = async () => { h.calls.walk += 1; return { name: 'demo', kind: 'own-app', refuse: [], screens: [SCREENS[0]], skipped: [] }; };
  const r = await filmsAgent({ flags: { films: 'howto', laps: 3 }, deps: h.deps, now: h.now, log: () => {} });
  assert.equal(r.films[0].status, 'skipped');
  assert.match(r.films[0].why, /no screen in this walk is reached by more than one click/);
});

test('the run report is written beside the map', async () => {
  const h = harness();
  await filmsAgent({ flags: { films: 'hero', laps: 1 }, deps: h.deps, now: h.now, log: () => {} });
  assert.ok(h.calls.files['/p/demo.agent.md'], Object.keys(h.calls.files).join(', '));
  assert.match(h.calls.files['/p/demo.agent.md'], /# demo — films agent/);
});

import { parseBudget } from './films-agent.mjs';

test('--budget reads 90s, 30m, 1h, and refuses anything else', () => {
  assert.equal(parseBudget('90s'), 90_000);
  assert.equal(parseBudget('30m'), 1_800_000);
  assert.equal(parseBudget('1h'), 3_600_000);
  assert.equal(parseBudget(undefined), Infinity);
  assert.throws(() => parseBudget('soon'), /a duration like 90s, 30m or 1h/);
});

// ── final-review fixes ──────────────────────────────────────────────────────

test('a blocked last lap does not leave its uncaptured cut on disk', async () => {
  // Lap 2 was saved but never captured; the best lap is lap 1, and its capture
  // is what must be on disk at the end.
  const h = harness({ failFor: { hero: [1] }, blockOn: { hero: [2] } });
  await filmsAgent({ flags: { films: 'hero', laps: 2 }, deps: h.deps, now: h.now, log: () => {} });
  assert.deepEqual(h.calls.restore, ['snap:/p/demo-hero:1']);
});

test('dialogue that is done is not rewritten — no model calls spent on it', async () => {
  const pass = { frozen: false, credit: {}, chosen: { '01-open': { narration: 'Hello.' } }, struck: [], ungrounded: [], scripts: [], notes: [], calls: 1 };
  const h = harness({ failFor: { hero: [1, 1, 1] }, pass });
  await filmsAgent({ flags: { films: 'hero', laps: 3 }, deps: h.deps, now: h.now, log: () => {} });
  assert.equal(h.calls.write.length, 1, `wrote ${h.calls.write.length} times`);
});

test('an error inside one film blocks that film; the run goes on and reports', async () => {
  const h = harness();
  const cut = h.deps.cut;
  h.deps.cut = async (walk, film) => { if (film === 'pitch') throw new Error('cut exploded'); return cut(walk, film); };
  const r = await filmsAgent({ flags: { films: 'hero,pitch', laps: 2 }, deps: h.deps, now: h.now, log: () => {} });
  const pitch = r.films.find((f) => f.name === 'pitch');
  assert.equal(pitch.status, 'blocked');
  assert.match(pitch.why, /cut exploded/);
  assert.ok(h.calls.files['/p/demo.agent.md']);
  assert.equal(r.exitCode, 1);
});

test('a walk loaded from a map keeps the driver it was walked with', () => {
  const doc = { app: 'calc', kind: 'own-app', driver: 'ax', walk: { screens: [{ name: 'Home' }], skipped: [] } };
  assert.equal(walkFromMap(doc, {}).driver, 'ax');
  assert.equal(walkFromMap(doc, { name: 'mine' }).name, 'mine');
});
