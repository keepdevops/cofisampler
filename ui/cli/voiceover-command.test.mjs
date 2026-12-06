// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 *   node --test ui/cli/voiceover-command.test.mjs
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { loadMatchingTimeline, voiceoverCommand } from './voiceover-command.mjs';
import { loadLearned } from '../../data/learned-store.mjs';

let root;
before(() => { root = mkdtempSync(join(tmpdir(), 'cofisample-voiceover-')); });
after(() => rmSync(root, { recursive: true, force: true }));

function profileAt(name, beats, opts = {}) {
  const dir = join(root, name);
  mkdirSync(join(dir, 'work'), { recursive: true });
  const beatsPath = join(dir, 'beats.json');
  writeFileSync(beatsPath, JSON.stringify({ beats }, null, 2));
  return {
    name,
    dir,
    beatsPath,
    spec: { beats, video: { url: 'http://127.0.0.1:9/' } },
    ...opts,
  };
}

test('matching timeline loads', () => {
  const beats = [{ id: 'a', action: 'hold' }, { id: 'b', action: 'click' }];
  const p = profileAt('match', beats);
  writeFileSync(join(p.dir, 'work', 'timeline.json'), JSON.stringify({
    beats: [
      { id: 'a', start: 0, end: 2 },
      { id: 'b', start: 2, end: 4 },
    ],
  }));
  const tl = loadMatchingTimeline(p.dir, beats);
  assert.equal(tl.beats.length, 2);
});

test('mismatched timeline beat ids refuse with a fix', () => {
  const beats = [{ id: 'a' }, { id: 'b' }];
  const p = profileAt('stale', beats);
  writeFileSync(join(p.dir, 'work', 'timeline.json'), JSON.stringify({
    beats: [{ id: 'a', start: 0, end: 1 }, { id: 'z', start: 1, end: 2 }],
  }));
  assert.throws(() => loadMatchingTimeline(p.dir, beats), /do not match beats\.json/);
});

test('corrupt timeline JSON refuses loudly', () => {
  const beats = [{ id: 'a' }];
  const p = profileAt('bad-tl', beats);
  writeFileSync(join(p.dir, 'work', 'timeline.json'), '{ nope');
  assert.throws(() => loadMatchingTimeline(p.dir, beats), /not valid JSON/);
});

test('no timeline is allowed — beats.json alone', () => {
  const beats = [{ id: 'a' }];
  const p = profileAt('none', beats);
  assert.equal(loadMatchingTimeline(p.dir, beats), null);
});

test('dry-run does not remember or write beats', async () => {
  const learned = join(root, 'learned-dry');
  mkdirSync(learned, { recursive: true });
  const beats = [
    { id: '01-open', action: 'hold', chapter: 'Home', caption: 'Home' },
    { id: '99-out', action: 'hold', caption: 'Done' },
  ];
  const p = profileAt('dry', beats);
  const digest = {
    title: 'Demo', brand: 'Demo', headings: ['Home'], buttons: ['Go'],
    help: [], sections: [],
  };
  const out = await voiceoverCommand({
    profile: p,
    flags: { 'dry-run': true, writer: 'heuristic', 'learned-dir': learned },
    digest,
    log: () => {},
  });
  assert.equal(out.remembered, false);
  assert.equal(out.path, null);
  assert.deepEqual(loadLearned('dry', { dir: learned }).phrases, {});
});

test('--speak names narrate and does not write audio', async () => {
  const learned = join(root, 'learned-speak');
  mkdirSync(learned, { recursive: true });
  const beats = [{ id: '01-open', action: 'hold', chapter: 'Home', caption: 'Home' }];
  const p = profileAt('speak', beats);
  const digest = {
    title: 'Demo', brand: 'Demo', headings: ['Home'], buttons: ['Go'],
    help: [], sections: [],
  };
  const logs = [];
  await voiceoverCommand({
    profile: p,
    flags: { speak: true, 'dry-run': true, writer: 'heuristic', 'learned-dir': learned },
    digest,
    log: (m) => logs.push(String(m)),
  });
  assert.match(logs.join('\n'), /narrate after --save/);
  assert.equal(existsSync(join(p.dir, 'work', 'narration.m4a')), false);
  assert.equal(existsSync(join(p.dir, 'dist', 'hero.mp4')), false);
});

test('successful run remembers phrases; --save updates narration only via apply', async () => {
  const learned = join(root, 'learned-save');
  mkdirSync(learned, { recursive: true });
  const beats = [
    { id: '01-open', action: 'hold', chapter: 'Home' },
    { id: '10-go', action: 'click', label: 'Launch', chapter: 'Home' },
  ];
  const p = profileAt('save-me', beats);
  const digest = {
    title: 'Demo · App',
    brand: 'Demo',
    headings: ['Home'],
    buttons: ['Launch'],
    help: [{ label: 'Launch', text: 'Starts the demo swarm' }],
    sections: [],
    description: 'Run agents from one place.',
  };
  const out = await voiceoverCommand({
    profile: p,
    flags: { save: true, writer: 'heuristic', 'learned-dir': learned },
    digest,
    log: () => {},
  });
  assert.equal(out.remembered, true);
  assert.ok(out.path);
  const store = loadLearned('save-me', { dir: learned });
  assert.ok(Object.keys(store.phrases).length > 0);
  const written = JSON.parse(readFileSync(p.beatsPath, 'utf8'));
  assert.equal(written.beats[0].id, '01-open');
  assert.equal(written.beats[0].action, 'hold');
  assert.ok(existsSync(`${p.beatsPath}.bak`));
});
