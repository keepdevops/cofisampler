// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Look at an application and report what could be filmed.
 *
 * This is the "connect to any app" step: cofisample opens the URL headless and
 * reports the handles it can drive — a readiness selector, buttons, tabs, text
 * inputs, and scrollable regions — each with a selector stable enough to put in
 * a beat. scaffold.mjs turns that into a working profile.
 *
 * Selector preference, most to least stable:
 *   #id  →  [data-testid]  →  [aria-label]  →  tag.first-class  →  none
 * An element with no stable selector is reported with `selector: null` and a
 * `text` instead, which the built-in actions can still match on.
 *
 * Same-origin iframes are walked too, and their elements carry a `frame`
 * selector — the handle a beat needs to reach inside. Cross-origin frames are
 * unreadable and are reported as such rather than silently skipped.
 */

import { pageHelpers, OVERLAY_OWNER_SRC } from './page-helpers.mjs';
import { chromium } from 'playwright-core';
import { resolveExecutable } from '../pipeline/browser.mjs';
import { collectCopy } from './evidence.mjs';
import { collectControls } from './probe-controls.mjs';
import { harvestSelectOptions } from './explore-options.mjs';
import { resolveSelectors } from './selector-rank.mjs';
import { dismissConsent } from '../pipeline/consent.mjs';
import { collectorArgs, assertComplete } from './descriptor.mjs';
import { resolveActions } from '../actions/builtin.mjs';

// Candidates for "the app has booted", in descending order of specificity.
const READY_CANDIDATES = ['#root', '#app', '[role="main"]', 'main', 'body'];

// 24, not 8: a toolbar of File / Help / Settings / mode tabs fills eight
// slots in DOM order before the Generate and Fix buttons a hero video is
// supposed to press. The cap is a noise bound, not a uniqueness rule — every
// usable control still has to be *seen* before plan.mjs can film it.
const MAX_PER_KIND = 24;

// How long to let the page settle before collecting. Override with --settle.
export const DEFAULT_SETTLE_MS = 1500;

/**
 * The in-page collector. Runs in the browser, so it must be self-contained —
 * no imports, no closures over Node values.
 *
 * `attrs` is DESCRIPTOR_ATTRS, serialised in as an argument rather than
 * restated here. WHICH attributes exist is knowledge, and knowledge retyped
 * inside three separate `page.evaluate` bodies is knowledge that drifts — it
 * did, and the third-party press policy inverted for every button and tab. The
 * loop stays here; the list arrives.
 */
