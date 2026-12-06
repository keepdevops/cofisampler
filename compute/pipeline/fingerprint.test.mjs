// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fingerprint, compareFingerprint, hasEvidence, readyToJudge, judgeFingerprint,
} from './fingerprint.mjs';

// The two applications that were both answering http://localhost:7860 on
// 2026-08-10. The profile was scaffolded against the first; the second was
// running when `capture` was invoked, and every beat that ran, ran fine.
const LAUNCHER = {
  title: 'Distillation Launcher',
  ready: 'main',
  nav: ['Configure & Launch', 'Data Prep', 'Domain Synthesis', 'Eval',
    'Expert Pipeline', 'Live Logs', 'Help'],
};
const EVALUATOR = {
  title: 'Universal Model Evaluator',
  ready: 'main',
  nav: ['📋 Model Info', '✨ Generate', '🧪 Batch Eval', '📦 Export',
    '🏆 Golden Pipeline', '🧲 Magpie Synth', '📐 Algorithms', '📖 Help'],
};

/* ── Refusals: what it will NOT do ────────────────────────────────────────── */

test('a profile with no fingerprint recorded is never refused', () => {
  // Every profile scaffolded before this existed has none. A check that
  // refuses them all would be removed within a day, and rightly.
  assert.equal(compareFingerprint(null, EVALUATOR).refuse, false);
  assert.equal(compareFingerprint(undefined, EVALUATOR).refuse, false);
  assert.equal(compareFingerprint({}, EVALUATOR).refuse, false);
});

test('an app that merely grew a tab is not refused', () => {
  // A false refusal is worse than no check: it teaches people to delete the
  // fingerprint, and then the real mismatch sails through.
  const grown = { ...LAUNCHER, nav: [...LAUNCHER.nav, 'Experiments'] };
  const out = compareFingerprint(LAUNCHER, grown);
  assert.equal(out.refuse, false);
});

test('an app that renamed itself but kept its screens is not refused', () => {
  const renamed = { ...LAUNCHER, title: 'Distillation Launcher v2' };
  const out = compareFingerprint(LAUNCHER, renamed);
  assert.equal(out.refuse, false);
  assert.ok(out.warnings.some((w) => /title/i.test(w)), 'but it is worth saying');
});

test('an app that dropped one screen is not refused', () => {
  // Screens come and go across a release. Only wholesale disagreement is
  // evidence that this is a different application.
  const trimmed = { ...LAUNCHER, nav: LAUNCHER.nav.slice(0, 6) };
  assert.equal(compareFingerprint(LAUNCHER, trimmed).refuse, false);
});

test('nothing observed is not evidence of anything', () => {
  // A page that has not finished rendering reports no nav. Refusing there
  // would turn a slow app into a wrong-app error, which sends someone hunting
  // for a problem that is not there.
  assert.equal(compareFingerprint(LAUNCHER, { title: '', ready: null, nav: [] }).refuse, false);
  assert.equal(compareFingerprint(LAUNCHER, null).refuse, false);
});

/* ── The failure it exists for ────────────────────────────────────────────── */

test('a different application answering the same URL is refused', () => {
  const out = compareFingerprint(LAUNCHER, EVALUATOR);
  assert.equal(out.refuse, true);
  // The message has to name both, or the reader cannot tell which one is wrong.
  assert.match(out.reason, /Distillation Launcher/);
  assert.match(out.reason, /Universal Model Evaluator/);
});

test('the refusal says what to do about it', () => {
  // Error messages here name the fix, not just the fault.
  const out = compareFingerprint(LAUNCHER, EVALUATOR);
  assert.match(out.reason, /cofisample init|re-scaffold/i);
});

test('a shared screen name is not enough to pass', () => {
  // Both applications have a "Help" tab. One tab in common is coincidence, not
  // identity — this is exactly the overlap the real pair had.
  const out = compareFingerprint(LAUNCHER, EVALUATOR);
  assert.equal(out.refuse, true, 'Help alone must not rescue it');
});

