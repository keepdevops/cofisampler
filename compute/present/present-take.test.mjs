// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * A take, tested without a camera, a browser, or a presenter.
 *
 * The page reports four things — started, ended, restarted, abandoned — and this
 * file is about the one reduction that matters: which `started` timestamp the
 * trim is later handed. Every retry lands in the same raw recording, so picking
 * the wrong one aligns the finished take to a performance that was thrown away.
 *
 *   node --test compute/present/present-take.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bindTake, runTake } from './present-take.mjs';

/** A stand-in for a Playwright page: collects bindings, records the navigation. */
function fakePage() {
  const bound = new Map();
  return {
    bound,
    gotoUrl: null,
    exposeBinding(name, fn) { bound.set(name, fn); },
    async goto(url) { this.gotoUrl = url; },
    /** What the page would call, from the presenter's side. */
    fire(name, ...args) { return bound.get(name)(null, ...args); },
  };
}

function scratch() {
  const dir = mkdtempSync(join(tmpdir(), 'cofisample-take-'));
  return { dir, video: join(dir, 'hero.mp4'), page: join(dir, 'take.html') };
}

// ── what the page reports ───────────────────────────────────────────────────

test('every callback the page can make is bound — an unbound one throws in the page', () => {
  const page = fakePage();
  bindTake(page);
  for (const name of ['cofisampleStarted', 'cofisampleEnded', 'cofisampleAbort', 'cofisampleRestart']) {
    assert.equal(page.bound.has(name), true, `${name} is not bound`);
  }
});

test('a finished take reports when it started and that there was one attempt', async () => {
  const page = fakePage();
  const { state, finished } = bindTake(page);
  page.fire('cofisampleStarted', 1000);
  page.fire('cofisampleEnded', 1030);
  await finished;
  assert.equal(state.startedAt, 1000);
  assert.equal(state.attempts, 1);
  assert.equal(state.aborted, null);
});

test('a restart keeps the LAST start — the earlier attempt is dead file, not the take', async () => {
  const page = fakePage();
  const { state, finished } = bindTake(page);
  page.fire('cofisampleStarted', 1000);   // fluffed
  page.fire('cofisampleStarted', 5000);   // the keeper
  page.fire('cofisampleEnded', 5030);
  await finished;
  // Aligning to 1000 would trim to the abandoned attempt: the finished video
  // would play the discarded performance, in sync, and look entirely correct.
  assert.equal(state.startedAt, 5000);
  assert.equal(state.attempts, 2);
});

test('a restart is announced, so the count on screen and the count in the log agree', () => {
  const page = fakePage();
  const lines = [];
  bindTake(page, (m) => lines.push(m));
  page.fire('cofisampleRestart', 2);
  assert.match(lines.join('\n'), /take 2/);
});

test('abandoning gives a reason and resolves — Esc must not hang the terminal', async () => {
  const page = fakePage();
  const { state, finished } = bindTake(page);
  page.fire('cofisampleAbort', 'the video could not be decoded');
  await finished;
  assert.equal(state.aborted, 'the video could not be decoded');
});

// ── driving the page ────────────────────────────────────────────────────────

test('the page is written to disk and navigated to as a file:// URL', async () => {
  const s = scratch();
  const page = fakePage();
  const run = runTake({
    page, video: s.video, pagePath: s.page,
    countdown: 3, takes: 3, prompter: [], guardMs: 5000,
  });
  page.fire('cofisampleStarted', 1000);
  page.fire('cofisampleEnded', 1030);
  await run;
  assert.match(page.gotoUrl, /^file:\/\//);
  // setContent would leave the page on about:blank, which cannot load a file://
  // video — the take would abort before anyone said a word.
  const html = readFileSync(s.page, 'utf8');
  assert.match(html, /<video/);
  rmSync(s.dir, { recursive: true, force: true });
});

test('a page that never reports anything is abandoned by the guard, not waited on forever', async () => {
  const s = scratch();
  const state = await runTake({
    page: fakePage(), video: s.video, pagePath: s.page,
    countdown: 3, takes: 3, prompter: [], guardMs: 10,
  });
  assert.match(state.aborted, /stopped responding/);
  assert.equal(state.startedAt, null);
  rmSync(s.dir, { recursive: true, force: true });
});

test('a real abort keeps its own reason rather than being relabelled by the guard', async () => {
  const s = scratch();
  const page = fakePage();
  const run = runTake({
    page, video: s.video, pagePath: s.page,
    countdown: 3, takes: 3, prompter: [], guardMs: 10,
  });
  page.fire('cofisampleAbort', 'the video could not be decoded');
  const state = await run;
  assert.equal(state.aborted, 'the video could not be decoded');
  rmSync(s.dir, { recursive: true, force: true });
});

test('the guard timer is cleared, so a quick take does not hold the process open', async () => {
  const s = scratch();
  const page = fakePage();
  // An hour of guard. If the timer outlived the take, this test file would sit
  // there for it rather than exiting — which is exactly the bug being pinned.
  const run = runTake({
    page, video: s.video, pagePath: s.page,
    countdown: 3, takes: 3, prompter: [], guardMs: 3_600_000,
  });
  page.fire('cofisampleStarted', 1000);
  page.fire('cofisampleEnded', 1030);
  await run;
  rmSync(s.dir, { recursive: true, force: true });
});
