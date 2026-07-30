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
 */

import { chromium } from 'playwright-core';
import { resolveExecutable } from './browser.mjs';

// Candidates for "the app has booted", in descending order of specificity.
const READY_CANDIDATES = ['#root', '#app', '[role="main"]', 'main', 'body'];

const MAX_PER_KIND = 8;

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

  const take = (nodes) => {
    const out = [];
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
      out.push({ selector: s, text: t || null, tag: el.tagName.toLowerCase() });
      if (out.length >= maxPerKind) break;
    }
    return out;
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
 * @param opts { log, timeoutMs, width, height }
 * @returns { url, title, ready, buttons, tabs, inputs, scrollables, landmarks }
 * @throws if the page cannot be reached — an unreachable app is not something to
 *         scaffold a profile against.
 */
export async function probeUrl(url, opts = {}) {
  const log = opts.log || (() => {});
  const exe = resolveExecutable();
  const browser = await chromium.launch({ executablePath: exe.path, headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: opts.width || 1600, height: opts.height || 900 },
    });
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
    // Let a SPA paint before looking; a React root is empty at domcontentloaded.
    await page.waitForTimeout(1500);

    let ready = null;
    for (const cand of READY_CANDIDATES) {
      if (await page.locator(cand).first().count() > 0) { ready = cand; break; }
    }

    const found = await page.evaluate(collect, MAX_PER_KIND);
    const counts = ['buttons', 'tabs', 'inputs', 'scrollables', 'landmarks']
      .map((k) => `${found[k].length} ${k}`).join(', ');
    log(`  probed ${url} — ${counts}`);
    if (found.buttons.length === 0 && found.landmarks.length === 0) {
      log('  ⚠ almost nothing found — the page may still be loading, or need a login');
    }

    return { url, ready, ...found };
  } finally {
    await browser.close();
  }
}