test('an app rebuilt with entirely new screens is refused even under its own name', () => {
  // The title can be stale in the fingerprint or generic ("Gradio"). Screens
  // are the stronger signal, so they decide on their own.
  const rebuilt = { ...LAUNCHER, nav: EVALUATOR.nav };
  assert.equal(compareFingerprint(LAUNCHER, rebuilt).refuse, true);
});

/* ── Reading a fingerprint off a probe ────────────────────────────────────── */

test('a fingerprint is taken from what the probe already collected', () => {
  const fp = fingerprint({
    ready: 'main',
    title: 'Distillation Launcher',
    copy: { title: 'Distillation Launcher', nav: LAUNCHER.nav },
  });
  assert.equal(fp.title, 'Distillation Launcher');
  assert.equal(fp.ready, 'main');
  assert.deepEqual(fp.nav, LAUNCHER.nav);
});

test('a probe with nothing to fingerprint yields a fingerprint that refuses nothing', () => {
  const fp = fingerprint({});
  assert.equal(compareFingerprint(fp, EVALUATOR).refuse, false);
});

test('screen names are compared the way a person reads them', () => {
  // Emoji, case and spacing are decoration. "📋 Model Info" and "Model Info"
  // are the same screen, and a fingerprint that disagreed would refuse an app
  // that merely restyled its tabs.
  const decorated = { ...LAUNCHER, nav: LAUNCHER.nav.map((n) => `✨ ${n.toUpperCase()}  `) };
  assert.equal(compareFingerprint(LAUNCHER, decorated).refuse, false);
});

/* ── Waiting for evidence ─────────────────────────────────────────────────── */

test('a page that has not rendered yet is not evidence, and says which', () => {
  // The first attempt at this check ran the instant `main` became visible.
  // Gradio had painted the landmark but not the tabs or document.title, so the
  // fingerprint read as empty, "no evidence" let it through, and the wrong app
  // was filmed anyway. A guard that only fires once the app is warm is worse
  // than no guard: it works when you test it and not when it matters.
  assert.equal(hasEvidence({ title: null, ready: 'main', nav: [] }), false);
  assert.equal(hasEvidence({ title: '', ready: 'main', nav: [] }), false);
  assert.equal(hasEvidence(null), false);
});

test('screens alone are evidence, and so is a title alone', () => {
  // Gradio sets document.title late, so nav often arrives first. Requiring
  // both would keep the check asleep for exactly as long as the bug needs.
  assert.equal(hasEvidence({ title: null, nav: ['Data Prep', 'Eval'] }), true);
  assert.equal(hasEvidence({ title: 'Distillation Launcher', nav: [] }), true);
});

/* ── A half-painted nav is not a different application ─────────────────────── */

// coverr.co, 2026-09-03. `ready: 'body'` is visible immediately and the title
// is server-rendered, so hasEvidence() was satisfied on the first poll — while
// the eight AI Studio items were still to paint. One of them had arrived.
const COVERR = {
  title: 'Download Free HD & 4K Stock Videos, Music & AI Tools',
  ready: 'body',
  nav: ['AI Studio', 'Video Generator', 'Coverr Recreate', 'Video Upscaler',
    'Auto Subtitles', 'Images Generator', 'Image Upscaler', 'Music Generator'],
};

test('a nav still painting is too little to judge, and does not refuse', () => {
  // The refusal that fired here named the SAME title on both lines and told
  // the operator to "start the right application" — of an app that was
  // already running. A false refusal teaches people to delete the
  // fingerprint, and then the real mismatch sails through.
  const half = { ...COVERR, nav: ['AI Studio'] };
  const out = compareFingerprint(COVERR, half);
  assert.equal(out.refuse, false);
  assert.match(out.warnings.join('\n'), /too little|not judged|cannot/i);
});

