/**
 * Look at an application and report what could be filmed.
 *
 * This is the "connect to any app" step: herocap opens the URL headless and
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

import { chromium } from 'playwright-core';
import { resolveExecutable } from './browser.mjs';
import { collectCopy } from './evidence.mjs';
import { collectControls } from './probe-controls.mjs';

// Candidates for "the app has booted", in descending order of specificity.
const READY_CANDIDATES = ['#root', '#app', '[role="main"]', 'main', 'body'];

const MAX_PER_KIND = 8;

// How long to let the page settle before collecting. Override with --settle.
export const DEFAULT_SETTLE_MS = 1500;

/**
 * The in-page collector. Runs in the browser, so it must be self-contained —
 * no imports, no closures over Node values.
 */
/* c8 ignore start — executes in the page, not under the test runner */
function collect(maxPerKind) {
  const sel = (el) => {
    if (el.id && !/^[0-9]/.test(el.id)) return `#${el.id}`;
    const testid = el.getAttribute('data-testid') || el.getAttribute('data-test-id');
    if (testid) return `[data-testid="${testid}"]`;
    const aria = el.getAttribute('aria-label');
    if (aria && aria.length < 40) return `[aria-label="${aria}"]`;
    const cls = (el.className || '').toString().trim().split(/\s+/)
      .filter((c) => c && !/^(is-|has-)/.test(c) && !/\d{3,}/.test(c))[0];
    if (cls) return `${el.tagName.toLowerCase()}.${cls}`;
    return null;
  };

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
  };

  const text = (el) => (el.innerText || el.value || '').trim().split('\n')[0].slice(0, 60);

  // A control that cannot be driven. Reported rather than dropped — a picker
  // should still show it — but never chosen for a beat, because Playwright will
  // sit on it until the click times out.
  const disabled = (el) => el.disabled === true
    || el.getAttribute('aria-disabled') === 'true'
    || el.hasAttribute('disabled')
    || (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && el.readOnly === true;

  const take = (nodes) => {
    const out = [];
    const held = [];        // disabled ones, appended after the usable ones
    const seen = new Set();
    for (const el of nodes) {
      if (!visible(el)) continue;
      const s = sel(el);
      const t = text(el);
      const key = `${s}|${t}`;
      if (seen.has(key)) continue;      // collapse repeated rows/cards
      seen.add(key);
      // `tag` matters: it is the only sane fallback selector when nothing stable
      // exists, and it differs per kind (an input is not a button).
      // `rect` lets a UI draw a hotspot over a screenshot of the page — which is
      // how herocap offers visual element picking without iframing the app (most
      // apps send X-Frame-Options and cannot be framed at all).
      const r = el.getBoundingClientRect();
      const off = disabled(el);
      (off ? held : out).push({
        selector: s,
        text: t || null,
        tag: el.tagName.toLowerCase(),
        disabled: off,
        rect: {
          x: Math.round(r.x), y: Math.round(r.y),
          w: Math.round(r.width), h: Math.round(r.height),
        },
      });
      if (out.length >= maxPerKind) break;
    }
    // Enabled first, so a disabled control never crowds a usable one out of the
    // cap — and so anything picking `[0]` picks something it can actually drive.
    return out.concat(held).slice(0, maxPerKind);
  };

  const q = (s) => Array.from(document.querySelectorAll(s));

  return {
    title: document.title || null,
    buttons: take([...q('button'), ...q('[role="button"]'), ...q('a.btn'), ...q('.btn')]),
    tabs: take([...q('[role="tab"]'), ...q('.tab'), ...q('nav a')]),
    inputs: take([...q('input[type="text"]'), ...q('input:not([type])'),
      ...q('input[type="search"]'), ...q('textarea'), ...q('[contenteditable="true"]')]),
    // Regions worth a scroll beat: they actually overflow.
    scrollables: take(q('*').filter((el) => el.scrollHeight > el.clientHeight + 40
      && el.clientHeight > 120)),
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
        '  Is the app running? herocap films a live UI; there is nothing to probe otherwise.');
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

    let ready = null;
    for (const cand of READY_CANDIDATES) {
      if (await page.locator(cand).first().count() > 0) { ready = cand; break; }
    }

    const found = await page.evaluate(collect, MAX_PER_KIND);

    // The words on the page, which is a different question from the handles on
    // it: this is what `herocap script` writes dialogue from. Main frame only —
    // a cross-origin frame's copy is unreadable, and a same-origin one's is
    // rarely what the page is about.
    const copy = await page.evaluate(collectCopy);

    // The controls that are not buttons: checkboxes, radios, selects, and the
    // ports of a node graph. An application is operated with these, so a
    // walkthrough that cannot see them can only ever film navigation.
    const controls = await page.evaluate(collectControls, MAX_PER_KIND);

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
        inner = await frame.evaluate(collect, MAX_PER_KIND);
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
      ...found,
      ...controls,
    };
  }
}