/* c8 ignore start — executes in the page, not under the test runner */
function collect({
  maxPerKind, attrs, readerSrc, visibleSrc, disabledSrc, coveredSrc, deepQuerySrc,
  tabCandidates, isTabSrc,
}) {
  // Rebuilt from the source that arrived with the arguments; the definition
  // lives in compute/explore/page-helpers.mjs. Every query below goes through it, because
  // `document.querySelectorAll` stops at every shadow boundary and a Bokeh or
  // Panel app puts every widget behind one — the light DOM of such a page is
  // genuinely empty, so the probe reported nothing and nothing looked wrong.
  const deepQueryAll = new Function(`return (${deepQuerySrc})`)();
  // What counts as ONE tab, from compute/explore/page-helpers.mjs. Written out here as
  // `.tab`, it matched no Bokeh strip and this file and explore-nav.mjs each
  // had their own idea of the answer.
  const isTab = new Function(`return (${isTabSrc})`)();

  const path = (el) => {
    const parts = [];
    let node = el;
    while (node && node !== document.body && parts.length < 8) {
      const parent = node.parentElement;
      if (!parent) break;
      const n = Array.from(parent.children).indexOf(node) + 1;
      parts.unshift(`${node.tagName.toLowerCase()}:nth-child(${n})`);
      if (parent.id && !/^[0-9]/.test(parent.id)) {
        parts.unshift(`#${CSS.escape(parent.id)}`);
        break;
      }
      node = parent;
    }
    return parts.length ? parts.join(' > ') : null;
  };

  /**
   * A selector that resolves to THIS element and no other.
   *
   * Every strategy is proved against the document before it is returned — the
   * same rule `sel()` in probe-controls.mjs enforces, and for the same reason.
   * Returning a merely-PLAUSIBLE selector reads like belt-and-braces caution
   * and is not: a caller resolves it with `.first()`, so a selector shared by
   * five elements silently means four of them can never be reached.
   *
   * The case that forced it here: UI kits that hash a class per component
   * (Svelte, and Gradio on top of it) put the SAME class on every button in a
   * tab strip — and Gradio renders that strip twice, once aria-hidden and 1px
   * tall to reserve layout width so it does not reflow when the selected tab
   * goes bold. `button.svelte-11gaq1` matched eight elements; `.first()` found
   * the 1px decoy, which reports visible (it has a client rect) but can never
   * satisfy an actionability check. Every tab click died on an 8s timeout, so a
   * seven-tab application toured as one screen.
   */
  const sel = (el) => {
    const uniq = (s) => {
      if (!s) return null;
      let m;
      try { m = deepQueryAll(document, s); } catch { return null; }
      return m.length === 1 && m[0] === el ? s : null;
    };
    /** Unique once the element's own label is applied, the way callers use it. */
    const withText = (s) => {
      if (!s) return null;
      let m;
      try { m = deepQueryAll(document, s); } catch { return null; }
      const mine = (el.innerText || '').trim();
      if (!mine) return null;
      const hits = m.filter((n) => (n.innerText || '').trim() === mine);
      return hits.length === 1 && hits[0] === el ? s : null;
    };

    // Every strategy that proves unique is reported, not just the first. Which
    // of them survives a re-render is decided in Node by
    // compute/explore/selector-rank.mjs — this cannot import it, because the whole body is
    // serialised into the page where module scope does not exist.
    const out = [];
    const add = (how, token, candidate) => {
      const s = uniq(candidate);
      if (s) out.push({ how, token: token ?? null, selector: s });
    };

    if (el.id && !/^[0-9]/.test(el.id)) add('id', el.id, `#${CSS.escape(el.id)}`);

    const testid = el.getAttribute('data-testid') || el.getAttribute('data-test-id');
    if (testid) add('testid', testid, `[data-testid="${testid}"]`);

    // The stable name is often one node UP — a framework that generates the
    // element's own id or name frequently still lets an author label the
    // wrapper. Three levels, past which the testid names a section rather than
    // this control.
    let up = el.parentElement;
    for (let i = 0; i < 3 && up && up !== document.body; i += 1) {
      const t = up.getAttribute('data-testid') || up.getAttribute('data-test-id');
      if (t) {
        add('ancestor-testid', t, `[data-testid="${t}"] ${el.tagName.toLowerCase()}`);
        break;
      }
      up = up.parentElement;
    }

    const aria = el.getAttribute('aria-label');
    if (aria && aria.length < 40) add('aria', aria, `[aria-label="${aria}"]`);

    const cls = (el.className || '').toString().trim().split(/\s+/)
      .filter((c) => c && !/^(is-|has-)/.test(c) && !/\d{3,}/.test(c))[0];
    if (cls) {
      add('class', null, `${el.tagName.toLowerCase()}.${cls}`);
      // A shared class is still the best HANDLE a tab strip has — what it is
      // not is unique. Pairing it with the role narrows it past the aria-hidden
      // duplicate without falling all the way back to a positional path.
      const role = el.getAttribute('role');
      if (role) add('class-role', null, `${el.tagName.toLowerCase()}.${cls}[role="${role}"]`);
      // Callers resolve a selector as `.filter({hasText}).first()`, so a shared
      // class is enough PROVIDED the label picks exactly one element out of it.
      // Preferring that over the positional path below is not a nicety: a path
      // is captured now and clicked later, and an app that rebuilds its DOM in
      // between (Gradio does, on every tab switch) invalidates the nth-child
      // indices — the click then lands on whatever moved into that slot.
      //
      // Deliberately counts ALL matches, including aria-hidden twins. Excluding
      // them here would hand back a selector whose `.first()` is the decoy,
      // which is the exact bug the uniqueness proof above exists to stop.
      const t = withText(`${el.tagName.toLowerCase()}.${cls}`);
      if (t) out.push({ how: 'class-text', token: null, selector: t });
    }
    add('path', null, path(el));
    return out;
  };

  // Rebuilt from the source that arrived with the arguments — the definition
  // lives in compute/explore/page-helpers.mjs. Eight copies of this had drifted into three
  // variants, two of them missing the aria-hidden guard entirely.
  const visible = new Function(`return (${visibleSrc})`)();

  const text = (el) => {
    const raw = (el.innerText || el.value || '').trim();
    const editable = el.getAttribute('contenteditable') === 'true'
      || el.tagName === 'TEXTAREA';
    // Buttons stay one line. A code editor's first line is often a wrapper
    // (`@startuml`, `<?php`) — taking only that is how a type beat had nothing
    // to excerpt but a greeting or a single keyword.
    if (editable) return raw.split('\n').slice(0, 8).join('\n').slice(0, 400);
    return raw.split('\n')[0].slice(0, 60);
  };

  // A control that cannot be driven. Reported rather than dropped — a picker
  // should still show it — but never chosen for a beat, because Playwright will
  // sit on it until the click times out. Rebuilt from the source that arrived
  // with the arguments; the definition lives in compute/explore/page-helpers.mjs, because
  // this copy was the only one and the navigation path had none.
  const disabled = new Function(`return (${disabledSrc})`)();
  // The same, one predicate later: something on top of a control is a third
  // way it cannot be driven. Reported, never dropped — see `take` below.
  const covered = new Function(`return (${coveredSrc})`)();

  // Both halves or neither. `attrs || []` used to be the fallback here, which is
  // the silent failure this module exists to end: an empty list reads every
  // element as having no structure at all, and no structure reads as "no".
  if (!attrs?.length || !readerSrc) {
    throw new Error('collect: build the arguments with collectorArgs() — '
      + 'attrs and readerSrc travel together or the descriptors come back empty');
  }
  // The shared reader, rebuilt from the source that arrived with the arguments.
  // It cannot be imported — this whole body is serialised into a realm with no
  // modules — so it is handed over as text and rebuilt here in one line.
  // `new Function` survives the target site's CSP: Playwright evaluates through
  // the DevTools protocol, which is exempt. `driver.mjs csp` pins that.
  const readControl = new Function(`return (${readerSrc})`)();

  const take = (nodes) => {
    const out = [];
    const held = [];        // disabled ones, appended after the usable ones
    const seen = new Set();
    for (const el of nodes) {
      if (!visible(el)) continue;
      const s = sel(el);
      const t = text(el);
      // Any candidate identifies the element: each was proved to match exactly
      // one, so two distinct controls can never share a candidate string.
      // Ranking happens later, in Node, and must not change what counts as a
      // duplicate here.
      const key = `${s[0]?.selector || null}|${t}`;
      if (seen.has(key)) continue;      // collapse repeated rows/cards
      seen.add(key);
      // `tag` matters: it is the only sane fallback selector when nothing stable
      // exists, and it differs per kind (an input is not a button).
      // `rect` lets a UI draw a hotspot over a screenshot of the page — which is
      // how cofisample offers visual element picking without iframing the app (most
      // apps send X-Frame-Options and cannot be framed at all).
      const r = el.getBoundingClientRect?.() || { x: 0, y: 0, width: 0, height: 0 };
      const off = disabled(el);
      const under = covered(el);
      (off || under ? held : out).push({
        selectors: s,
        selector: null,
        disabled: off,
        covered: under,
        rect: {
          x: Math.round(r.x), y: Math.round(r.y),
          w: Math.round(r.width), h: Math.round(r.height),
        },
        // Every key in the schema, written by the shared reader — never a
        // hand-listed subset. This collector once carried a shorter list than
        // compute/plan/refusals.mjs reads, and an absent field reads as "no" there
        // rather than as "unknown": a disclosure was refused for being
        // view-only and a lead form was pressed for being called "Search".
        // `tag` and `text` come from here too, so nothing above sets them.
        ...readControl(el, attrs, { text: t || null }),
      });
      if (out.length >= maxPerKind) break;
    }
    // Enabled first, so a disabled control never crowds a usable one out of the
    // cap — and so anything picking `[0]` picks something it can actually drive.
    return out.concat(held).slice(0, maxPerKind);
  };

  const q = (s) => deepQueryAll(document, s);

  return {
    title: document.title || null,
    buttons: take([...q('button'), ...q('[role="button"]'), ...q('a.btn'), ...q('.btn')]),
    // `nav a` stays local: a menu is not a tab strip, and it needs no
    // narrowing — an anchor inside <nav> is unambiguous.
    tabs: take([...q(tabCandidates).filter(isTab), ...q('nav a')]),
    inputs: take([...q('input[type="text"]'), ...q('input:not([type])'),
      ...q('input[type="search"]'), ...q('textarea'), ...q('[contenteditable="true"]')]),
    // Regions worth a scroll beat: they actually overflow.
    scrollables: take(q('*').filter((el) => {
      if (el === document.documentElement || el === document.body) return false;
      // A page can lie about its own DOM. `getBoundingClientRect` is spec'd to
      // return a DOMRect, but a site that stubs or overrides it hands back
      // undefined — and this filter runs over EVERY element, so one such node
      // threw and took the entire probe down with it:
      //
      //   TypeError: Cannot read properties of undefined (reading 'height')
      //
      // Skipping the element is right. A collector's job is to report what it
      // could see, and one unreadable node is not a reason to see nothing.
      const box = el.getBoundingClientRect?.();
      if (!box) return false;
      // The app shell that fills the viewport is a pan of the whole product,
      // not a document. That beat was the dead scroll on a node editor.
      if (box.height >= window.innerHeight * 0.9 && box.width >= window.innerWidth * 0.9) {
        return false;
      }
      return el.scrollHeight > el.clientHeight + 40 && el.clientHeight > 120;
    })),
    // Landmarks make good hover/hold targets.
    landmarks: take([...q('header'), ...q('main'), ...q('aside'), ...q('section'),
      ...q('[role="main"]')]),
  };
}
/* c8 ignore stop */

