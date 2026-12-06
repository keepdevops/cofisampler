// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What every tour does with what cofisample has learned, in one place.
 *
 * load the store → turn it into refusals → walk → fold this walk in → save.
 *
 * That cycle used to live TWICE, in `compute/driver/ax-surface.mjs` and
 * `compute/driver/imgui-surface.mjs`, byte-identical apart from one parameter
 * name. And the browser path — `exploreApp`, which is most of the product — had
 * no copy at all, so every web tour started blind and forgot everything it
 * found. Both facts are the same defect: the cycle is not a property of a
 * driver, it is a property of touring an application.
 *
 * So it lives above the drivers, in the one place they meet (`walkApp` in
 * ui/cli/tour-command.mjs), and the surfaces went back to doing what their headers
 * say they do — the three live operations a walk needs against a real app.
 *
 * ── Learning still adds DATA, never a mechanism ───────────────────────────
 *
 * `refusalsFrom` returns plain strings for the `refuse` array that `--refuse`
 * already feeds, so a learned refusal and a typed one are indistinguishable
 * downstream, on purpose. Nothing here matches a label against anything. The
 * guard against one bad run blinding cofisample for ever is in `learned.mjs` — two
 * CONSECUTIVE observations, any success clearing the streak — not in whether the
 * evidence gets written.
 */

import { observe, refusalsFrom, derivePatterns } from './learned.mjs';
import {
  observeScreen, observeAnchor, observeRot, observeFlow, observeFlowWorth, observeSample, flowKey,
} from './learned-records.mjs';
import {
  loadLearned, saveLearned, loadAllLearned, loadPatterns, savePatterns,
  forgetLearned,
} from './learned-store.mjs';

/** Today, as the store writes dates. */
const today = () => new Date().toISOString().slice(0, 10);

/**
 * What earlier tours of this application found out.
 *
 * @param name  the profile name — the store is keyed on it
 * @param opts  { dir } for tests; absent means ~/.cofisample/learned
 * @returns { store, patterns, refuse } — refuse is plain labels, ready to merge
 *          with whatever the operator typed
 */
export function recall(name, opts = {}, log = () => {}) {
  const store = loadLearned(name, opts);
  const patterns = loadPatterns(opts);
  const refuse = refusalsFrom(store, patterns);
  for (const label of refuse) {
    log(`  · leaving "${label}" alone — cofisample learned it the hard way`);
  }
  return { store, patterns, refuse };
}

/**
 * Wipe one app's lessons so the next walk starts empty.
 *
 * beats.json is not touched — this is the store, not the script. The previous
 * file is kept as a .bak, same as a save. Cross-app patterns are rebuilt from
 * whatever stores remain, because leaving them in place would keep ranking
 * controls from an application we have just agreed to forget.
 */
export function forget(name, opts = {}, log = () => {}) {
  const path = forgetLearned(name, opts);
  try {
    savePatterns(derivePatterns(loadAllLearned(opts)), opts);
  } catch (err) {
    log(`  ⚠ could not rebuild patterns after forgetting: ${err.message}`);
  }
  if (path) log(`✓ forgot what was learned about ${name} — next walk starts empty`);
  else log(`nothing learned about ${name} yet`);
  return { wiped: Boolean(path), path };
}

/**
 * Fold this walk into the store and say what changed.
 *
 * Written without asking, by design — see the header.
 *
 * @param prior   the store `recall` returned, so "what did we know BEFORE this
 *                run" stays answerable for the report
 * @param o { lessons, screens, rots, alreadyKnown, opts, log, at }
 * @returns the store as saved
 */
