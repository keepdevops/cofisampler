// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The page a take is given to, and the prompter it is given from.
 *
 * Both are pure text, and both have a failure mode that only shows up with a
 * person already performing in front of it: a restart key that quietly does
 * nothing, or a caption whose apostrophes and angle brackets end the script tag
 * they were interpolated into and take the whole page with them.
 *
 *   node --test compute/present/present-page.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { presentHtml } from './present-page.mjs';
import { prompterCues } from '../../ui/cli/present-command.mjs';

// ── the page ────────────────────────────────────────────────────────────────

test('the countdown, the beep length and the retry budget all reach the page', () => {
  const html = presentHtml('file:///hero.mp4', { countdown: 5, beepSeconds: 0.2, takes: 4 });
  assert.match(html, /const TAKES = 4;/);
  assert.match(html, /let n = 5;/);
  assert.match(html, /const dur = 200 \/ 1000;/);
  assert.match(html, /src="file:\/\/\/hero\.mp4"/);
});

test('R and Esc are both wired — a take must be abandonable and restartable', () => {
  const html = presentHtml('file:///hero.mp4');
  assert.match(html, /e\.key === 'r' \|\| e\.key === 'R'/);
  assert.match(html, /cofisampleAbort\('escape'\)/);
  assert.match(html, /cofisampleRestart/);
});

test('a restart cancels the attempt it interrupts, so two do not play at once', () => {
  const html = presentHtml('file:///hero.mp4', { takes: 2 });
  assert.match(html, /running\.cancelled = true/);
  assert.match(html, /if \(attempt\.cancelled\) return;/);
});

test('prompter cues are serialised as data, never interpolated into markup', () => {
  const html = presentHtml('file:///hero.mp4', {
    prompter: [{ start: 0, end: 2, text: '</script><img onerror=x>' }],
  });
  // The text survives as a JSON string; what must NOT appear is a real closing
  // script tag, which would end the page's own script block early.
  assert.match(html, /const CUES = \[\{"start":0/);
  assert.equal(html.includes('</script><img'), false);
});

test('a page with no prompter still renders — the prompter is an aid, not a requirement', () => {
  const html = presentHtml('file:///hero.mp4');
  assert.match(html, /const CUES = \[\];/);
});

test('the page is navigated to as a file, never injected into about:blank', () => {
  // Regression. setContent leaves the document on about:blank, and Chromium
  // refuses to let about:blank load a file:// video: every take aborted with
  // "the video could not be decoded" before a word was said. The page is
  // written to disk and opened, with file-to-file access granted at launch.
  const src = readFileSync(new URL('./present-take.mjs', import.meta.url), 'utf8');
  assert.equal(src.includes('setContent('), false);
  assert.match(src, /\.goto\(pathToFileURL\(/);
  assert.match(src, /--allow-file-access-from-files/);
});

// ── the prompter's source ───────────────────────────────────────────────────

function withWork(timeline) {
  const root = mkdtempSync(join(tmpdir(), 'cofisample-prompter-'));
  const work = join(root, 'work');
  mkdirSync(work, { recursive: true });
  if (timeline != null) {
    writeFileSync(join(work, 'timeline.json'), timeline);
  }
  return { work, clean: () => rmSync(root, { recursive: true, force: true }) };
}

test('cues come off the timeline, which is the clock the played video runs on', () => {
  const { work, clean } = withWork(JSON.stringify({
    beats: [
      { id: 'a', start: 0, end: 2, caption: 'Meet it' },
      { id: 'b', start: 2, end: 5, caption: 'terse', narration: 'The longer spoken line.' },
      { id: 'c', start: 5, end: 8, caption: 'silent here', narration: false },
    ],
  }));
  try {
    const cues = prompterCues(work, () => {});
    assert.deepEqual(cues, [
      { start: 0, end: 2, text: 'Meet it' },
      { start: 2, end: 5, text: 'The longer spoken line.' },
    ]);
  } finally { clean(); }
});

test('a missing timeline is no prompter, not a failed take', () => {
  const { work, clean } = withWork(null);
  try {
    assert.deepEqual(prompterCues(work, () => {}), []);
  } finally { clean(); }
});

test('an unreadable timeline says so and still lets the take proceed', () => {
  const { work, clean } = withWork('{ not json');
  const said = [];
  try {
    assert.deepEqual(prompterCues(work, (m) => said.push(m)), []);
    assert.equal(said.length, 1);
    assert.match(said[0], /prompter/);
  } finally { clean(); }
});
