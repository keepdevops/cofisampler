/**
 * What the application SAYS about itself.
 *
 * probe.mjs collects handles — the things herocap can click, type into and
 * scroll. That is enough to drive a UI and nowhere near enough to talk about
 * one. This module collects the other half: the words already on the page.
 *
 * The distinction matters because it is the difference between a video that
 * says "This is the part that matters." and one that says what the part
 * actually is. Every line a writer produces has to be anchored in something
 * observed here, so a caption cannot invent a feature the app does not have.
 *
 * Two exports:
 *   collectCopy   runs IN THE PAGE, so it is self-contained — no imports, no
 *                 closures over Node values. probe.mjs hands it to evaluate().
 *   digestEvidence  pure, and therefore testable without a browser: turns a
 *                 probe into the compact object a writer is prompted with.
 */

/* c8 ignore start — executes in the page, not under the test runner */
export function collectCopy() {
  // Declared INSIDE the function, not at module scope: this whole body is
  // serialised and evaluated in the browser, where a module-level constant
  // does not exist. A closure over one is a ReferenceError at probe time.

  // Chrome, cookie banners and skip-links are on the page but not about it.
  const NOISE = /^(skip to|accept|cookie|we use cookies|privacy|terms|sign in|log ?in|sign up|menu|close|toggle)/i;
  // Longest single field a writer needs. Beyond this it is documentation.
  const MAX_TEXT = 240;

  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();

  const meta = (name) => {
    const el = document.querySelector(`meta[name="${name}"], meta[property="${name}"]`);
    return el ? el.getAttribute('content') : null;
  };

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) <= 0.05) return false;
    // aria-hidden/inert is the author saying this subtree is not for users. A
    // "visually hidden" wrapper clips its children while they keep a full-size
    // box, so they read as visible here and then burn the full 8s actionability
    // budget when something tries to click them. See core/explore-nav.mjs.
    return !el.closest('[aria-hidden="true"], [inert]');
  };

  // Headings in DOM order, deduped, capped. Order is the page's own sense of
  // importance and is worth keeping — an h1 is the product, an h2 is a section.
  const headings = (sel, cap) => {
    const seen = new Set();
    const out = [];
    for (const el of document.querySelectorAll(sel)) {
      if (!visible(el)) continue;
      const t = clean(el.innerText).slice(0, 120);
      if (!t || t.length < 2 || seen.has(t) || NOISE.test(t)) continue;
      seen.add(t);
      out.push(t);
      if (out.length >= cap) break;
    }
    return out;
  };

  // The lede: the first paragraph long enough to be a sentence rather than a
  // label. This is where a landing page states what the product is for.
  let lede = null;
  for (const p of document.querySelectorAll('p, [class*="subtitle"], [class*="tagline"], [class*="lede"]')) {
    if (!visible(p)) continue;
    const t = clean(p.innerText);
    if (t.length >= 40 && t.length <= 400 && !NOISE.test(t)) { lede = t.slice(0, MAX_TEXT); break; }
  }

  // An empty state describes the feature in its own words, and is the single
  // most quotable text on most application screens.
  let emptyState = null;
  for (const el of document.querySelectorAll(
    '[class*="empty"], [class*="placeholder"], [class*="no-results"], [data-empty]')) {
    if (!visible(el)) continue;
    const t = clean(el.innerText);
    if (t.length >= 10 && t.length <= 200) { emptyState = t; break; }
  }

  const labels = (sel, cap) => {
    const seen = new Set();
    const out = [];
    for (const el of document.querySelectorAll(sel)) {
      if (!visible(el)) continue;
      const t = clean(el.innerText || el.getAttribute('aria-label') || '').slice(0, 40);
      if (!t || seen.has(t) || NOISE.test(t)) continue;
      seen.add(t);
      out.push(t);
      if (out.length >= cap) break;
    }
    return out;
  };

  const logo = document.querySelector('[class*="logo"] img, img[class*="logo"], [class*="brand"] img');

  return {
    lang: document.documentElement.getAttribute('lang') || null,
    title: clean(document.title) || null,
    // Declared metadata: the author saying what the product is called.
    brand: meta('og:site_name') || meta('application-name') || null,
    // A logo's alt text OFTEN carries the name and often carries something else
    // — a filename, or a name the product has since outgrown. Kept separate
    // from `brand` because it is a guess, and ranked accordingly by the writers.
    logoAlt: (logo && clean(logo.getAttribute('alt'))) || null,
    description: clean(meta('description') || meta('og:description') || '').slice(0, MAX_TEXT) || null,
    h1: headings('h1, [role="heading"][aria-level="1"]', 3),
    h2: headings('h2, [role="heading"][aria-level="2"]', 6),
    h3: headings('h3', 6),
    lede,
    emptyState,
    nav: labels('nav a, [role="navigation"] a, [role="tab"]', 8),
    // Placeholders are instructions written by the app's own authors — exactly
    // the register a narration line wants.
    placeholders: Array.from(document.querySelectorAll('input[placeholder], textarea[placeholder]'))
      .filter(visible).map((el) => clean(el.getAttribute('placeholder'))).filter(Boolean).slice(0, 6),
  };
}
/* c8 ignore stop */

