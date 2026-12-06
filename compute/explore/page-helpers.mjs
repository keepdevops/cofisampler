// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The helpers that run INSIDE the page, owned once.
 *
 * Everything here is serialised into the browser by `page.evaluate`, into a
 * realm with no modules — so no collector can import it. It is shipped as
 * SOURCE and rebuilt on the far side, exactly the way `readControl` is in
 * compute/explore/descriptor.mjs. See `READ_CONTROL_SRC` there for the CSP note: Playwright
 * evaluates through the DevTools protocol, which is exempt, and
 * `driver.mjs csp` proves it against a real `script-src 'self'` header.
 *
 * This exists because the copies had already drifted, in the way copies always
 * do here — quietly, and in the direction of the weaker version. Eight in-page
 * definitions of `visible()`, in three variants:
 *
 *   five  the full check
 *   one   the full check with a 3px floor instead of 4 (compute/explore/probe-controls.mjs)
 *   two   NO aria-hidden/inert guard at all (compute/pipeline/dialog.mjs, compute/explore/explore-walk.mjs)
 *
 * The last group is the one that mattered. That guard is not tidiness: a
 * "visually hidden" wrapper clips its children to nothing while they keep a
 * full-size box, so a decoy measures 33px tall, reports visible, and then burns
 * the entire 8s actionability budget when something tries to click it. Gradio
 * ships exactly that — a duplicate tab strip, aria-hidden, to reserve layout
 * width — and it is why a seven-tab application once toured as one screen.
 * `explore-walk.mjs` collects the buttons and links the forward walk CLICKS,
 * with no such guard, which is the same bug waiting on the same kind of app.
 *
 * The 3px floor was drift too: it arrived inside a feature commit with no
 * comment, in a file where every other guard explains itself. Nothing real sits
 * between 3 and 4 — a native checkbox is ~13px — so the number was never the
 * problem. Two files disagreeing about what "visible" means was.
 */

/**
 * Can a person see this element, and could they click it?
 *
 * Runs inside the page. Must stay self-contained: it is stringified, so it may
 * close over nothing, and a reference to anything outside this function is a
 * ReferenceError at probe time rather than a build error.
 *
 * @param {Element} el
 * @returns {boolean}
 */
export function visible(el) {
  // Optional-called for the reason spelled out in compute/explore/probe.mjs's scrollables
  // filter: a page that overrides getBoundingClientRect returns undefined, and
  // this runs over every candidate on every screen. Unreadable is not visible.
  const r = el.getBoundingClientRect?.();
  if (!r) return false;
  // A zero-size or clipped box is not something a person can point at. The
  // floor is deliberately small: it rejects collapsed and decoy elements
  // without excluding the genuinely tiny controls real applications ship — a
  // native checkbox is about 13px, a node-editor port about 12.
  if (r.width < 4 || r.height < 4) return false;
  const s = getComputedStyle(el);
  if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) <= 0.05) return false;
  // An element's OWN box is not the whole story, and this is the half that got
  // dropped twice. A "visually hidden" wrapper clips its children while they
  // keep a full-size box, so they read as visible here and then burn the full
  // 8s actionability budget when something tries to click them.
  //
  // aria-hidden and inert are the author SAYING this subtree is not for users.
  // That is exactly the question being asked, so trust it: nothing should ever
  // press what the page has excluded from the accessibility tree.
  return !el.closest('[aria-hidden="true"], [inert]');
}

/** `visible`, as source, for the collectors that cannot import it. */
export const VISIBLE_SRC = visible.toString();

/**
 * Has the application switched this control off?
 *
 * Runs inside the page, and self-contained for the same reason `visible` is.
 *
 * Lived in compute/explore/probe.mjs alone, which meant the PRESS planner knew a control
 * was disabled and the NAVIGATION path did not. cofi's "Configure Agents" is
 * the only door out of its front door and is disabled until a coordinator card
 * is chosen; the walk collected it from the home screen, went home before
 * trying it — which cleared the selection — and then spent Playwright's whole
 * 8s actionability budget on a button that could never become clickable. It
 * reported "could not open", which reads like a broken selector. Two screens
 * were toured out of five.
 *
 * FIVE ways to say no, because applications use all five: `:disabled`, the DOM
 * property, the bare attribute, the ARIA state, and readOnly on a field.
 * aria-disabled is tested for `'true'` and not for presence —
 * `aria-disabled="false"` is an author explicitly saying ENABLED, and treating
 * that as a refusal would make the guard eat live controls.
 *
 * `:disabled` is asked FIRST and is not redundant with the other four: it is the
 * only one that sees a control switched off by something OTHER than itself. The
 * other four all interrogate the element, and `<fieldset disabled>` disables
 * every control inside it without touching one of them — the IDL property
 * reflects only an element's own attribute. A tour of Bootstrap's forms page
 * planned a type beat and a press inside one disabled fieldset and burned
 * Playwright's whole actionability budget on each. The browser already computes
 * this, inheritance and all; ask it rather than re-deriving it.
 *
 * `matches` is called optionally so a stubbed or non-Element node falls through
 * to the other four instead of throwing inside the page, forty seconds into a
 * recording.
 *
 * @param {Element & { disabled?: boolean, readOnly?: boolean }} el
 * @returns {boolean}
 */
