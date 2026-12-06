// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * `tour --films` with a saved walk — the whole command, minus the browser and
 * minus the filesystem writes cli.mjs owns (injected as `scaffold`).
 *
 *   node --test ui/cli/films-command.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmsCommand } from './films-command.mjs';
import { saveWalk } from '../../data/walk-file.mjs';

const probeOf = (name) => ({
  ready: '#root', landmarks: [{ selector: 'main', tag: 'main', text: name }],
  buttons: [], inputs: [], scrollables: [], copy: { title: name },
});
const st = (sel, text) => ({ selector: sel, text });
const screen = (name, extra) => ({ name, kind: 'goto', url: `http://app.test/${name}`, probe: probeOf(name), digest: { title: name }, ...extra });
const DEEP = [
  { name: 'Home', kind: 'home', url: 'http://app.test/', probe: probeOf('Home'), digest: { title: 'Demo' } },
  screen('Settings', { from: 'Home', steps: [st('#s', 'Settings')] }),
  screen('Profile', { from: 'Settings', steps: [st('#s', 'Settings'), st('#p', 'Profile')] }),
];

function setup(screens = DEEP) {
  const root = mkdtempSync(join(tmpdir(), 'films-'));
  const map = join(root, 'demo.map.json');
  saveWalk(map, { screens, skipped: [], tail: [], lessons: [], help: null },
    { app: 'demo', url: 'http://app.test/', driver: 'cdp', kind: 'own-app', exploredAt: '2026-10-04T00:00:00Z' });
  const written = [];
  const opts = {
    log: () => {},
    learnedOpts: { dir: join(root, 'learned') },
    dirFor: (app, film) => join(root, `${app}-${film}`),
    mapPath: (app) => join(root, `${app}.map.json`),
    scaffold: (out, film, dir) => { written.push({ film, out }); return dir; },
  };
  return { root, map, written, opts };
}

test('all six films are cut from one saved walk, each its own profile', async () => {
  const { map, written, opts } = setup();
  const res = await filmsCommand({ ...opts, flags: { films: 'all', 'from-map': map, writer: 'heuristic' } });
  assert.equal(res.name, 'demo');
  assert.deepEqual(res.results.map((r) => r.film), ['hero', 'walkthrough', 'pitch', 'social', 'spotlight', 'howto']);
  assert.ok(res.results.every((r) => r.dir), JSON.stringify(res.results));
  assert.ok(written.every((w) => w.out.beats.length > 0));
  assert.match(written[0].out.notes.join('\n'), /tone "punchy" not applied/);
});

test('an app with nothing past its front door still gets four films, and two named skips', async () => {
  const { map, opts } = setup([DEEP[0]]);
  const res = await filmsCommand({ ...opts, flags: { films: 'all', 'from-map': map } });
  const skipped = res.results.filter((r) => r.skipped).map((r) => r.film);
  assert.deepEqual(skipped, ['spotlight', 'howto']);
  assert.equal(res.results.filter((r) => r.dir).length, 4);
});

test('a typed --tone without a model writer is refused before anything runs', async () => {
  const { map, written, opts } = setup();
  await assert.rejects(
    filmsCommand({ ...opts, flags: { films: 'hero', 'from-map': map, tone: 'dry', writer: 'heuristic' } }),
    /--tone dry needs a model to write in it/);
  assert.equal(written.length, 0);
});

test('existing film profiles are refused before walking, naming every one', async () => {
  const { root, map, opts } = setup();
  for (const f of ['hero', 'howto']) {
    mkdirSync(join(root, `demo-${f}`), { recursive: true });
    writeFileSync(join(root, `demo-${f}`, 'profile.mjs'), 'export default {}\n');
  }
  await assert.rejects(
    filmsCommand({ ...opts, flags: { films: 'hero,howto', 'from-map': map } }),
    /already exist: .*demo-hero.*demo-howto.* — pass --force/s);
});

test('--aim needs a film that can be aimed', async () => {
  const { map, opts } = setup();
  await assert.rejects(
    filmsCommand({ ...opts, flags: { films: 'hero', 'from-map': map, aim: 'Settings' } }),
    /--aim re-targets spotlight or howto — add one of them to --films/);
});

test('--aim re-targets spotlight', async () => {
  const { map, written, opts } = setup();
  await filmsCommand({ ...opts, flags: { films: 'spotlight', 'from-map': map, aim: 'Profile' } });
  assert.deepEqual(written[0].out.screens.map((x) => x.name), ['Home', 'Profile']);
});

