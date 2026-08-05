/**
 * What counts as navigation, and what herocap refuses to press.
 *
 * Split out of explore.mjs because these are RULES, not browser driving. They
 * decide which controls are worth visiting and which are refused outright — and
 * a rule you can only exercise by launching Chromium is a rule nobody tests.
 * explore.mjs drives the page; this decides where driving it is worthwhile.
 */
// Shared with every other path — see core/refusals.mjs. Kept exported under the
// old name because explore-walk.mjs and the tests import it from here.
export { mayOperate } from './refusals.mjs';
export const FORBIDDEN = /^(log ?out|sign ?out|exit|quit|delete|destroy|remove|uninstall|revoke|wipe|purge|reset|deactivate|cancel subscription|close account|pay|purchase|buy|checkout|subscribe)\b/i;

/** Visited last if at all: real, but nobody's product tour opens on them. */
const LOW_VALUE = /(settings|preferences|profile|account|billing|admin|help|support|docs|documentation|about|legal|privacy|terms|changelog)/i;


/**
 * "Now go on" — the second half of a select-then-advance screen.
 *
 * Plenty of applications are wizards: the cards on a "Choose a coordinator"
 * screen SELECT, and a separate control ADVANCES. Pressing a card alone leaves
 * the page exactly as it was, so an explorer that stops there concludes the app
 * has one screen when it has five.
 *
 * Widened deliberately. This used to be navigational verbs ONLY, with a comment
 * explaining that "Deploy", "Run", "Launch" and "Submit" must not be reachable
 * this way. That was the right call when a tour was not supposed to press
 * things; it is the wrong one now. Those verbs are what the product DOES, and a
 * wizard whose last step is "Generate" has its payoff behind exactly that
 * button. What must not be reachable is in core/refusals.mjs, and it is short.
 */
const ADVANCE = /^(continue|next|proceed|configure|review|get started|start|choose|select|deploy|run|launch|execute|submit|generate|build|create|analyse|analyze|apply|save|send|publish|import|upgrade|confirm)\b|→\s*$/i;

/**
 * Navigation targets, in the page's own order.
 *
 * Runs in the browser, so it is self-contained — every constant it needs is
 * declared inside it. (A module-level regex here is a ReferenceError at
 * evaluate time; see core/evidence.mjs for the same rule and the same reason.)
 */