export function disabled(el) {
  return el.matches?.(':disabled') === true
    || el.disabled === true
    || el.getAttribute('aria-disabled') === 'true'
    || el.hasAttribute('disabled')
    || (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && el.readOnly === true;
}

/** `disabled`, as source, for the collectors that cannot import it. */
export const DISABLED_SRC = disabled.toString();

/**
 * Is something else on top of this control?
 *
 * The third way a control that IS there cannot be operated, after hidden and
 * disabled — and, like `disabled`, a fact the collector REPORTS rather than a
 * refusal it makes. It does not belong in `visible()`: that answers "can a
 * person see this", which is a property of the element, while this is a
 * transient fact about the viewport. Folded into `visible()` for one commit, it
 * hid an entire page behind a cookie wall from `probe`, which exists to report
 * the handles a page offers. The page reads the DOM; Node decides what may be
 * driven. See compute/explore/descriptor.mjs `operable`.
 *
 * Runs inside the page, and self-contained for the same reason `visible` is.
 *
 * Two questions, because a modal answers only the second one. Bootstrap's
 * search overlay covered a Dropdown button that sits near the bottom of a long
 * homepage: at probe time its centre is below the fold, and Playwright scrolls
 * it into view at capture, where the overlay is waiting. The press burned the
 * whole 15s actionability budget on a button that was visible, enabled, stable
 * and unreachable.
 *
 * @param {Element} el
 * @returns {boolean}
 */
export function covered(el) {
  const r = el.getBoundingClientRect?.();
  if (!r) return false;
  const root = el.getRootNode?.();
  const from = root?.elementFromPoint ? root : el.ownerDocument;
  const view = el.ownerDocument?.defaultView;
  if (!from?.elementFromPoint || !view) return false;

  // One: is this the element that would receive a click at its own centre?
  // Playwright's own actionability question, asked at probe time.
  //
  // Only where it can be answered. elementFromPoint is VIEWPORT space and
  // returns null outside it, and reading that as "covered" would refuse every
  // control below the fold — which is most of them, on a documentation page.
  // null is unknown, and unknown is not a yes. The topmost element is also
  // routinely inside the control (a button's label span) or wrapping it (a
  // label); either side of the containment is this element.
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  if (x >= 0 && y >= 0 && x <= view.innerWidth && y <= view.innerHeight) {
    const top = from.elementFromPoint(x, y);
    if (top && top !== el && !el.contains(top) && !top.contains(el)) return true;
  }

  // Two: a modal does not cover one control, it covers the VIEWPORT. So ask
  // what is on top at the centre of the viewport — a point that exists at any
  // scroll position — and if that sits inside something fixed and roughly
  // viewport-sized, that thing owns the page: nothing outside it can be
  // reached, wherever it is scrolled to. Inside it is where the screen now is,
  // and stays reachable — a search overlay's own field and results are exactly
  // what that screen should film.
  //
  // Fixed AND viewport-sized, both. A sticky header is fixed and covers the top
  // of the viewport, and refusing the page beneath one would empty every tour
  // of every site that has a header.
  const mid = from.elementFromPoint(view.innerWidth / 2, view.innerHeight / 2);
  for (let n = mid; n; n = n.parentElement) {
    if (getComputedStyle(n).position !== 'fixed') continue;
    const b = n.getBoundingClientRect?.();
    if (!b) continue;
    if (b.width < view.innerWidth * 0.9 || b.height < view.innerHeight * 0.9) continue;
    return !(n === el || n.contains(el));
  }
  return false;
}

/**
 * What, if anything, owns the whole page right now?
 *
 * `covered()`'s second question, asked of the page rather than of one control,
 * and answered with an IDENTITY rather than a boolean — because the walk needs
 * to tell two modals apart.
 *
 * A modal does not replace the page underneath it, so a probe taken while one
 * is open still carries the title and headings of whatever it was opened from.
 * Bootstrap's search overlay was opened from four screens and hashed four ways,
 * and the tour recorded four screens that are one shot: press Search, film the
 * overlay. Each one's following beat then scrolled the sidebar of the page
 * BENEATH the overlay. `signature()` in compute/explore/explore.mjs is where this is used.
 *
 * It duplicates the walk inside `covered()`, and has to: both are stringified
 * into the page, where a helper may close over nothing, so one cannot call the
 * other. `collectors.test.mjs` pins them to the same answers instead.
 *
 * The name is id, else the first class that is neither a state (`is-`, `has-`)
 * nor generated — the filter explore-nav.mjs groups cards by — else the tag.
 * Never null when something does own the page: a null would read as "no
 * overlay" and put the four screens back.
 *
 * Runs inside the page, and self-contained for the same reason `visible` is.
 *
 * @param {Document} doc
 * @returns {string | null}
 */
export function overlayOwner(doc) {
  const view = doc?.defaultView;
  if (!doc?.elementFromPoint || !view) return null;
  const mid = doc.elementFromPoint(view.innerWidth / 2, view.innerHeight / 2);
  for (let n = mid; n; n = n.parentElement) {
    if (getComputedStyle(n).position !== 'fixed') continue;
    const b = n.getBoundingClientRect?.();
    if (!b) continue;
    // Fixed AND viewport-sized, both. A sticky header is fixed and covers the
    // top of the viewport, and treating one as the screen would name every
    // screen on the site after the header.
    if (b.width < view.innerWidth * 0.9 || b.height < view.innerHeight * 0.9) continue;
    const tag = (n.tagName || '').toLowerCase();
    if (n.id) return `${tag}#${n.id}`;
    const cls = (n.className || '').toString().trim().split(/\s+/)
      .filter((c) => c && !/^(is-|has-)/.test(c) && !/\d{3,}/.test(c))[0];
    return cls ? `${tag}.${cls}` : tag;
  }
  return null;
}

/** `overlayOwner`, as source, for the collectors that cannot import it. */
export const OVERLAY_OWNER_SRC = overlayOwner.toString();

/** `covered`, as source, for the collectors that cannot import it. */
export const COVERED_SRC = covered.toString();

/**
 * Every element matching `selector`, INCLUDING the ones inside open shadow
 * roots.
 *
 * Runs inside the page, and self-contained for the same reason `visible` is.
 * Recurses by its own name, so the name has to survive `.toString()` — a test
 * pins that, because an anonymous rebuild is a ReferenceError forty seconds
 * into a recording rather than a build error.
 *
 * `document.querySelectorAll` stops dead at every shadow boundary, and whole UI
 * toolkits put every single widget behind one. Bokeh 3 — so Panel, so every
 * HoloViz dashboard — attaches an open shadow root to each widget view, nested
 * one per layout level. A Panel app therefore probed as a page with zero
 * buttons, zero inputs and zero tabs: `profiles/w-search` scaffolded two `hold`
 * beats on `body` and filmed a nine-second title card over a dashboard full of
 * controls. No error — the light DOM really is empty.
 *
 * Only OPEN roots are reachable, which is the whole of the contract: a closed
 * root is the author saying no, and there is nothing to be done about it from
 * here anyway.
 *
 * ── Why this is also the uniqueness proof ──────────────────────────────────
 *
 * Playwright's CSS engine pierces open shadow roots, so a selector collected
 * here is resolved later against the SAME set of elements this walks — provided
 * the selector itself contains no combinator crossing a boundary. That equality
 * is what makes the proof in `sel()` honest, and it is why nothing here tries
 * to build a selector across a boundary: such a candidate matches nothing in
 * any single root, so the proof rejects it, and a rejected candidate is a
 * strategy not used rather than a beat that fails at capture.
 *
 * @param {Document|ShadowRoot|Element} root
 * @param {string} selector
 * @returns {Element[]}  light-DOM matches first, then each open root in turn
 */
export function deepQueryAll(root, selector) {
  // Throws on a malformed selector before any walking, exactly as a plain
  // querySelectorAll would — callers already catch that and report no matches.
  const out = Array.from(root.querySelectorAll(selector));
  for (const el of root.querySelectorAll('*')) {
    if (el.shadowRoot) out.push(...deepQueryAll(el.shadowRoot, selector));
  }
  return out;
}

/** `deepQueryAll`, as source, for the collectors that cannot import it. */
export const DEEP_QUERY_SRC = deepQueryAll.toString();

/**
 * The root to look an id or a `label[for]` up in.
 *
 * `document.getElementById` is the wrong question inside a shadow root: ids are
 * scoped to their own tree, so a widget's `aria-labelledby` and its
 * `<label for>` both resolve to null from the document — every Panel control
 * would report itself unlabelled, and an unlabelled control has nothing to
 * dedupe on, so fourteen of fifteen then collapse into one another.
 *
 * @param {Element} el
 * @returns {Document|ShadowRoot}
 */
export function scopeOf(el) {
  const root = el.getRootNode();
  return root && typeof root.querySelector === 'function' ? root : document;
}

/** `scopeOf`, as source, for the collectors that cannot import it. */
export const SCOPE_SRC = scopeOf.toString();

/**
 * A coarse net for anything that might be a tab, cheap enough to query with.
 *
 * Precision is `isTab`'s job, below. Two selectors, because `[role="tab"]` is
 * the right answer and a great many tab strips do not give it.
 */
export const TAB_CANDIDATES = '[role="tab"], [class*="tab"]';

/**
 * Is this ONE tab — not the strip around it, and not a data table?
 *
 * Runs inside the page, and self-contained for the same reason `visible` is.
 *
 * Two collectors ask this — compute/explore/probe.mjs, to offer a tab as a beat, and
 * compute/explore/explore-nav.mjs, to tour what is behind one — and they asked it with two
 * different hand-written lists, neither of which knew any toolkit's answer but
 * its own. `.tab` matches exactly `class="tab"`, so a Bokeh strip (`bk-tab`,
 * which is every Panel dashboard) was not ranked low as a place to look: it was
 * never a candidate, and the app toured as a single screen.
 *
 * The rule is the LAST word of a class, because the near misses all differ
 * there and nowhere else:
 *
 *   bk-tab                                  → tab     ✓ one tab
 *   bk-panel-models-tabs-Tabs               → tabs    ✗ the strip around them
 *   bk-panel-models-tabulator-DataTabulator → …ator   ✗ a data table
 *   pnx-tabulator                           → ator    ✗ the same table again
 *
 * `[class*="tab"]` matches all four, which is why the coarse net is not the
 * answer on its own — a Tabulator grid would contribute every cell as a screen
 * to tour. The named exceptions are the toolkits that suffix the label instead
 * (Material's `mat-tab-label`); `mat-tab-group`, the container, still fails.
 *
 * Add a toolkit here rather than in a collector. A second list is how this came
 * to be wrong in the first place.
 *
 * @param {Element} el
 * @returns {boolean}
 */
export function isTab(el) {
  if (el.getAttribute('role') === 'tab') return true;
  // role="tablist" and role="tabpanel" are the author saying the opposite.
  const role = el.getAttribute('role');
  if (role) return false;
  const classes = (el.className || '').toString().trim().split(/\s+/);
  return classes.some((c) => /(^|[-_])tab$/i.test(c) || /tab[-_](item|label|link|title)$/i.test(c));
}

/** `isTab`, as source, for the collectors that cannot import it. */
export const IS_TAB_SRC = isTab.toString();

/**
 * The in-page helpers every collector needs, as one argument.
 *
 * Spread into `collectorArgs()` in compute/explore/descriptor.mjs, and passed directly by
 * the evaluate calls that collect something other than controls — consent
 * walls, dialog buttons, the page's own copy. One bundle, so a call site cannot
 * take the schema and forget the helpers.
 */
export function pageHelpers(extra = {}) {
  return {
    ...extra,
    visibleSrc: VISIBLE_SRC,
    disabledSrc: DISABLED_SRC,
    coveredSrc: COVERED_SRC,
    deepQuerySrc: DEEP_QUERY_SRC,
    scopeSrc: SCOPE_SRC,
    tabCandidates: TAB_CANDIDATES,
    isTabSrc: IS_TAB_SRC,
  };
}

/**
 * Why `sel()` is NOT here, and is three ladders rather than one.
 *
 * `visible()` had one right answer, so it has one definition. Selector choice
 * does not: two of the three ladders differ on purpose, and flattening them
 * would lose the strategies that make a node editor filmable at all.
 *
 *   compute/explore/probe.mjs           id · testid · ancestor-testid · aria · class ·
 *                            class-role · class-text · path
 *   compute/explore/probe-controls.mjs  the same, plus PORT-ATTR (`data-handleid`) and
 *                            NAME-VALUE (a radio's name + value) — the only
 *                            unique handles a React Flow port and a native
 *                            radio group have. Meaningless for a button.
 *   compute/explore/explore-nav.mjs     the same as probe.mjs, but returns the FIRST
 *                            match rather than every candidate: navigation
 *                            resolves a selector immediately, while probe hands
 *                            its candidates to compute/explore/selector-rank.mjs to rank
 *                            in Node.
 *
 * So: probe-controls extends the ladder, and explore-nav differs in return
 * shape, not in rules. Both are real. What was NOT real was explore-nav
 * silently lacking the `ancestor-testid` rung, which nothing explained and
 * which is now closed.
 *
 * Uniqueness is the invariant all three must keep: every strategy is proved
 * against the document before it is returned. When that lapsed, four React Flow
 * handles all answered to `div.react-flow__handle`, collapsed to one port in
 * `take()`, and no connection could ever be filmed — no error, no warning, just
 * a beat that was never planned. Add a rung anywhere, prove it the same way.
 */
