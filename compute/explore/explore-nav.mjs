// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What counts as navigation, and what cofisample refuses to press.
 *
 * Split out of explore.mjs because these are RULES, not browser driving. They
 * decide which controls are worth visiting and which are refused outright — and
 * a rule you can only exercise by launching Chromium is a rule nobody tests.
 * explore.mjs drives the page; this decides where driving it is worthwhile.
 */
// Shared with every other path — see compute/plan/refusals.mjs, which owns the entire
// refusal list. Re-exported here because explore-walk.mjs and the tests import
// them from this address; imported, never restated.
//
// `isForbidden` replaced a local FORBIDDEN regex that was the fourth copy of
// that list. It answered ahead of mayOperate on every navigation target and had
// already drifted five entries behind — see the note on isForbidden itself.
import { mayOperate, workBoost, isTeardown, isForbidden } from '../plan/refusals.mjs';
// Reachability, which is a different question from policy: mayOperate answers
// "should this be pressed", operable() answers "can it be pressed at all".
import { operable } from './descriptor.mjs';

export { mayOperate, isForbidden };

/** Visited last if at all: real, but nobody's product tour opens on them. */
const LOW_VALUE = /(settings|preferences|profile|account|billing|admin|help|support|docs|documentation|about|legal|privacy|terms|changelog)/i;


/**
 * "Now go on" — the second half of a select-then-advance screen.
 *
 * Cards SELECT; a separate control ADVANCES. Pressing a card alone leaves the
 * page as it was. The verbs here are corridor verbs (Continue, Next, Configure,
 * a trailing →). Deploy / Save / Launch are work ON the current screen — the
 * press planner films those. If they counted as advance, a deep walk clicked
 * Save and never reached the next directed screen.
 */
const ADVANCE = /^(continue|next|proceed|configure|review|get started)\b|→\s*$/i;

/**
 * A picker card is a title plus a sentence of explanation.
 *
 * Shared `btn` / `cf-btn` on a toolbar is three-plus siblings with distinct
 * labels and is not a card grid. Treating it as one made "Workspace Prompt"
 * a card, so skipSiblingPicker dropped it after Orchestrator and pressForward
 * never saw a forward target.
 *
 * A LINK card needs only a title plus any detail. The 12-character blurb is
 * what tells a button card from a toolbar; a link is a destination already,
 * and a listing's detail line is a price — "$425,000" is 8 — so the button bar
 * rejected every listing on a listings site. One-line link rows (a footer, a
 * breadcrumb) still fail: they have no second line at all.
 */
