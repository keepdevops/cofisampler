import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fingerprint, compareFingerprint, hasEvidence } from './fingerprint.mjs';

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