/* c8 ignore start — executes in the page, not under the test runner */
export function collectNav() {
  // A card is a heading plus a paragraph of explanation. Its NAME is the first
  // line; taking the whole innerText gives "Router Intelligently classifies
  // requests…", which is not what anyone calls that screen. Same rule the
  // handle collector in probe.mjs uses.
  const clean = (s) => (s || '').split('\n')[0].replace(/\s+/g, ' ').trim();
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
  };
  const sel = (el) => {
    if (el.id && !/^[0-9]/.test(el.id)) return `#${el.id}`;
    const testid = el.getAttribute('data-testid') || el.getAttribute('data-test-id');
    if (testid) return `[data-testid="${testid}"]`;
    const aria = el.getAttribute('aria-label');
    if (aria && aria.length < 40) return `[aria-label="${aria}"]`;
    return null;
  };

  const out = [];
  const seen = new Set();

  // Links first: a link names a destination, which is the strongest signal an
  // application gives about what its screens are.
  for (const a of document.querySelectorAll(
    'nav a[href], [role="navigation"] a[href], aside a[href], header a[href], [class*="sidebar"] a[href]')) {
    if (!visible(a)) continue;
    const text = clean(a.innerText || a.getAttribute('aria-label'));
    const href = a.href;
    if (!text || !href) continue;
    if (seen.has(href)) continue;
    seen.add(href);
    out.push({ kind: 'goto', text: text.slice(0, 40), href, selector: sel(a) });
  }

  for (const t of document.querySelectorAll('[role="tab"], .tab, [class*="tab-item"]')) {
    if (!visible(t)) continue;
    const text = clean(t.innerText || t.getAttribute('aria-label'));
    if (!text || seen.has(`tab:${text}`)) continue;
    seen.add(`tab:${text}`);
    out.push({ kind: 'tab', text: text.slice(0, 40), selector: sel(t) || '[role="tab"]' });
  }

  // Card pickers. Plenty of applications navigate with neither links nor tabs:
  // a "Choose a template" screen is a grid of buttons that all share a class,
  // and each one opens a different view. Three or more visible siblings with
  // the same class and different labels is that shape and almost nothing else —
  // a row of verbs does not come in sixes with a shared class and distinct
  // nouns. They are still BUTTONS, so exploring them is opt-in; see the header.
  const groups = new Map();
  for (const b of document.querySelectorAll('button, [role="button"]')) {
    if (!visible(b)) continue;
    const cls = (b.className || '').toString().trim().split(/\s+/)
      .filter((c) => c && !/^(is-|has-)/.test(c) && !/\d{3,}/.test(c))[0];
    const text = clean(b.innerText);
    if (!cls || !text || text.length < 3) continue;
    if (!groups.has(cls)) groups.set(cls, []);
    groups.get(cls).push({ text: text.slice(0, 40), cls, tag: b.tagName.toLowerCase() });
  }
  for (const [cls, members] of groups) {
    const labels = new Set(members.map((m) => m.text));
    if (members.length < 3 || labels.size !== members.length) continue;
    for (const m of members) {
      if (seen.has(`card:${m.text}`)) continue;
      seen.add(`card:${m.text}`);
      out.push({ kind: 'card', text: m.text, selector: `${m.tag}.${cls}` });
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
  const ACTS = /^(launch|run|deploy|execute|generate|build|compile|train|simulate|analyse|analyze|evaluate|process|submit|publish|render|send|start|go|play|invoke|trigger|apply|add|create|new|edit|save|update|import|export|upload|download|copy|duplicate|clone|share|invite|refresh|reload|retry|cancel|back|previous|close)\b/i;
  for (const b of document.querySelectorAll('button, [role="button"]')) {
    if (!visible(b)) continue;
    const text = clean(b.innerText);
    if (!text || text.length < 3 || text.length > 40) continue;
    if (seen.has(`card:${text}`) || seen.has(`fwd:${text}`)) continue;
    // Strip decoration the same way the refusal rules do, or "▶ Run" reads as a
    // destination because the pattern is anchored and the label starts with ▶.
    const bare = text.replace(/^[^\p{L}\p{N}]+/u, '').trim();
    if (!bare || ACTS.test(bare)) continue;
    // Two words or more, or a single capitalised noun. A one-word lowercase
    // label is far more often a verb this list has not met than a place.
    const words = bare.split(/\s+/);
    if (words.length < 2 && !/^[A-Z]/.test(bare)) continue;
    const cls = (b.className || '').toString().trim().split(/\s+/)
      .filter((c) => c && !/^(is-|has-)/.test(c) && !/\d{3,}/.test(c))[0];
    const id = b.id && !/^[0-9]/.test(b.id) ? `#${CSS.escape(b.id)}` : null;
    const selector = id || (cls ? `${b.tagName.toLowerCase()}.${cls}` : b.tagName.toLowerCase());
    seen.add(`fwd:${text}`);
    out.push({ kind: 'forward', text, selector });
  }

  return out;
}
/* c8 ignore stop */
/**
 * Is this worth visiting, and is it safe to?
 *
 * Exported because the rules are the interesting part of this module and
 * deserve to be testable without a browser.
 *
 * @returns { ok, rank, reason } — rank orders the survivors, lower first
 */
export function judgeTarget(target, startUrl, opts = {}) {
  const text = target?.text || '';
  if (!text) return { ok: false, rank: 99, reason: 'no label' };
  if (FORBIDDEN.test(text)) {
    return { ok: false, rank: 99, reason: 'destructive or terminal — not pressed' };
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
 * Is this the "go on" control of a select-then-advance screen?
 *
 * Exported for the same reason judgeTarget is: deciding what herocap is willing
 * to press is the interesting part, and it should be checkable without a browser.
 */
export function isAdvance(label, allow = []) {
  const raw = String(label || '').replace(/\s+/g, ' ').trim();
  // Decoration off before matching: a leading glyph must not be able to sneak a
  // label past a refusal. See bareLabel in core/navigate.mjs for the bug this is.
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

  if (FORBIDDEN.test(text)) return false;
  return ADVANCE.test(text);
}

