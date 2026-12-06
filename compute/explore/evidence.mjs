// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What the application SAYS about itself.
 *
 * probe.mjs collects handles — the things cofisample can click, type into and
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
export function collectCopy({ visibleSrc, deepQuerySrc, scopeSrc } = {}) {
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

  // Rebuilt from the source that arrived with the arguments — the definition
  // lives in compute/explore/page-helpers.mjs. Eight copies of this had drifted into three
  // variants, two of them missing the aria-hidden guard entirely.
  const visible = new Function(`return (${visibleSrc})`)();
  // Both from compute/explore/page-helpers.mjs, rebuilt the same way. `dq` replaces every
  // `document.querySelectorAll` here: a Bokeh 3 page keeps its headings, its
  // tab strip and its placeholders inside open shadow roots, so this collector
  // reported a Panel dashboard as a page with no copy at all — and the title
  // card then said "Panel Application", which is Bokeh's default, over an app
  // called Job Search Explorer.
  const deepQueryAll = new Function(`return (${deepQuerySrc})`)();
  const scopeOf = new Function(`return (${scopeSrc})`)();
  const dq = (root, s_) => {
    try { return deepQueryAll(root, s_); } catch { return []; }
  };

  // Headings in DOM order, deduped, capped. Order is the page's own sense of
  // importance and is worth keeping — an h1 is the product, an h2 is a section.
  const headings = (sel, cap) => {
    const seen = new Set();
    const out = [];
    for (const el of dq(document, sel)) {
      if (!visible(el)) continue;
      const t = clean(el.innerText).slice(0, 120);
      if (!t || t.length < 2 || seen.has(t) || NOISE.test(t)) continue;
      seen.add(t);
      out.push(t);
      if (out.length >= cap) break;
    }
    return out;
  };

  // The lede: the first paragraph that is a SENTENCE rather than a label. This
  // is where a landing page states what the product is for.
  //
  // Counted in words, not characters. The floor was 40 characters, and a real
  // application's tagline — "It defines how agents will collaborate." — is 39.
  // It sat directly under the h1 on the screen the video opens on, and missed
  // by one character; the digest came back with no lede at all and the writer
  // opened the video on a paraphrase of the page title. A character count was
  // never the question being asked. Five words is: it keeps "Choose
  // Coordinator" and "Recent activity" out without measuring the wrong thing.
  let lede = null;
  for (const p of dq(document, 'p, [class*="subtitle"], [class*="tagline"], [class*="lede"]')) {
    if (!visible(p)) continue;
    const t = clean(p.innerText);
    if (t.split(' ').filter(Boolean).length >= 5 && t.length <= 400 && !NOISE.test(t)) {
      lede = t.slice(0, MAX_TEXT);
      break;
    }
  }

  // An empty state describes the feature in its own words, and is the single
  // most quotable text on most application screens.
  let emptyState = null;
  for (const el of dq(
    document,
    '[class*="empty"], [class*="placeholder"], [class*="no-results"], [data-empty]')) {
    if (!visible(el)) continue;
    const t = clean(el.innerText);
    if (t.length >= 10 && t.length <= 200) { emptyState = t; break; }
  }

  const labels = (sel, cap) => {
    const seen = new Set();
    const out = [];
    for (const el of dq(document, sel)) {
      if (!visible(el)) continue;
      const t = clean(el.innerText || el.getAttribute('aria-label') || '').slice(0, 40);
      if (!t || seen.has(t) || NOISE.test(t)) continue;
      seen.add(t);
      out.push(t);
      if (out.length >= cap) break;
    }
    return out;
  };

  const [logo] = dq(document, '[class*="logo"] img, img[class*="logo"], [class*="brand"] img');

  // ── what the app says about its own controls ─────────────────────────────
  //
  // A tooltip is help by definition: the author writing title="Deploy this
  // workspace to production" on a button called "Deploy" has explained the
  // feature better than any writer can from the label alone. Without this the
  // dialogue has nothing per-control to say and every press narrates the same
  // template.
  //
  // The REJECTION rule below is the whole quality of this. A title that merely
  // repeats its label is extremely common (<button title="Deploy">Deploy</button>)
  // and quoting it yields "Deploy. Deploy." — worse than the template it
  // replaced, because it sounds like a stutter rather than like brevity.
  const words = (s) => clean(s).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/).filter(Boolean);
  const describes = (text, label) => {
    const t = clean(text);
    if (t.length < 8 || t.length > 200 || NOISE.test(t)) return false;
    const mine = words(t);
    if (mine.length === 0) return false;
    // Compared as WORDS, not as substrings. Substring containment looks right and
    // rejects the best help on the page: "Runs every agent in the swarm" contains
    // "run", so a tooltip that actually explains the Run button reads as the
    // label repeated. What makes a repeat is having nothing of its OWN to say.
    const label_ = new Set(words(label));
    const own = mine.filter((w) => !label_.has(w));
    // Three words, because "Deploy" titled "Deploy now" and "Save" hinted "Save
    // it" are the label again with a particle attached, not a description.
    return own.length >= 3;
  };

  // The text of whatever aria-describedby points at. This is the accessible
  // description — the one place an author is asked to say what a control does.
  const describedBy = (el) => {
    const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
    for (const id of ids) {
      // Scoped to the element's own tree: an id inside a shadow root is
      // invisible from the document, so this read null for every widget.
      const scope = scopeOf(el);
      const target = scope.getElementById
        ? scope.getElementById(id)
        : scope.querySelector(`#${CSS.escape(id)}`);
      const t = target ? clean(target.innerText || target.textContent) : '';
      if (t) return t;
    }
    return '';
  };

  // A hint sitting beside the control, which is where form help lives.
  //
  // IMMEDIATE SIBLINGS ONLY, and that is the whole correctness of this function.
  // The obvious version — parentElement.querySelector('[class*="help"]') — reads
  // as "look near the control" and is actually a search of the parent's entire
  // subtree. For a button whose parent is <body> that is the whole page: a real
  // run attached a search field's "Searches every job you have ever scheduled."
  // to a Run button three sections away. Narration then states something false
  // about a control, confidently, in the app's own voice, and nothing downstream
  // can tell that it is wrong.
  const HINT = '[class*="help"], [class*="hint"], [class*="desc"], [class*="subtitle"], small';
  const nearbyHint = (el) => {
    for (const sib of [el.nextElementSibling, el.previousElementSibling]) {
      if (sib && sib.matches(HINT) && visible(sib)) return clean(sib.innerText);
    }
    return '';
  };

  /**
   * The description a control carries INSIDE itself.
   *
   * A picker card is a name and a sentence in one button — every "choose a
   * template" grid is built this way — so the best copy on the screen is a
   * CHILD of the control, where `nearbyHint` (siblings only) cannot reach it.
   * A real 8-card picker had eight product sentences on screen and handed the
   * writer none of them; narration then described the clicks instead.
   *
   * This is not the mistake nearbyHint's comment warns about. That one searched
   * the PARENT's subtree, which for a button in <body> is the whole page. This
   * searches the control's own subtree, which is bounded by the control — the
   * text is, by construction, about the thing being pressed.
   */
  const insideHint = (el) => {
    for (const kid of dq(el, HINT)) {
      if (visible(kid)) return clean(kid.innerText);
    }
    return '';
  };

  const help = [];
  const helped = new Set();
  for (const el of dq(
    document,
    'button, a, [role="button"], [role="tab"], input, select, textarea')) {
    if (help.length >= 10) break;
    if (!visible(el)) continue;
    // A control's NAME, with any description it carries removed.
    //
    // `clean` flattens newlines, so a self-describing card came back labelled
    // "Router Classifies each request and sends it to…" — not what anyone calls
    // that control, and enough to make describes() read the description as a
    // repeat of the label. It also has to match the label the BEAT carries, or
    // `helpFor` in the writer never pairs the two up.
    //
    // Both layouts, because cards use both: a flex column puts the name on its
    // own line, while plain inline spans put the whole card on one. Taking the
    // first line covers the former; subtracting the description covers the
    // latter, and neither is safe to assume on its own.
    const inside = insideHint(el);
    const line1 = clean((el.innerText || '').split('\n')[0]);
    const named = inside && line1.endsWith(inside)
      ? clean(line1.slice(0, -inside.length))
      : line1;
    const label = clean(
      named || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '',
    ).slice(0, 40);
    if (!label || helped.has(label) || NOISE.test(label)) continue;
    // In order of how deliberate the author was being. An aria-label is only
    // considered when it is materially longer than the visible text, because
    // that is the case where it carries a sentence rather than the same word.
    const aria = clean(el.getAttribute('aria-label') || '');
    const text = [
      clean(el.getAttribute('title')),
      describedBy(el),
      aria.length > label.length + 8 ? aria : '',
      nearbyHint(el),
      inside,
    ].find((t) => t && describes(t, label));
    if (!text) continue;
    helped.add(label);
    help.push({ label, text: text.slice(0, MAX_TEXT) });
  }

  // A heading and the sentence under it: how an application describes a feature
  // to someone already inside it. The nav gives a screen's NAME; this gives what
  // the screen is for.
  const sections = [];
  // h1 included: a screen whose only heading is its h1, with the blurb under
  // it, is the commonest hero layout there is — and querying h2/h3 alone meant
  // such a screen contributed no sections at all. `headings` already reports
  // the h1's TEXT; this is the sentence beneath it, which nothing else read.
  for (const h of dq(document, 'h1, h2, h3')) {
    if (sections.length >= 6) break;
    if (!visible(h)) continue;
    const heading = clean(h.innerText).slice(0, 60);
    if (!heading || NOISE.test(heading)) continue;
    let node = h.nextElementSibling;
    // Past a wrapper or two, but not into the next section: a heading followed
    // by another heading has no blurb, and walking on would borrow the next
    // section's.
    for (let hops = 0; node && hops < 3; hops += 1) {
      if (/^H[1-6]$/.test(node.tagName)) break;
      const t = clean(node.innerText);
      if (t && visible(node) && describes(t, heading)) {
        sections.push({ heading, text: t.slice(0, MAX_TEXT) });
        break;
      }
      node = node.firstElementChild || node.nextElementSibling;
    }
  }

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
    help,
    sections,
    nav: labels('nav a, [role="navigation"] a, [role="tab"]', 8),
    // Placeholders are instructions written by the app's own authors — exactly
    // the register a narration line wants.
    placeholders: dq(document, 'input[placeholder], textarea[placeholder]')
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
    // What the app says its own controls do, and what its sections are for. The
    // difference between "one click, and it is done" on every press and a line
    // that says what pressing this particular thing achieves.
    help: (copy.help || []).filter((h) => h?.label && h?.text).slice(0, 10),
    sections: (copy.sections || []).filter((s) => s?.heading && s?.text).slice(0, 6),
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
    + (digest.nav?.length || 0)
    // A screen can be almost all controls and tooltips — a node editor, a
    // settings matrix — and still be perfectly writable. Counted at 2 because a
    // sentence the author wrote about a control says more than one more heading.
    + (digest.help?.length ? 2 : 0)
    + (digest.sections?.length ? 2 : 0);
  if (signal >= 3) return { ok: true, reason: null };
  return {
    ok: false,
    reason: 'the page exposed almost no text — it may not have finished rendering.\n'
      + '  Try a longer --settle, or --storage-state if it is behind a login.',
  };
}