export function isCardCopy(innerText, { link = false } = {}) {
  const lines = String(innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
  if (lines.length < 2) return false;
  const rest = lines.slice(1).join(' ');
  return rest.length >= (link ? 1 : 12) && !/^[→\-–—]+$/.test(rest);
}

/**
 * Navigation targets, in the page's own order.
 *
 * Runs in the browser, so it is self-contained — every constant it needs is
 * declared inside it. (A module-level regex here is a ReferenceError at
 * evaluate time; see compute/explore/evidence.mjs for the same rule and the same reason.)
 *
 * The one exception is `attrs`: WHICH fields a descriptor carries is knowledge
 * shared with compute/plan/refusals.mjs, and it arrives as an argument rather than
 * being restated here. This collector restated a shorter list than the rules
 * read, so every navigation target was judged as a bare label.
 */
/* c8 ignore start — executes in the page, not under the test runner */
export function collectNav(
  /** @type {{ attrs?: Array<[string, string]>, readerSrc?: string, visibleSrc?: string,
   *           disabledSrc?: string, coveredSrc?: string, deepQuerySrc?: string,
   *           tabCandidates?: string, isTabSrc?: string,
   *           allCards?: boolean }} */
  {
    attrs, readerSrc, visibleSrc, disabledSrc, coveredSrc, deepQuerySrc, tabCandidates, isTabSrc,
    allCards,
  } = {},
) {
  const ATTRS = attrs;
  // --explore-all-cards. One member per grid is the default because enqueueing
  // every sibling films the same screen once per selection; this is the escape
  // hatch for a grid where each card really is its own screen.
  const ALL = !!allCards;
  // A card is a heading plus a paragraph of explanation. Its NAME is the first
  // line; taking the whole innerText gives "Router Intelligently classifies
  // requests…", which is not what anyone calls that screen. Same rule the
  // handle collector in probe.mjs uses.
  const clean = (s) => (s || '').split('\n')[0].replace(/\s+/g, ' ').trim();
  // Rebuilt from the source that arrived with the arguments — the definition
  // lives in compute/explore/page-helpers.mjs. Eight copies of this had drifted into three
  // variants, two of them missing the aria-hidden guard entirely.
  const visible = new Function(`return (${visibleSrc})`)();
  // Same trip, same reason: the definition lives in compute/explore/page-helpers.mjs. A
  // navigation target that the app has switched off is not a place to look —
  // clicking it buys an 8s actionability timeout reported as "could not open".
  const disabled = new Function(`return (${disabledSrc})`)();
  const covered = new Function(`return (${coveredSrc})`)();
  // Same trip again. Navigation is the path where the miss is total rather
  // than partial: a Bokeh 3 tab strip — every Panel app has one — lives inside
  // an open shadow root, so `document.querySelectorAll('.tab')` returns
  // nothing and the whole application tours as a single screen.
  const deepQueryAll = new Function(`return (${deepQuerySrc})`)();
  const q = (sel_) => {
    try { return deepQueryAll(document, sel_); } catch { return []; }
  };
  // What counts as ONE tab, from compute/explore/page-helpers.mjs — not the strip around
  // them, and not a data table's cells.
  const isTab = new Function(`return (${isTabSrc})`)();
  /**
   * A selector that resolves to THIS element and no other.
   *
   * Third copy of this ladder (probe.mjs and probe-controls.mjs have the other
   * two) and it cannot be imported: everything here is serialised into the page,
   * where module scope does not exist. The nav check in
   * .claude/skills/run-cofisample/driver.mjs is what keeps the three from drifting
   * — change one, run it.
   *
   * Uniqueness is the whole point. explore.mjs resolves what this returns with
   * `.filter({hasText}).first()`, and text does NOT disambiguate a control from
   * an identically-labelled twin: Gradio renders its tab strip twice, once
   * aria-hidden and 1px tall to reserve layout width, so a card selector built
   * from the shared class matched the decoy first and every click died on an 8s
   * actionability timeout. `visible()` above already knows which one is real;
   * the selector has to carry that knowledge out of the page.
   */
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
  const sel = (el) => {
    const uniq = (s) => {
      if (!s) return null;
      let m;
      try { m = deepQueryAll(document, s); } catch { return null; }
      return m.length === 1 && m[0] === el ? s : null;
    };
    /**
     * Unique once the element's own label is applied — which is how explore.mjs
     * resolves it (`.filter({hasText}).first()`). Preferred over the positional
     * path below, because a path captured at probe time is clicked later and an
     * app that rebuilds its DOM in between (Gradio, on every tab switch) has
     * moved something else into that nth-child slot. Counts aria-hidden twins
     * too: excluding them would return a selector whose `.first()` is the decoy.
     */
    const withText = (s) => {
      if (!s) return null;
      let m;
      try { m = deepQueryAll(document, s); } catch { return null; }
      const mine = (el.innerText || '').trim();
      if (!mine) return null;
      const hits = m.filter((n) => (n.innerText || '').trim() === mine);
      return hits.length === 1 && hits[0] === el ? s : null;
    };
    if (el.id && !/^[0-9]/.test(el.id)) {
      const s = uniq(`#${CSS.escape(el.id)}`);
      if (s) return s;
    }
    const testid = el.getAttribute('data-testid') || el.getAttribute('data-test-id');
    if (testid) {
      const s = uniq(`[data-testid="${testid}"]`);
      if (s) return s;
    }
    // The stable name is often one node UP — a framework that generates the
    // element's own id frequently still lets an author label the wrapper. Three
    // levels, past which the testid names a section rather than this control.
    //
    // The other two ladders (compute/explore/probe.mjs, compute/explore/probe-controls.mjs) have had
    // this rung for a while and this one did not, for no reason anybody wrote
    // down. It only ever fires when nothing above it matched, so adding it can
    // promote a nav target from a positional path to a stable handle and can
    // never take one away.
    let up = el.parentElement;
    for (let i = 0; i < 3 && up && up !== document.body; i += 1) {
      const t = up.getAttribute('data-testid') || up.getAttribute('data-test-id');
      if (t) {
        const s = uniq(`[data-testid="${t}"] ${el.tagName.toLowerCase()}`);
        if (s) return s;
        break;
      }
      up = up.parentElement;
    }
    const aria = el.getAttribute('aria-label');
    if (aria && aria.length < 40) {
      const s = uniq(`[aria-label="${aria}"]`);
      if (s) return s;
    }
    const cls = (el.className || '').toString().trim().split(/\s+/)
      .filter((c) => c && !/^(is-|has-)/.test(c) && !/\d{3,}/.test(c))[0];
    if (cls) {
      const s = uniq(`${el.tagName.toLowerCase()}.${cls}`);
      if (s) return s;
      const role = el.getAttribute('role');
      if (role) {
        const r = uniq(`${el.tagName.toLowerCase()}.${cls}[role="${role}"]`);
        if (r) return r;
      }
      const t = withText(`${el.tagName.toLowerCase()}.${cls}`);
      if (t) return t;
    }
    return uniq(path(el));
  };

  // Both halves or neither. `attrs || []` used to be the fallback here, which is
  // the silent failure this module exists to end: an empty list reads every
  // element as having no structure at all, and no structure reads as "no".
  if (!attrs?.length || !readerSrc) {
    throw new Error('collectNav: build the arguments with collectorArgs() — '
      + 'attrs and readerSrc travel together or the descriptors come back empty');
  }
  // The shared reader, rebuilt from the source that arrived with the arguments.
  // It cannot be imported — this whole body is serialised into a realm with no
  // modules — so it is handed over as text and rebuilt here in one line.
  // `new Function` survives the target site's CSP: Playwright evaluates through
  // the DevTools protocol, which is exempt. `driver.mjs csp` pins that.
  const readControl = new Function(`return (${readerSrc})`)();

  const out = [];
  const seen = new Set();

  // Links first: a link names a destination, which is the strongest signal an
  // application gives about what its screens are.
  for (const el of q(
    'nav a[href], [role="navigation"] a[href], aside a[href], header a[href], [class*="sidebar"] a[href]')) {
    const a = /** @type {HTMLAnchorElement} */ (el);
    if (!visible(a)) continue;
    const text = clean(a.innerText || a.getAttribute('aria-label'));
    const href = a.href;
    if (!text || !href) continue;
    if (seen.has(href)) continue;
    seen.add(href);
    // readControl first: `href` here is the RESOLVED a.href, and judgeTarget
    // builds a URL from it. The raw attribute must not overwrite it.
    out.push({
      kind: 'goto', selector: sel(a), disabled: disabled(a), covered: covered(a),
      ...readControl(a, ATTRS, { text: text.slice(0, 40) }), href,
    });
  }

  // The shared vocabulary, from compute/explore/page-helpers.mjs. The copy that used to
  // be written out here knew nothing of `bk-tab`, so a Panel app's two tabs
  // were not ranked low as places to look — they were never candidates.
  for (const el of q(tabCandidates).filter(isTab)) {
    const t = /** @type {HTMLElement} */ (el);
    if (!visible(t)) continue;
    const text = clean(t.innerText || t.getAttribute('aria-label'));
    if (!text || seen.has(`tab:${text}`)) continue;
    seen.add(`tab:${text}`);
    out.push({
      kind: 'tab', selector: sel(t) || '[role="tab"]', disabled: disabled(t), covered: covered(t),
      ...readControl(t, ATTRS, { text: text.slice(0, 40) }),
    });
  }

  // Card pickers. Plenty of applications navigate with neither links nor tabs:
  // a "Choose a template" screen is a grid of buttons that all share a class,
  // and each one opens a different view. Three or more visible siblings with
  // the same class and different labels is that shape and almost nothing else —
  // a row of verbs does not come in sixes with a shared class and distinct
  // nouns. They are still BUTTONS, so exploring them is opt-in; see the header.
  //
  // The grid TEST, shared by the two kinds of grid below. It returns one member
  // per group, never all of them: enqueueing every sibling is how a walk once
  // filmed Orchestrator, then Hierarchical, then Router — the same screen three
  // times, one selection apart — and never reached the screen after the picker.
  // See pickExclusiveMember for that bug in full.
  const grids = (nodes, { link = false } = {}) => {
    const groups = new Map();
    for (const el of nodes) {
      if (!visible(el)) continue;
      const cls = (el.className || '').toString().trim().split(/\s+/)
        .filter((c) => c && !/^(is-|has-)/.test(c) && !/\d{3,}/.test(c))[0];
      const text = clean(el.innerText);
      if (!cls || !text || text.length < 3) continue;
      if (!groups.has(cls)) groups.set(cls, []);
      // `el` is kept only to build the selector below — it is a live node and
      // must never reach `out`, which is serialised back out of the page.
      groups.get(cls).push({ text: text.slice(0, 40), cls, tag: el.tagName.toLowerCase(), el });
    }
    const picked = [];
    for (const [cls, members] of groups) {
      const labels = new Set(members.map((m) => m.text));
      if (members.length < 3 || labels.size !== members.length) continue;
      // Same body as isCardCopy — this function cannot import it. A test in
      // compute/explore/explore.test.mjs pins the thresholds in both copies.
      const cardCopy = (el) => {
        const lines = (el.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
        if (lines.length < 2) return false;
        const rest = lines.slice(1).join(' ');
        return rest.length >= (link ? 1 : 12) && !/^[→\-–—]+$/.test(rest);
      };
      if (!members.every((m) => cardCopy(m.el))) continue;
      const chosen = members.find((x) => {
        const on = x.el.getAttribute('aria-checked') === 'true'
          || x.el.getAttribute('aria-pressed') === 'true'
          || x.el.getAttribute('aria-selected') === 'true';
        return !on;
      }) || members[0];
      picked.push({ cls, chosen, members });
    }
    return picked;
  };

  for (const { cls, chosen, members } of grids(q('button, [role="button"]'))) {
    for (const m of (ALL ? members : [chosen])) {
      if (seen.has(`card:${m.text}`)) continue;
      seen.add(`card:${m.text}`);
      out.push({
        kind: 'card', selector: sel(m.el) || `${m.tag}.${cls}`,
        disabled: disabled(m.el), covered: covered(m.el),
        ...readControl(m.el, ATTRS, { text: m.text }),
      });
    }
  }

  // The same grid, made of LINKS.
  //
  // The link loop at the top only looks inside nav / aside / header / sidebar,
  // because that is where an application keeps its menu. A content grid is not
  // there — and on a listings, catalogue or gallery site the grid IS the site.
  // Three `<a class="card">`s in a `.cards` div matched neither that loop nor
  // the button grid above, so the listings on a listings page were not merely
  // ranked low, they were never candidates: a tour of one reported "1 screen"
  // and skipped nothing, because there was nothing to skip.
  //
  // Emitted as `goto` rather than `card`: an anchor has an href, so it gets the
  // protocol, same-host and bare-fragment checks the link path already does,
  // and it is not gated behind --follow-buttons, which is about pressing things
  // that are not links.
  const linkGrids = /** @type {HTMLAnchorElement[]} */ (q('a[href]'))
    .filter((a) => !seen.has(a.href));   // already taken by the nav loop
  for (const { cls, chosen, members } of grids(linkGrids, { link: true })) {
    for (const m of (ALL ? members : [chosen])) {
      if (seen.has(`card:${m.text}`) || seen.has(m.el.href)) continue;
      seen.add(`card:${m.text}`);
      seen.add(m.el.href);
      out.push({
        kind: 'goto',
        selector: sel(m.el) || `${m.tag}.${cls}`,
        disabled: disabled(m.el), covered: covered(m.el),
        ...readControl(m.el, ATTRS, { text: m.text }),
        href: m.el.href,   // resolved, like the nav loop — see the note there
      });
    }
  }

  // A LONE button that names a place.
  //
  // Cards come in grids; plenty of applications advance through a single button
  // instead. A tour of a real agent platform reached "Configure Agents" and
  // stopped there every time, because the next step — "Workspace Prompt" — is
  // one button with no siblings, so nothing above collected it and the walk
  // dead-ended two screens short of the thing the video exists to show.
  //
  // The test is DESTINATION vs ACTION, and it is the whole reason this is safe
  // to have on by default. "Workspace Prompt" and "Agent Graphs" name somewhere
  // to be. "Launch", "Run", "+ Add Agent", "✎ Edit" name something to do — those
  // are pressed by the press planner, on the screen they belong to, not followed
  // as if they were a corridor. A leading verb is what separates the two.
  //
  // `fix` and `convert` belong here the same way `generate` does. Without them,
  // "Fix ✦" was collected as a forward target, toured as its own screen, and
  // dropped by fit — so the button the video exists to show never ran.
  const ACTS = /^(launch|run|deploy|execute|generate|build|compile|train|simulate|analyse|analyze|evaluate|process|submit|publish|render|send|start|go|play|invoke|trigger|apply|fix|convert|view|add|create|new|edit|save|update|import|export|upload|download|copy|duplicate|clone|share|invite|refresh|reload|retry|cancel|back|previous|close|choose|pick|select|restore|reset|auto-tune|shutdown|stop)\b/i;
  for (const el of q('button, [role="button"]')) {
    const b = /** @type {HTMLElement} */ (el);
    if (!visible(b)) continue;
    const text = clean(b.innerText);
    if (!text || text.length < 3 || text.length > 40) continue;
    if (seen.has(`card:${text}`) || seen.has(`fwd:${text}`)) continue;
    // Strip decoration the same way the refusal rules do, or "▶ Run" reads as a
    // destination because the pattern is anchored and the label starts with ▶.
    const bare = text.replace(/^[^\p{L}\p{N}]+/u, '').trim();
    if (!bare) continue;
    // A slash or pipe is a tab strip ("Fix / Convert"), not a verb. Those are
    // places to visit. Without this, adding `fix` to ACTS made the convert
    // panel unreachable because the tab that opens it was classified as work.
    if (ACTS.test(bare) && !/\s[/|]\s/.test(bare)) continue;
    // Two words or more, or a single capitalised noun. A one-word lowercase
    // label is far more often a verb this list has not met than a place.
    const words = bare.split(/\s+/);
    if (words.length < 2 && !/^[A-Z]/.test(bare)) continue;
    const cls = (b.className || '').toString().trim().split(/\s+/)
      .filter((c) => c && !/^(is-|has-)/.test(c) && !/\d{3,}/.test(c))[0];
    const selector = sel(b)
      || (cls ? `${b.tagName.toLowerCase()}.${cls}` : b.tagName.toLowerCase());
    seen.add(`fwd:${text}`);
    out.push({
      kind: 'forward', selector, disabled: disabled(b), covered: covered(b),
      ...readControl(b, ATTRS, { text }),
    });
  }

  return out;
}
/* c8 ignore stop */
/**
 * Both shapes of "off", because two different producers write this key.
 *
 * `collectNav` and `probe.mjs` write a BOOLEAN from the shared predicate in
 * compute/explore/page-helpers.mjs. A descriptor that reached here another way carries the
 * ATTRIBUTE instead, where presence is the signal and `getAttribute` returns
 * `''` for `<button disabled>` — falsy, so a `!target.disabled` test would read
 * a disabled button as live. That is the bug this function exists to not have.
 *
 * `aria-disabled` is compared to `'true'` rather than tested for presence:
 * `aria-disabled="false"` is an author saying ENABLED.
 */
function isDisabled(target) {
  const own = target?.disabled;
  if (own === true) return true;
  if (typeof own === 'string' && own !== 'false') return true;
  return target?.ariaDisabled === 'true';
}

/**
 * Is this worth visiting, and is it safe to?
 *
 * Exported because the rules are the interesting part of this module and
 * deserve to be testable without a browser.
 *
 * @param {import('./descriptor.mjs').Descriptor & { kind: string }} target
 *   A nav target carries the whole descriptor. It used to carry four keys,
 *   which is why every navigation target was judged as a bare label.
 * @returns `{ ok, rank, reason, unknown }` — rank orders the survivors, lower first
 */
export function judgeTarget(target, startUrl, opts = {}) {
  const text = target?.text || '';
  if (!text) return { ok: false, rank: 99, reason: 'no label' };
  // Before any rule about whether we WANT to press it: can it be pressed at
  // all? Playwright waits for a disabled control to become enabled and gives up
  // at 8s with nothing but "Timeout 8000ms exceeded", which reads like a wrong
  // selector — so cofi's "Configure Agents", disabled until a card is chosen,
  // cost eight seconds and a misleading skip line every time the walk came back
  // to it. Named as disabled here so the skip says what actually happened.
  if (isDisabled(target)) {
    return { ok: false, rank: 99, reason: 'disabled — the app has switched it off' };
  }
  if (isForbidden(text)) {
    return { ok: false, rank: 99, reason: 'destructive or terminal — not pressed' };
  }
  // The caller's list — what the operator typed with --refuse, and what an
  // earlier tour learned the hard way; mayOperate cannot tell them apart, which
  // is what keeps the refusal list singular.
  //
  // This was missing, and the breadth pass is where MOST of a browser tour's
  // pressing happens: `refuse` reached walkRoute, followForward and walkWithLLM
  // and never the loop over judged targets. So `--refuse "Rebuild Index"` was
  // documented, accepted, threaded three layers down, and silently ignored on
  // the main path — and a control an earlier tour learned to leave alone was
  // announced as left alone and then pressed anyway.
  // The whole target, not its text: href and role are what let the structural
  // rules recognise a link or a tab on a site we do not own.
  const allowed = mayOperate(target, { refuse: opts.refuse || [], kind: opts.kind || 'own-app' });
  // `unknown` travels with the verdict. Collapsing it into an ordinary refusal
  // here would put a broken collector back into the skipped list, which is
  // where it hid the first time.
  if (!allowed.ok) {
    return { ok: false, rank: 99, reason: allowed.reason, unknown: allowed.unknown };
  }

  // Cards and lone forward buttons are both BUTTONS, and following them is what
  // --no-follow-buttons turns off. On by default: plenty of applications have no
  // nav links at all, and a tour that refuses buttons films their front door.
  if ((target.kind === 'card' || target.kind === 'forward') && !opts.followButtons) {
    return { ok: false, rank: 99, reason: 'a button — following buttons is off' };
  }

  if (target.kind === 'goto') {
    let here;
    let there;
    try {
      here = new URL(startUrl);
      there = new URL(target.href, startUrl);
    } catch {
      return { ok: false, rank: 99, reason: 'unreadable href' };
    }
    if (!/^https?:$/.test(there.protocol)) {
      return { ok: false, rank: 99, reason: `not a page (${there.protocol})` };
    }
    // Same HOST, not same origin. An application is regularly split across
    // ports in development — a UI on :3000 linking to a console on :3001 is one
    // application, and refusing that as "leaves the application" would make the
    // tour depend on which port things happened to be started on. Comparing
    // hostnames keeps it off other people's sites without caring about ports.
    if (there.hostname !== here.hostname) {
      return { ok: false, rank: 99, reason: 'leaves the application' };
    }
    // A bare fragment is the same screen with the scrollbar moved.
    if (there.href.split('#')[0] === here.href.split('#')[0] && there.hash) {
      return { ok: false, rank: 99, reason: 'same page, different anchor' };
    }
  }

  // A lone button ranks below links, tabs and cards: it is the loosest signal
  // here, so it is tried once the surer routes are exhausted rather than
  // competing with them for the screen budget.
  const base = target.kind === 'forward' ? 3 : 1;
  return { ok: true, rank: LOW_VALUE.test(text) ? base + 1 : base, reason: null };
}

/**
 * One member of an exclusive grid (radio cards, coordinator picker).
 *
 * The walk used to enqueue every sibling, so Choose Coordinator filmed
 * Orchestrator then Hierarchical then Router — the same screen, one selection
 * at a time, never Configure Agents. Prefer a member that is not already on.
 */
export function pickExclusiveMember(members) {
  if (!Array.isArray(members) || members.length === 0) return null;
  return members.find((m) => m && m.checked === false) || members[0];
}

/**
 * Is this the "go on" control of a select-then-advance screen?
 *
 * Exported for the same reason judgeTarget is: deciding what cofisample is willing
 * to press is the interesting part, and it should be checkable without a browser.
 */
/**
 * A lone button that names somewhere to BE, not something to DO.
 *
 * Keep the verb list in collectNav's ACTS in the same shape — that copy cannot
 * import this (it runs in the page). "Choose Coordinator" is a verb; treating
 * it as a place made the deep walk click it and undo the picker.
 */
export function isPlaceName(label) {
  const text = String(label || '').replace(/\s+/g, ' ').trim();
  const bare = text.replace(/^[^\p{L}\p{N}]+/u, '').trim();
  if (!bare || text.length < 3 || text.length > 40) return false;
  if (!mayOperate(label).ok) return false;
  if (workBoost(label) > 0) return false;
  if (isTeardown(label)) return false;
  const ACTS = /^(launch|run|deploy|execute|generate|build|compile|train|simulate|analyse|analyze|evaluate|process|submit|publish|render|send|start|go|play|invoke|trigger|apply|fix|convert|view|add|create|new|edit|save|update|import|export|upload|download|copy|duplicate|clone|share|invite|refresh|reload|retry|cancel|back|previous|close|choose|pick|select|restore|reset|auto-tune|shutdown|stop)\b/i;
  if (ACTS.test(bare) && !/\s[/|]\s/.test(bare)) return false;
  const words = bare.split(/\s+/);
  if (words.length < 2 && !/^[A-Z]/.test(bare)) return false;
  return true;
}

export function isAdvance(label, allow = [], policy = null) {
  const raw = String(label || '').replace(/\s+/g, ' ').trim();
  // Decoration off before matching: a leading glyph must not be able to sneak a
  // label past a refusal. See bareLabel in compute/explore/navigate.mjs for the bug this is.
  const text = raw.replace(/^[^\p{L}\p{N}]+/u, '').trim();
  if (!text || raw.length > 40) return false;

  // An explicit allow-list wins over every rule below it. This is how someone
  // says "yes, I know what Launch Agent Swarm does, film it anyway" — a
  // decision only the person who owns the application can make, so it is never
  // inferred and never a default.
  if (allow.some((a) => {
    const want = a.toLowerCase();
    return want === raw.toLowerCase() || want === text.toLowerCase();
  })) return true;

  if (isForbidden(text)) return false;

  // The advance vocabulary is written for an app you own, where "Continue" and
  // "Get started" walk a wizard you built. On a site we do not own they are the
  // front door of a signup funnel, and this path presses them WITHOUT asking
  // mayOperate — so third-party mode has to ask here or the whole allowlist is
  // walked around by the forward pass.
  if (policy && policy.kind === 'third-party' && !mayOperate(label, policy).ok) return false;

  return ADVANCE.test(text);
}

/**
 * Which advance control to press, given labels already used to get here.
 *
 * DOM order used to win: on Configure Agents the stepper still says
 * "Configure Agents", that matches ^configure, and the walk clicked the
 * current step, saw the same screen, and stopped — never Workspace Prompt →.
 */
export function pickAdvance(candidates = [], tried = [], policy = null) {
  const done = new Set((tried || []).map((t) => String(t).toLowerCase().trim()).filter(Boolean));
  return (candidates || []).find((c) => {
    const text = String(c?.text || '').trim();
    if (!text || done.has(text.toLowerCase())) return false;
    // Reachability before vocabulary. "Next" is a perfectly good advance verb
    // and one under an open overlay still cannot be clicked: a tour of
    // Bootstrap pressed Search, filmed the overlay, then chained forward
    // through the page beneath it and lost five beats to
    // `DocSearch-Container … intercepts pointer events`, 15s each.
    //
    // Asked HERE rather than in the collector for the reason `covered()` is
    // only ever reported by the page: the DOM answers what is on top, Node
    // decides what may be driven. A candidate carrying neither field is the
    // ordinary case, not a refusal — see operable().
    if (!operable(c)) return false;
    return isAdvance(text, [], policy);
  }) || null;
}