export function remember(prior, o = {}) {
  const log = o.log || (() => {});
  const lessons = o.lessons || [];
  const screens = o.screens || [];
  const rots = o.rots || [];
  if (lessons.length === 0 && screens.length === 0 && rots.length === 0) return prior;

  const at = o.at || today();
  let store = prior;
  for (const lesson of lessons) store = observe(store, { ...lesson, at });
  for (const screen of screens) {
    store = observeScreen(store, screenRecord(screen, at));
    for (const anchor of anchorsIn(screen)) store = observeAnchor(store, { ...anchor, at });
    for (const sample of samplesIn(screen)) store = observeSample(store, { ...sample, at });
  }
  for (const rot of rots) store = observeRot(store, { ...rot, at });
  if (screens.length >= 2) {
    const walked = screens.map((s) => s.name);
    const routed = declaredRoute(screens);
    // A route the operator typed is the strongest evidence cofisample ever gets
    // about an application, and it arrives on the FIRST run — when every
    // discovered order still looks equally good. So it is kept as its own flow.
    // When the route was the whole tour (--path-only) the two sequences are one
    // record, and folding it twice would count a single walk as two.
    const same = routed.length >= 2 && flowKey(routed) === flowKey(walked);
    store = observeFlow(store, { screens: walked, at, declared: same });
    if (routed.length >= 2 && !same) {
      store = observeFlow(store, { screens: routed, at, declared: true });
    }
  }

  for (const label of refusalsFrom(store)) {
    if ((o.alreadyKnown || []).includes(label)) continue;
    // Never a surprise: a refusal that appears in a later run is explained in
    // the run that decided it.
    const rec = store.controls[label];
    log(`  · learned: "${label}" — refusing it from now on `
      + `(${rec.streak.outcome}, ${rec.streak.count} in a row)`);
  }

  try {
    saveLearned(store, o.opts);
    savePatterns(derivePatterns(loadAllLearned(o.opts)), o.opts);
  } catch (err) {
    // A tour that produced a video must not fail because a cache could not be
    // written. Loud, though — silence here is how cofisample would appear to stop
    // learning with nobody able to say when it started.
    log(`  ⚠ could not write what this tour learned: ${err.message}`);
  }
  return store;
}

/**
 * Record that the route just walked ended in something worth filming.
 *
 * Separate from `remember` and called after it, because whether a lap paid off
 * is not known until the walk is over and scored — `remember` runs while the
 * evidence is still arriving. Kept here rather than in agent-command.mjs so that
 * loading and saving the store stays in the one module that does it, which is the
 * whole reason this file exists.
 *
 * Annotates only; it never creates a flow. A route that no walk produced must not
 * be able to appear in the store because a lap scored well.
 *
 * @param name  the profile name — the store is keyed on it
 * @param o { screens, at, opts, log }
 */
export function reinforce(name, o = {}) {
  const log = o.log || (() => {});
  const store = loadLearned(name, o.opts);
  const next = observeFlowWorth(store, { screens: o.screens || [], at: o.at || today() });
  if (next === store) return store;
  try {
    saveLearned(next, o.opts);
  } catch (err) {
    // Same rule as remember(): a lap that produced a video must not fail because
    // a cache could not be written, but silence here is how cofisample would appear
    // to stop learning with nobody able to say when it started.
    log(`  ⚠ could not write what this lap was worth: ${err.message}`);
  }
  return next;
}

/**
 * The screens this walk reached because the operator named them.
 *
 * `walkRoute` stamps `kind: 'route'` on every screen a `--path` reached, so the
 * declared sequence is read back off the screens themselves rather than passed
 * down from the flags. That keeps this driver-blind, the way `screenRecord` is:
 * a native walk simply has no route screens and gets an empty list.
 *
 * The home screen leads it because a flow is only meaningful from where the
 * tour starts, and it is what `orderScreensByFlow` matches its first element
 * against.
 */
function declaredRoute(screens = []) {
  const routed = screens.slice(1).filter((s) => s?.kind === 'route').map((s) => s.name);
  return routed.length === 0 ? [] : [screens[0]?.name, ...routed].filter(Boolean);
}

/**
 * One screen, as the store keeps it.
 *
 * Driver-blind: both explorers return the same `{ name, kind, selector, text,
 * digest }` shape, which is the contract `planTour` already reads, so this needs
 * no branch for where the screen came from.
 */
