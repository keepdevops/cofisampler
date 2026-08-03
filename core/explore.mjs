/**
 * Walk the application, not just its front door.
 *
 * `init` probes one URL in one state, which is why a scaffolded video is always
 * a tour of a single screen. This visits the places the app's own navigation
 * points at — nav links, sidebar entries, tabs — and probes each one, so a
 * planner has real screens to build a video out of.
 *
 * ── What it will and will not press ────────────────────────────────────────
 *
 * It follows LINKS and TABS. It does not press buttons.
 *
 * That is not timidity, it is the only defensible default: this is someone's
 * running application, and a button is where the verbs live. "Delete", "Deploy",
 * "Send", "Run all agents" are all one click from a nav bar, and an explorer
 * that pressed them to see what happened would be a data-loss bug with a video
 * attached. Links and tabs are how an app says "here is another view of your
 * data"; buttons are how it says "do something to it".
 *
 * On top of that, anything whose label reads destructive or terminal is skipped
 * outright — logging the tour out halfway through would end it, and would leave
 * every later screen a login page.
 */

import { chromium } from 'playwright-core';
import { resolveExecutable } from './browser.mjs';
import { probePage, DEFAULT_SETTLE_MS } from './probe.mjs';
import { digestEvidence } from './evidence.mjs';

/** Never visited, whatever kind of control it is. */
const FORBIDDEN = /(log ?out|sign ?out|delete|remove|destroy|revoke|cancel subscription|danger|reset|uninstall|deactivate)/i;

/** Visited last if at all: real, but nobody's product tour opens on them. */
const LOW_VALUE = /(settings|preferences|profile|account|billing|admin|help|support|docs|documentation|about|legal|privacy|terms|changelog)/i;

export const DEFAULT_MAX_SCREENS = 6;

/**
 * "Now go on" — the second half of a select-then-advance screen.
 *
 * Plenty of applications are wizards: the cards on a "Choose a coordinator"
 * screen SELECT, and a separate control ADVANCES. Pressing a card alone leaves
 * the page exactly as it was, so an explorer that stops there concludes the app
 * has one screen when it has five.
 *
 * Deliberately narrow, and it is a list of navigational verbs only. "Deploy",
 * "Run", "Launch", "Submit", "Confirm", "Pay" are the ones that make something
 * happen in the world rather than move you along, and none of them are here —
 * advancing a wizard must not be a way to smuggle in the button press the
 * default refuses to make.
 */
const ADVANCE = /^(continue|next|proceed|configure|review|get started|start|choose|select)\b|→\s*$/i;

/**
 * Navigation targets, in the page's own order.
 *
 * Runs in the browser, so it is self-contained — every constant it needs is
 * declared inside it. (A module-level regex here is a ReferenceError at
 * evaluate time; see core/evidence.mjs for the same rule and the same reason.)
 */
/* c8 ignore start — executes in the page, not under the test runner */
function collectNav() {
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

  // A card is a button, and pressing someone's buttons is opt-in. See the
  // module header for why this is the one default worth being timid about.
  if (target.kind === 'card' && !opts.followButtons) {
    return { ok: false, rank: 99, reason: 'a button — pass --follow-buttons to include it' };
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

  return { ok: true, rank: LOW_VALUE.test(text) ? 2 : 1, reason: null };
}

/**
 * Is this the "go on" control of a select-then-advance screen?
 *
 * Exported for the same reason judgeTarget is: deciding what herocap is willing
 * to press is the interesting part, and it should be checkable without a browser.
 */
export function isAdvance(label) {
  const text = String(label || '').replace(/\s+/g, ' ').trim();
  if (!text || text.length > 40) return false;
  if (FORBIDDEN.test(text)) return false;
  return ADVANCE.test(text);
}

/**
 * Press the advance control, if the screen has one.
 *
 * @returns the step taken ({ selector, text }) or null
 */
async function pressAdvance(page, settleMs) {
  const candidates = await page.evaluate(() => {
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return false;
      const s = getComputedStyle(el);
      return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
    };
    return Array.from(document.querySelectorAll('button, [role="button"], a'))
      .filter((el) => visible(el) && !el.disabled)
      .map((el) => ({
        text: (el.innerText || '').split('\n')[0].replace(/\s+/g, ' ').trim(),
        tag: el.tagName.toLowerCase(),
      }))
      .filter((c) => c.text);
  });

  const hit = candidates.find((c) => isAdvance(c.text));
  if (!hit) return null;

  // Scoped to things that are actually clickable. A bare getByText matches ANY
  // node containing the string — including a <style> rule in <head> whose CSS
  // mentions it, which is what this hit on the first attempt.
  const CLICKABLE = 'button, [role="button"], a';
  try {
    await page.locator(CLICKABLE).filter({ hasText: hit.text }).first().click({ timeout: 8000 });
  } catch {
    return null;   // it moved or is covered; not worth failing the tour over
  }
  await page.waitForTimeout(settleMs);
  return { selector: hit.tag, text: hit.text };
}

/** A screen's identity, so two routes to the same view are not toured twice. */
function signature(probe) {
  const copy = probe.copy || {};
  return [copy.title, copy.h1?.[0], copy.h2?.[0], (probe.buttons || []).length].join('|');
}

