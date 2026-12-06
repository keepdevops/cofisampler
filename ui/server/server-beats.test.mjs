// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Saving beats from the browser.
 *
 * This is the one route that overwrites hand-written work: the beat panel's ✕
 * removes a beat on a single click and Save makes it permanent, over captions
 * and timings nobody can regenerate. So the test is about what survives a save
 * as much as about what it writes — the backup, and the fields the panel never
 * renders and must therefore not drop.
 *
 * A real server over a real socket, because the route body is inline in
 * server.mjs rather than an exported function, and because the round trip
 * through JSON is exactly what could lose a field.
 *
 *   node --test ui/server/server-beats.test.mjs
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startServer } from './server.mjs';
import { BACKUP_SUFFIX } from '../cli/script-command.mjs';

let server;
let base;
let dir;
let beatsPath;

/** A profile the server will accept: any directory carrying a profile.mjs. */
const SPEC = {
  $comment: 'a comment the panel never shows',
  video: { url: 'http://localhost:5170/' },
  pacing: { settle: 0.4 },
  beats: [
    // Carries the fields the beat panel does NOT render. If a save drops these,
    // fit stops removing dependants and narration goes silent — both of which
    // look like the video is simply wrong rather than like a save was lossy.
    {
      id: '01-open', action: 'goto', url: 'http://localhost:5170/', hold: 3,
      caption: 'Open it', narration: 'The spoken line', chapter: 'Home', weight: 9,
    },
    { id: '02-press', action: 'click', selector: '#run', hold: 2, caption: 'Press it', needs: '01-open' },
  ],
};

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'cofisample-beats-'));
  writeFileSync(join(dir, 'profile.mjs'), "export default { name: 'temp', beats: './beats.json' };\n");
  beatsPath = join(dir, 'beats.json');
  writeFileSync(beatsPath, `${JSON.stringify(SPEC, null, 2)}\n`);
  mkdirSync(join(dir, 'work'), { recursive: true });
  // A high port, and not `explicit`, so a busy one is moved off rather than
  // failing the suite on whatever else happens to be listening.
  server = startServer({ port: 4197, log: () => {} });
  base = `http://127.0.0.1:${await server.ready}`;
});

after(() => {
  server?.close();
  rmSync(dir, { recursive: true, force: true });
});

const put = (spec) => fetch(`${base}/api/beats`, {
  method: 'PUT',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ dir, spec }),
});

const onDisk = () => JSON.parse(readFileSync(beatsPath, 'utf8'));

test('a save keeps the previous beats.json as a .bak', async () => {
  const before2 = readFileSync(beatsPath, 'utf8');
  const cut = { ...SPEC, beats: [SPEC.beats[0]] };   // the ✕ case: a beat removed

  const res = await put(cut);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).beats, 1);

  assert.equal(onDisk().beats.length, 1, 'the removal was written');
  const bak = `${beatsPath}${BACKUP_SUFFIX}`;
  assert.ok(existsSync(bak), 'a .bak was written');
  assert.equal(readFileSync(bak, 'utf8'), before2,
    'the .bak is the pre-save file byte for byte, so it can simply be moved back');
  assert.equal(JSON.parse(readFileSync(bak, 'utf8')).beats.length, 2,
    'the removed beat is recoverable from it');

  // Put it back for the tests below.
  writeFileSync(beatsPath, before2);
});

test('a save preserves fields the beat panel never renders', async () => {
  // What the panel sends back is what it was given, with caption and hold
  // edited. Everything else must survive the round trip untouched.
  const edited = structuredClone(SPEC);
  edited.beats[0].caption = 'Edited caption';
  edited.beats[0].hold = 5;

  assert.equal((await put(edited)).status, 200);
  const now = onDisk();

  assert.equal(now.beats[0].caption, 'Edited caption');
  assert.equal(now.beats[0].hold, 5);
  assert.equal(now.beats[0].narration, 'The spoken line');
  assert.equal(now.beats[0].chapter, 'Home');
  assert.equal(now.beats[0].weight, 9);
  assert.equal(now.beats[1].needs, '01-open', 'the drop-dependants chain survives');
  assert.equal(now.beats[1].selector, '#run');
  assert.equal(now.$comment, SPEC.$comment, 'top-level keys survive too');
  assert.deepEqual(Object.keys(now), Object.keys(SPEC), 'and keep their order');
});

test('a malformed spec is refused, and refused before anything is written', async () => {
  const good = readFileSync(beatsPath, 'utf8');

  for (const [what, spec] of [
    ['no video.url', { ...SPEC, video: {} }],
    ['no beats', { ...SPEC, beats: [] }],
    ['a beat with no action', { ...SPEC, beats: [{ id: '01-open' }] }],
    ['a beat with no id', { ...SPEC, beats: [{ action: 'goto' }] }],
  ]) {
    const res = await put(spec);
    assert.equal(res.status, 400, `${what} is refused`);
    // "required"/"empty" are the pre-validateBeats checks (video.url, an empty
    // beats array); `missing "..."` is validateBeats itself, the real
    // per-action field validator ui/cli/doctor.mjs already runs.
    assert.match((await res.json()).error, /required|empty|missing "/,
      `${what} is refused with a reason, not a status code`);
    assert.equal(readFileSync(beatsPath, 'utf8'), good,
      `${what} left beats.json untouched`);
  }
});
