/**
 * The helpers that run INSIDE the page, owned once.
 *
 * Everything here is serialised into the browser by `page.evaluate`, into a
 * realm with no modules — so no collector can import it. It is shipped as
 * SOURCE and rebuilt on the far side, exactly the way `readControl` is in
 * core/descriptor.mjs. See `READ_CONTROL_SRC` there for the CSP note: Playwright
 * evaluates through the DevTools protocol, which is exempt, and
 * `driver.mjs csp` proves it against a real `script-src 'self'` header.
 *
 * This exists because the copies had already drifted, in the way copies always
 * do here — quietly, and in the direction of the weaker version. Eight in-page
 * definitions of `visible()`, in three variants:
 *
 *   five  the full check
 *   one   the full check with a 3px floor instead of 4 (core/probe-controls.mjs)
 *   two   NO aria-hidden/inert guard at all (core/dialog.mjs, core/explore-walk.mjs)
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
  const r = el.getBoundingClientRect();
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
 * The in-page helpers every collector needs, as one argument.
 *
 * Spread into `collectorArgs()` in core/descriptor.mjs, and passed directly by
 * the evaluate calls that collect something other than controls — consent
 * walls, dialog buttons, the page's own copy. One bundle, so a call site cannot
 * take the schema and forget the helpers.
 */
export function pageHelpers(extra = {}) {
  return { ...extra, visibleSrc: VISIBLE_SRC };
}

/**
 * Why `sel()` is NOT here, and is three ladders rather than one.
 *
 * `visible()` had one right answer, so it has one definition. Selector choice
 * does not: two of the three ladders differ on purpose, and flattening them
 * would lose the strategies that make a node editor filmable at all.
 *
 *   core/probe.mjs           id · testid · ancestor-testid · aria · class ·
 *                            class-role · class-text · path
 *   core/probe-controls.mjs  the same, plus PORT-ATTR (`data-handleid`) and
 *                            NAME-VALUE (a radio's name + value) — the only
 *                            unique handles a React Flow port and a native
 *                            radio group have. Meaningless for a button.
 *   core/explore-nav.mjs     the same as probe.mjs, but returns the FIRST
 *                            match rather than every candidate: navigation
 *                            resolves a selector immediately, while probe hands
 *                            its candidates to core/selector-rank.mjs to rank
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