/**
 * Probe a URL.
 *
 * @param url  the application to look at
 * @param opts { log, timeoutMs, width, height, withShot, settleMs }
 * @returns { url, title, ready, viewport, shot, buttons, tabs, inputs,
 *            scrollables, landmarks } — each element carries selector, text, tag
 *            and rect; `shot` is a JPEG data URL only when withShot is set.
 * @throws if the page cannot be reached — an unreachable app is not something to
 *         scaffold a profile against.
 */
export async function probeUrl(url, opts = {}) {
  const exe = resolveExecutable();
  const browser = await chromium.launch({ executablePath: exe.path, headless: true });
  try {
    // storageState makes the probe see what a logged-IN user sees; without it an
    // app behind auth reports its login page as though that were the app.
    const ctxOpts = {
      viewport: { width: opts.width || 1600, height: opts.height || 900 },
    };
    if (opts.storageState) ctxOpts.storageState = opts.storageState;
    const context = await browser.newContext(ctxOpts);
    const page = await context.newPage();
    try {
      await page.goto(url, {
        waitUntil: 'domcontentloaded',
        timeout: opts.timeoutMs || 30000,
      });
    } catch (err) {
      throw new Error(
        `probe: cannot reach ${url} — ${err.message}\n` +
        '  Is the app running? cofisample films a live UI; there is nothing to probe otherwise.');
    }
    return await probePage(page, { ...opts, url });
  } finally {
    await browser.close();
  }
}