function screenRecord(screen, at) {
  const digest = screen?.digest || {};
  return {
    name: screen?.name,
    signature: screen?.signature || null,
    headings: digest.headings || [],
    // What the screen SAYS about itself, which is what a later query matches on.
    copy: [digest.title, digest.brand, digest.lede, ...(digest.copy || [])].filter(Boolean),
    via: screen?.text || screen?.selector
      ? { kind: screen.kind || null, selector: screen.selector || null, text: screen.text || null }
      : null,
    at,
  };
}

/** Every kind of control a probe reports. Mirrors KINDS in compute/repair/repair.mjs. */
const PROBE_KINDS = ['buttons', 'tabs', 'inputs', 'checkboxes', 'radios', 'selects', 'ports'];

/**
 * What each control on a screen was anchored to, and by which strategy.
 *
 * `selectorHow` is stamped by `resolveSelectors` when it picks. Recording it now
 * is what makes a later failure interpretable: the dead selector says nothing,
 * but "this app broke a `testid` anchor" is a fact the next probe can act on.
 */
function anchorsIn(screen) {
  const out = [];
  for (const kind of PROBE_KINDS) {
    for (const el of (screen?.probe?.[kind] || [])) {
      if (!el?.selector || !String(el.text ?? '').trim()) continue;
      out.push({ label: el.text, selector: el.selector, strategy: el.selectorHow || null });
    }
  }
  return out;
}

/**
 * What each text field on a screen actually held.
 *
 * Recorded as DATA so the next tour types it. A one-line name box is not a
 * sample — too short to tell a later planner anything — and an empty field is
 * absence of evidence, not evidence the field is empty.
 */
function samplesIn(screen) {
  const out = [];
  for (const el of (screen?.probe?.inputs || [])) {
    const body = String(el.text ?? el.value ?? '').trim();
    if (body.length < 8 || !el.selector) continue;
    out.push({ kind: 'type', selector: el.selector, text: body });
  }
  return out;
}

/**
 * Which anchors a capture's failures say have rotted.
 *
 * A failure only proves a selector is dead. It becomes evidence about a
 * STRATEGY when the store can say which strategy produced it — so this reports
 * nothing unless the beat's selector is the one the store recorded, which is
 * also what stops a beat that failed for some other reason (a disabled control,
 * a screen that never loaded) from being blamed on how it was anchored.
 *
 * @param store    the recalled store
 * @param beats    the cut that was captured
 * @param failures timeline.failures — [{ id, error }]
 */
export function rotsFrom(store, beats = [], failures = []) {
  const byId = new Map((beats || []).map((b) => [b.id, b]));
  const out = [];
  for (const failure of failures || []) {
    const beat = byId.get(failure?.id);
    const label = beat?.label || beat?.text;
    const rec = label ? store?.anchors?.[label] : null;
    if (!rec?.chose?.strategy) continue;
    if (rec.chose.selector !== beat.selector) continue;
    out.push({ label, selector: beat.selector, strategy: rec.chose.strategy });
  }
  return out;
}

/**
 * Record one control's outcome, replacing any earlier word about it.
 *
 * The LAST word wins. aigui's Debug window both revealed a screen and then could
 * not be recovered from, earning an `ok` and an `unrecoverable` in one pass;
 * keeping both let whichever was read first decide, and the first is the
 * flattering one. A control that cost the walk its place is a trap whatever it
 * showed on the way in. Lifted verbatim from `learn()` in
 * compute/driver/native-explore.mjs so both explorers record the same way.
 *
 * Keyed on selector, because one screen can hold two controls with one label.
 */
export function lessonsInto(lessons, lesson) {
  // An unlabelled control cannot be refused — `refusalsFrom` yields labels and
  // `mayOperate` matches on them — so recording it would be evidence nothing
  // can ever act on.
  if (!String(lesson?.label ?? '').trim()) return lessons;
  const at = lessons.findIndex((l) => l.selector === lesson.selector);
  if (at === -1) lessons.push(lesson);
  else lessons[at] = lesson;
  return lessons;
}
