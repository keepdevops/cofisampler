/**
 * Is the application answering this URL the one the profile was built for?
 *
 * Every other stage already asks its own version of this question. `render.sh`
 * refuses a `base.degapped.mp4` whose timeline is not marked degapped;
 * `narrate.mjs` refuses a stale cut; `app-summary.mjs` distrusts a timeline
 * whose beat ids no longer match beats.json. The application itself was the one
 * input nobody checked.
 *
 * 2026-08-10: two Gradio apps in the same repository both serve port 7860. The
 * profile had been scaffolded against `distill.launch_ui`; `distill.eval_gradio`
 * was running. `doctor` passed, `capture` ran to completion, and the result was
 * a full recording of the wrong application — 25 failed beats, no error that
 * named the cause, and seven minutes to find by reading tab labels.
 *
 * ── What this refuses, and what it deliberately does not ───────────────────
 *
 * Only wholesale disagreement counts. An app that grew a tab, dropped one, or
 * renamed itself is the same app and must pass, because a false refusal is
 * worse than no check at all: it teaches people to delete the fingerprint, and
 * then the real mismatch sails through. Screens decide; the title is reported
 * but never refuses on its own, since it is the field most likely to be stale
 * or generic.
 */

import { bareLabel } from './refusals.mjs';

/**
 * Below this share of the recorded screens still present, these are not the
 * same application. The pair that motivated this overlapped on one tab out of
 * seven — both had a "Help" — so the bar sits well above coincidence and well
 * below "every screen survived a release".
 */
export const MIN_COVERAGE = 0.5;

/**
 * Fewer recorded screens than this and the overlap means nothing: a
 * single-screen app that renamed its one tab would read as a total mismatch.
 * With too little evidence this reports and does not refuse.
 */
export const MIN_SCREENS = 3;

/** Screen names as a person reads them: decoration, case and spacing removed. */
const key = (label) => bareLabel(label).toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * What to remember about an application, taken from a probe that already ran.
 *
 * @param probe  a probePage result
 * @returns { title, ready, nav }
 */
export function fingerprint(probe = {}) {
  const copy = probe.copy || {};
  return {
    title: copy.title || probe.title || null,
    ready: probe.ready || null,
    nav: (copy.nav || []).filter(Boolean).slice(0, 24),
  };
}

/**
 * Is there enough on this page yet to judge which application it is?
 *
 * The first version of this check ran the instant the ready selector became
 * visible. Gradio had painted `main` but not the tabs, and sets document.title
 * from script later still — so the fingerprint read as empty, "no evidence" let
 * it through, and the wrong application was filmed anyway. A guard that only
 * fires once the app is warm is worse than no guard, because it passes every
 * time you test it.
 *
 * Either signal alone is enough: waiting for both would keep the check asleep
 * for precisely as long as the bug needs to get past it.
 */
export function hasEvidence(fp) {
  const f = fp || {};
  return Boolean((f.nav || []).length > 0 || (f.title && String(f.title).trim()));
}

/**
 * Compare what was recorded at scaffold time with what is answering now.
 *
 * @param recorded  the profile's fingerprint, or null/absent
 * @param observed  a fingerprint of the live page
 * @returns { refuse, reason, warnings, coverage }
 *          `refuse` false with warnings is the common case and is not a
 *          failure — applications change, and saying so is the point.
 */
export function compareFingerprint(recorded, observed) {
  const out = { refuse: false, reason: null, warnings: [], coverage: null };

  const was = recorded || {};
  const now = observed || {};
  const wasNav = (was.nav || []).map(key).filter(Boolean);
  const nowNav = (now.nav || []).map(key).filter(Boolean);

  // Nothing recorded: every profile scaffolded before this existed. Nothing
  // observed: a page that has not finished rendering. Neither is evidence, and
  // turning a slow app into a wrong-app error sends someone hunting for a
  // problem that is not there.
  if (wasNav.length === 0 && !was.title) return out;
  if (nowNav.length === 0 && !now.title) return out;

  if (was.title && now.title && key(was.title) !== key(now.title)) {
    out.warnings.push(
      `title changed: profile recorded "${was.title}", the page says "${now.title}"`);
  }
  if (was.ready && now.ready && was.ready !== now.ready) {
    out.warnings.push(`ready selector changed: "${was.ready}" → "${now.ready}"`);
  }

  if (wasNav.length < MIN_SCREENS) return out;

  const present = new Set(nowNav);
  const kept = wasNav.filter((n) => present.has(n));
  out.coverage = kept.length / wasNav.length;
  if (out.coverage >= MIN_COVERAGE) {
    const gone = wasNav.length - kept.length;
    if (gone > 0) out.warnings.push(`${gone} of ${wasNav.length} recorded screen(s) are not on the page`);
    return out;
  }

  // Name both applications: without them the reader cannot tell which of the
  // two is the one that should not be running.
  const missing = was.nav.filter((n) => !present.has(key(n))).slice(0, 4);
  out.refuse = true;
  out.reason = [
    `this profile was scaffolded against "${was.title || 'a different application'}"`,
    `  the page answering now says "${now.title || '(no title)'}"`,
    `  ${kept.length} of ${wasNav.length} recorded screen(s) are present`
      + (missing.length ? ` — missing ${missing.map((m) => `"${m}"`).join(', ')}` : ''),
    '  start the right application, or re-scaffold:  cofisample init --url <url> --force',
  ].join('\n');
  return out;
}