/**
 * Probe a page that is already open and already at the state you want.
 *
 * Split out of probeUrl so a caller touring several screens pays for ONE
 * browser rather than one per screen — and so a screen reached by clicking a
 * tab, which has no URL of its own to navigate to, can be probed at all.
 *
 * @param page  a Playwright page, sitting on the state to look at
 * @param opts  as probeUrl, plus `url` for the record it returns
 */
export async function probePage(page, opts = {}) {
  const log = opts.log || (() => {});
  {
    const url = opts.url || page.url();
    // Let the app paint before looking: a React root is empty at
    // domcontentloaded, and an app that restores its layout from localStorage or
    // fetches a config can take noticeably longer than a first paint. Tunable
    // because 1.5s is right for some apps and far too short for others.
    await page.waitForTimeout(opts.settleMs ?? DEFAULT_SETTLE_MS);

    // Before the ready check, and before anything is collected: a consent wall
    // is fixed and opaque, so every control it covers reads as invisible to the
    // collector below. Probe with the wall up and the report says the site has
    // almost nothing on it — which looks exactly like a slow app, and sends you
    // to --settle instead of to the banner. See compute/pipeline/consent.mjs for why this is
    // not a beat.
    if (opts.kind === 'third-party') await dismissConsent(page, log);

    let ready = null;
    for (const cand of READY_CANDIDATES) {
      if (await page.locator(cand).first().count() > 0) { ready = cand; break; }
    }

    const found = await page.evaluate(collect, collectorArgs({ maxPerKind: MAX_PER_KIND }));
    // Prove the schema survived the boundary, BEFORE anything judges it.
    // `page.evaluate` structured-clones its result and will not check this for
    // you: a descriptor missing half its keys is a valid object, and the wall
    // only copies. This is the type system the isolate does not have.
    for (const kind of ['buttons', 'tabs', 'inputs', 'scrollables', 'landmarks']) {
      assertComplete(found[kind], `probe.mjs collect() ${kind}`);
    }

    // The words on the page, which is a different question from the handles on
    // it: this is what `cofisample script` writes dialogue from. Main frame only —
    // a cross-origin frame's copy is unreadable, and a same-origin one's is
    // rarely what the page is about.
    const copy = await page.evaluate(collectCopy, pageHelpers());

    // What owns the page, if anything does — a search overlay, a modal, a
    // cookie wall that survived dismissal. Read once per probe rather than per
    // control: this is a fact about the VIEWPORT, and `signature()` needs it to
    // tell one overlay opened from four screens apart from four screens. See
    // overlayOwner() in compute/explore/page-helpers.mjs.
    //
    // Never fails a probe. A page mid-navigation is a null answer, and null
    // here means "nothing owns the page", which is also the ordinary case.
    let overlay = null;
    try {
      overlay = await page.evaluate(
        (src) => new Function(`return (${src})`)()(document), OVERLAY_OWNER_SRC,
      );
    } catch (err) {
      log(`  · could not read what owns the page (${String(err.message).split('\n')[0]})`);
    }

    // The controls that are not buttons: checkboxes, radios, selects, and the
    // ports of a node graph. An application is operated with these, so a
    // walkthrough that cannot see them can only ever film navigation.
    const controls = await page.evaluate(collectControls, collectorArgs({ maxPerKind: MAX_PER_KIND }));
    for (const kind of ['checkboxes', 'radios', 'selects', 'ports']) {
      assertComplete(controls[kind], `probe-controls.mjs collectControls() ${kind}`);
    }
    await harvestSelectOptions(page, controls.selects || []);

    // Iframes are separate documents: nothing above sees inside them. Walk the
    // child frames too, tagging each element with the frame selector a beat needs
    // in order to reach it.
    for (const frame of page.frames()) {
      if (frame === page.mainFrame()) continue;
      let frameSel = null;
      try {
        const handle = await frame.frameElement();
        frameSel = await handle.evaluate((el) => {
          if (el.id) return `iframe#${el.id}`;
          if (el.name) return `iframe[name="${el.name}"]`;
          const src = el.getAttribute('src');
          return src ? `iframe[src="${src}"]` : 'iframe';
        });
      } catch {
        continue;   // a frame that detached mid-probe is not worth failing over
      }
      let inner;
      try {
        inner = await frame.evaluate(collect, collectorArgs({ maxPerKind: MAX_PER_KIND }));
      } catch {
        // Cross-origin frames cannot be read. Say so rather than pretend the
        // page has nothing in it.
        log(`  ⚠ frame ${frameSel} is cross-origin — its contents are unreadable`);
        continue;
      }
      let added = 0;
      for (const kind of ['buttons', 'tabs', 'inputs', 'scrollables', 'landmarks']) {
        for (const item of inner[kind] || []) {
          found[kind].push({ ...item, frame: frameSel });
          added++;
        }
      }
      if (added > 0) log(`  + ${added} handle(s) inside frame ${frameSel}`);
    }

    // A screenshot turns the element list into something you can point at. JPEG,
    // because this crosses an HTTP boundary as a data URL and a PNG of a full
    // 1600x900 UI is several megabytes.
    let shot = null;
    if (opts.withShot) {
      const buf = await page.screenshot({ type: 'jpeg', quality: 72 });
      shot = `data:image/jpeg;base64,${buf.toString('base64')}`;
    }
    const settled = (opts.settleMs ?? DEFAULT_SETTLE_MS) / 1000;
    const all = { ...found, ...controls };
    // Both collectors report every selector that proved unique; which of them
    // survives a re-render is a rule that belongs in Node, where it can be
    // tested without a browser. In place, so `found` and `controls` — which the
    // counts and the returned record still read — see the same objects.
    // The caller's evidence about which anchoring strategies have broken in THIS
    // application, from rottenStrategies(). Absent on a first run, which is the
    // ordinary case and the reason the prior exists at all.
    resolveSelectors(all, { rotted: opts.rotted });
    const counts = ['buttons', 'tabs', 'inputs', 'scrollables', 'landmarks',
      'checkboxes', 'radios', 'selects', 'ports']
      .filter((k) => (all[k] || []).length > 0)
      .map((k) => `${all[k].length} ${k}`).join(', ');
    log(`  probed ${url} after ${settled}s — ${counts}`);
    const off = found.buttons.filter((b) => b.disabled).length;
    if (off > 0) log(`  · ${off} of those button(s) are disabled and cannot be clicked`);
    if (found.buttons.length === 0 && found.landmarks.length === 0) {
      log('  ⚠ almost nothing found — the page may still be loading, or need a');
      log(`    login. If it is slow to render, try --settle ${Math.max(4, settled * 2)}`);
    }

    return {
      url,
      ready,
      viewport: { width: opts.width || 1600, height: opts.height || 900 },
      settleMs: opts.settleMs ?? DEFAULT_SETTLE_MS,
      shot,
      copy,
      overlay,
      ...found,
      ...controls,
    };
  }
}