/**
 * Tour the application.
 *
 * @param url   where to start
 * @param opts  { maxScreens, settleMs, storageState, followButtons, width,
 *                height, log }
 * @returns { screens, skipped } — screens[0] is always the start URL, and each
 *          carries { name, kind, url, selector, probe, digest }
 * @throws if the start URL cannot be reached; anything after that is reported
 *         and skipped, because one dead link should not end the tour.
 */
export async function exploreApp(url, opts = {}) {
  const log = opts.log || (() => {});
  const maxScreens = Math.max(1, Number(opts.maxScreens ?? DEFAULT_MAX_SCREENS));
  const settleMs = opts.settleMs ?? DEFAULT_SETTLE_MS;

  const exe = resolveExecutable();
  const browser = await chromium.launch({ executablePath: exe.path, headless: true });
  const screens = [];
  const skipped = [];

  try {
    const ctxOpts = { viewport: { width: opts.width || 1600, height: opts.height || 900 } };
    if (opts.storageState) ctxOpts.storageState = opts.storageState;
    const page = await (await browser.newContext(ctxOpts)).newPage();

    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: opts.timeoutMs || 30000 });
    } catch (err) {
      throw new Error(
        `explore: cannot reach ${url} — ${err.message}\n`
        + '  Is the app running? herocap films a live UI; there is nothing to tour otherwise.');
    }

    const home = await probePage(page, { ...opts, url, log });
    screens.push({
      name: home.copy?.h1?.[0] || home.copy?.title || 'Home',
      kind: 'home', url, selector: null, probe: home, digest: digestEvidence(home),
    });
    const seen = new Set([signature(home)]);

    const targets = await page.evaluate(collectNav);
    const judged = targets
      .map((t) => ({ t, j: judgeTarget(t, url, { followButtons: opts.followButtons }) }))
      .filter((e) => {
        if (e.j.ok) return true;
        skipped.push(`${e.t.text || '(unlabelled)'} — ${e.j.reason}`);
        return false;
      })
      .sort((a, b) => a.j.rank - b.j.rank);

    log(`  ${judged.length} place(s) to look, ${skipped.length} skipped`);

    for (const { t } of judged) {
      if (screens.length >= maxScreens) {
        skipped.push(`${t.text} — stopped at --max-screens ${maxScreens}`);
        continue;
      }
      // Where the page stood before this target was tried, so a control that
      // did nothing can be reported as such rather than as a duplicate screen.
      const beforeSig = signature(await probePage(page, {
        ...opts, url: page.url(), settleMs: 0, log: () => {},
      }));
      const beforeUrl = page.url();

      try {
        if (t.kind === 'goto') {
          await page.goto(t.href, { waitUntil: 'domcontentloaded', timeout: 20000 });
        } else {
          // A card leads AWAY from the picker, so the next card has to be
          // reached from the picker again. A tab does not — tabs live on the
          // screen they switch, and going home would undo the previous one.
          if (t.kind === 'card' && page.url() !== url) {
            await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
            await page.waitForTimeout(settleMs);
          }
          await page.locator(t.selector).filter({ hasText: t.text }).first()
            .click({ timeout: 8000 });
        }
        await page.waitForTimeout(settleMs);
      } catch (err) {
        // One unreachable screen is not a reason to abandon the tour.
        skipped.push(`${t.text} — could not open (${String(err.message).split('\n')[0]})`);
        continue;
      }

      // Every click needed to GET here, so the video can retrace them. A card
      // is one step; a card on a wizard is two.
      const steps = t.kind === 'card' ? [{ selector: t.selector, text: t.text }] : [];

      // Select-then-advance: the card changed nothing, so look for the control
      // that moves the wizard on before concluding this is a dead end.
      if (t.kind === 'card' && signature(await probePage(page, {
        ...opts, url: page.url(), settleMs: 0, log: () => {},
      })) === beforeSig && page.url() === beforeUrl) {
        const advanced = await pressAdvance(page, settleMs);
        if (advanced) {
          steps.push(advanced);
          log(`  · ${t.text} only selects — advanced with "${advanced.text}"`);
        }
      }

      const probe = await probePage(page, { ...opts, url: page.url(), log: () => {} });
      const sig = signature(probe);
      if (seen.has(sig)) {
        // Worth telling apart. "Nothing happened" means the control is not
        // navigation at all — a selection in a wizard, or a screen the app
        // could not render — and that is a fact about the app the person can
        // act on. "Somewhere already toured" just means two routes, one screen.
        skipped.push(sig === beforeSig && page.url() === beforeUrl
          ? `${t.text} — pressing it changed nothing on the page`
          : `${t.text} — the same screen as one already toured`);
        continue;
      }
      seen.add(sig);

      screens.push({
        name: probe.copy?.h1?.[0] || t.text,
        kind: t.kind,
        url: page.url(),
        selector: t.selector,
        text: t.text,
        steps,
        probe,
        digest: digestEvidence(probe),
      });
      log(`  + ${t.kind === 'tab' ? 'tab' : 'screen'}: ${t.text}`);
    }

    return { screens, skipped };
  } finally {
    await browser.close();
  }
}