// ── final-review fixes ──────────────────────────────────────────────────────

test('a re-cut keeps the walk\'s --refuse, joined with any typed now', async () => {
  // The map used to drop it: a re-cut planned with refuse=[] could choose the
  // very control the person refused when they walked.
  const { root, opts } = setup();
  const map = join(root, 'r.map.json');
  saveWalk(map, { screens: DEEP, skipped: [], tail: [], lessons: [], help: null, refuse: ['Reindex everything'] },
    { app: 'demo', url: 'http://app.test/', driver: 'cdp', kind: 'own-app', exploredAt: 'x' });
  const seen = [];
  await filmsCommand({ ...opts, scaffold: (out, film, dir, meta) => { seen.push(meta); return dir; },
    flags: { films: 'hero', 'from-map': map, refuse: 'Delete all' } });
  assert.deepEqual(seen[0].refuse.sort(), ['Delete all', 'Reindex everything']);
});

test('a re-cut is scaffolded with the walk\'s kind and driver, not this run\'s flags', async () => {
  const { root, opts } = setup();
  const map = join(root, 'tp.map.json');
  saveWalk(map, { screens: DEEP, skipped: [], tail: [], lessons: [], help: null },
    { app: 'demo', url: 'http://app.test/', driver: 'ax', kind: 'third-party', exploredAt: 'x' });
  const seen = [];
  await filmsCommand({ ...opts, scaffold: (out, film, dir, meta) => { seen.push(meta); return dir; },
    flags: { films: 'hero', 'from-map': map } });
  assert.equal(seen[0].kind, 'third-party');
  assert.equal(seen[0].driver, 'ax');
});

test('a typed --third-party that disagrees with the walk is refused', async () => {
  const { map, opts } = setup();
  await assert.rejects(filmsCommand({ ...opts, flags: { films: 'hero', 'from-map': map, 'third-party': true } }),
    /walked as own-app — drop --third-party, or walk again with it/);
});

test('a bad tone name or target is refused before anything else is read or walked', async () => {
  // A map path that does not exist: if these were checked late, the missing
  // file would be the error instead.
  const { opts } = setup();
  const nowhere = join(tmpdir(), 'no-such-walk.map.json');
  const model = { name: 'spy', write: async () => ({ lines: [] }) };
  await assert.rejects(filmsCommand({ ...opts, flags: { films: 'hero', 'from-map': nowhere, tone: 'pnchy', writer: model } }), /no tone "pnchy"/);
  await assert.rejects(filmsCommand({ ...opts, flags: { films: 'hero', 'from-map': nowhere, target: 'abc' } }), /target|abc/i);
  await assert.rejects(filmsCommand({ ...opts, flags: { films: 'hero', 'from-map': nowhere, target: 'abc' } }), (e) => !/no file at/.test(e.message));
});

test('a film directory holding only beats.json counts as existing', async () => {
  const { root, map, opts } = setup();
  mkdirSync(join(root, 'demo-hero'), { recursive: true });
  writeFileSync(join(root, 'demo-hero', 'beats.json'), '[]\n');
  await assert.rejects(filmsCommand({ ...opts, flags: { films: 'hero', 'from-map': map } }), /already exist: .*demo-hero/s);
});

test('one film failing does not lose the rest, and says how to retry', async () => {
  const { map, opts } = setup();
  const logs = [];
  const res = await filmsCommand({ ...opts, log: (m) => logs.push(m),
    scaffold: (out, film, dir) => { if (film === 'walkthrough') throw new Error('disk full'); return dir; },
    flags: { films: 'hero,walkthrough,pitch', 'from-map': map } });
  assert.deepEqual(res.results.map((r) => ('failed' in r ? `${r.film}:failed` : r.film)), ['hero', 'walkthrough:failed', 'pitch']);
  assert.match(logs.join('\n'), /walkthrough: failed — disk full.*--from-map/s);
});

test('a typed --aim that matches nothing is a failure, found before any film is cut', async () => {
  const { map, written, opts } = setup();
  await assert.rejects(filmsCommand({ ...opts, flags: { films: 'hero,spotlight', 'from-map': map, aim: 'Reprots' } }),
    /--aim: spotlight: no screen named "Reprots"/);
  assert.equal(written.length, 0);
});