/** One label per element, preferring the words over the selector. */
const label = (el) => (el?.text || el?.selector || null);

/**
 * A probe → the compact record a writer reasons over.
 *
 * Deliberately lossy. A writer given the whole probe writes about the DOM;
 * given this, it writes about the product. Empty fields are dropped rather
 * than sent as null, because a list of nulls reads to a model as "this app has
 * nothing" instead of "this was not observed".
 *
 * @param probe  the object probeUrl returned
 * @returns a plain object, safe to JSON.stringify into a prompt
 */
export function digestEvidence(probe = {}) {
  const copy = probe.copy || {};
  const out = {
    url: probe.url || null,
    title: copy.title || probe.title || null,
    brand: copy.brand || null,
    logoAlt: copy.logoAlt || null,
    description: copy.description || null,
    headings: [...(copy.h1 || []), ...(copy.h2 || []), ...(copy.h3 || [])].slice(0, 12),
    lede: copy.lede || null,
    emptyState: copy.emptyState || null,
    nav: copy.nav || [],
    placeholders: copy.placeholders || [],
    // The controls, as words. A writer needs to know the button says "Publish",
    // not that it is `button.primary` — but the enabled/disabled split matters
    // too, because a beat is never built on a disabled control.
    buttons: (probe.buttons || []).filter((b) => !b.disabled).map(label).filter(Boolean).slice(0, 10),
    tabs: (probe.tabs || []).filter((t) => !t.disabled).map(label).filter(Boolean).slice(0, 8),
  };
  for (const [k, v] of Object.entries(out)) {
    if (v == null || (Array.isArray(v) && v.length === 0)) delete out[k];
  }
  return out;
}

/**
 * Is there enough here to write from?
 *
 * A probe of a page that never rendered has a title and nothing else. Writing
 * from that produces confident sentences about an app nobody looked at, which
 * is worse than the generic captions it replaced — so the writers refuse, and
 * this is the test they refuse on.
 *
 * @returns { ok, reason } — reason names the fix when ok is false
 */
export function evidenceIsUsable(digest = {}) {
  const signal = (digest.headings?.length || 0)
    + (digest.description ? 2 : 0)
    + (digest.lede ? 2 : 0)
    + (digest.emptyState ? 1 : 0)
    + (digest.buttons?.length || 0)
    + (digest.nav?.length || 0);
  if (signal >= 3) return { ok: true, reason: null };
  return {
    ok: false,
    reason: 'the page exposed almost no text — it may not have finished rendering.\n'
      + '  Try a longer --settle, or --storage-state if it is behind a login.',
  };
}