/**
 * Reach the state after `beats[0..uptoIndex)` have run, then probe it — what
 * inserting a beat mid-tour needs: not the home screen, but the screen that
 * beat would actually land on.
 *
 * Runs the same per-beat dispatch capture.mjs uses (`actions[beat.action]`),
 * with none of its recording/timeline machinery — nothing here writes a video,
 * it only needs the DOM in its final state before handing off to probePage,
 * which is the same probe every other "look at a live page" caller gets.
 *
 * @param profile   loaded profile (see profile.mjs)
 * @param beats     the full beat list to replay a prefix of
 * @param uptoIndex replay beats[0..uptoIndex) — 0 probes the home screen
 * @param opts      as probePage: { withShot, settleMs, rotted, log }
 * @throws naming the beat that broke replay — a probe of a half-reached page
 *         would otherwise look like a probe of the intended one
 */
export async function replayAndProbe(profile, beats, uptoIndex, opts = {}) {
  const exe = resolveExecutable();
  const browser = await chromium.launch({ executablePath: exe.path, headless: true });
  try {
    const { video, pacing } = profile.spec;
    const ctxOpts = { viewport: { width: video.width || 1600, height: video.height || 900 } };
    if (profile.storageState) ctxOpts.storageState = profile.storageState;
    const context = await browser.newContext(ctxOpts);
    const page = await context.newPage();

    await page.goto(video.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    if (profile.ready) {
      await page.locator(profile.ready).first().waitFor({ state: 'visible', timeout: 30000 });
    }

    const actions = resolveActions(profile.actions);
    const cursor = { x: (video.width || 1600) / 2, y: (video.height || 900) / 2 };
    const startedAt = Date.now();
    const since = () => (Date.now() - startedAt) / 1000;
    const runState = {};
    const log = opts.log || (() => {});

    for (const beat of beats.slice(0, uptoIndex)) {
      const run = actions[beat.action];
      if (!run) {
        throw new Error(
          `replayAndProbe: beat "${beat.id}" uses unknown action "${beat.action}" `
          + '— cannot reach the insertion point');
      }
      try {
        await run(page, { beat, cursor, log, pacing, since, gaps: [], state: runState });
      } catch (err) {
        throw new Error(
          `replayAndProbe: beat "${beat.id}" failed while reaching the insertion point: ${err.message}`);
      }
      await page.waitForTimeout(Math.round((beat.hold || 3) * 1000));
    }

    return await probePage(page, { ...opts, url: video.url });
  } finally {
    await browser.close();
  }
}