test('the same rule that needs 3 recorded screens needs 3 observed ones', () => {
  const two = { ...COVERR, nav: ['AI Studio', 'Video Generator'] };
  assert.equal(compareFingerprint(COVERR, two).refuse, false);
});

test('an app showing its own screens is still refused, painted or not', () => {
  // The Gradio pair is the case this must keep catching: the wrong app
  // renders ITS full nav, so there is plenty to disagree with.
  assert.equal(compareFingerprint(LAUNCHER, EVALUATOR).refuse, true);
  // Even three screens of someone else's is enough.
  const threeOther = { ...EVALUATOR, nav: ['📋 Model Info', '✨ Generate', '🧪 Batch Eval'] };
  assert.equal(compareFingerprint(LAUNCHER, threeOther).refuse, true);
});

test('the wait is for what decides: screens, when the profile recorded screens', () => {
  // capture polls until this is true. It broke out on the title alone, which
  // on a server-rendered page is true before the first nav item exists —
  // so the comparison ran against a nav of one and refused the right app.
  assert.equal(readyToJudge(COVERR, { title: COVERR.title, nav: [] }), false);
  assert.equal(readyToJudge(COVERR, { title: COVERR.title, nav: ['AI Studio'] }), false);
  assert.equal(readyToJudge(COVERR, COVERR), true);
  // Nothing at all is still nothing: hasEvidence governs, and capture logs it.
  assert.equal(readyToJudge(COVERR, { title: '', nav: [] }), false);
});

test('a profile with no screens to compare waits only for a title', () => {
  // Nothing would ever paint three screens for it, so waiting on them would
  // spend the whole budget every run and check nothing at the end of it.
  const oneScreen = { title: 'Kiosk', ready: 'body', nav: ['Home'] };
  assert.equal(readyToJudge(oneScreen, { title: 'Kiosk', nav: [] }), true);
  assert.equal(readyToJudge(null, { title: 'Kiosk', nav: [] }), true);
});

/* ── The wait: a refusal has to survive it ─────────────────────────────────── */

// coverr.co paints its top-level nav first and REPLACES it with the AI Studio
// submenu about a second later. Both are ≥ MIN_SCREENS, so "enough screens to
// judge" was true at 0ms — against a nav that shares one name with the eight
// recorded. Measured with `probe --settle 0 / 1.5`:
const COVERR_EARLY = { title: COVERR.title, ready: 'body', nav: ['AI Studio', 'Free Stock', 'Marketing Studio New', 'API', 'Pricing'] };

test('a disagreement gets the whole wait before it becomes a refusal', async () => {
  const reads = [COVERR_EARLY, COVERR_EARLY, COVERR];
  let i = 0;
  const out = await judgeFingerprint({
    recorded: COVERR,
    read: async () => reads[Math.min(i++, reads.length - 1)],
    wait: async () => {},
  });
  assert.equal(out.verdict.refuse, false);
  assert.equal(out.reads, 3);
});

test('agreement is final, and costs one read', async () => {
  let n = 0;
  const out = await judgeFingerprint({
    recorded: COVERR,
    read: async () => { n += 1; return COVERR; },
    wait: async () => { throw new Error('must not wait once it agrees'); },
  });
  assert.equal(out.verdict.refuse, false);
  assert.equal(n, 1);
});

test('an app that never agrees is still refused, after the whole wait', async () => {
  let n = 0;
  const out = await judgeFingerprint({
    recorded: LAUNCHER,
    read: async () => { n += 1; return EVALUATOR; },
    wait: async () => {},
    tries: 5,
  });
  assert.equal(out.verdict.refuse, true);
  assert.equal(n, 5);
});

test('a page that says nothing for the whole wait is reported, not judged', async () => {
  const out = await judgeFingerprint({
    recorded: LAUNCHER,
    read: async () => ({ title: null, ready: 'main', nav: [] }),
    wait: async () => {},
    tries: 3,
  });
  assert.equal(out.verdict, null);
  assert.equal(out.seen.title, null);
});
