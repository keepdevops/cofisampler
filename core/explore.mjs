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
import { diffDigests } from './effect.mjs';
import { dismissConsent } from './consent.mjs';
import { assertOpenDoor } from './access.mjs';
import { collectNav, judgeTarget, isAdvance } from './explore-nav.mjs';
import { collectorArgs, assertComplete, describeControl } from './descriptor.mjs';
import { optionTargets, pickOption } from './explore-options.mjs';
import { findHelpLink, readHelp } from './help-page.mjs';
import { flowRankBoost } from './knowledge/flows.mjs';
import { lessonsInto } from './learned-cycle.mjs';
import { followForward, walkRoute, pressAdvance } from './explore-walk.mjs';

// Re-exported: these were this module's surface before the rules moved into
// their own file, and a split should not break anyone's import.
export { judgeTarget, isAdvance };

export const DEFAULT_MAX_SCREENS = 12;

/**
 * Read the page's navigation targets, and prove the schema came back whole.
 *
 * The assertion is the point of the wrapper. `page.evaluate` structured-clones
 * its result and checks nothing: a target missing `rel` or `formInputTypes` is
 * a perfectly valid object, and `mayOperate` then reads `undefined` — which is
 * indistinguishable from "this element does not have that attribute". Missing
 * read as NO, no selected a branch, and a lead-capture form was pressed for
 * being called "Search homes near me".
 *
 * So it throws here, at the seam, before anything judges anything. This is the
 * type system the isolate does not have.
 */
async function readNav(page, navOpts = {}) {
  return assertComplete(
    await page.evaluate(collectNav, { ...collectorArgs(), ...navOpts }),
    'explore-nav.mjs collectNav()',
  );
}

/**
 * One navigation target, deduped across home and per-screen rescans.
 *
 * The selector is part of the key. Keyed on kind + text alone, "Edit" on a
 * later screen WAS the "Edit" from home, and was never offered — no skip line,
 * so nothing said a screen had gone unvisited. A control seen again from
 * another screen still dedupes, because its proven-unique selector is the same.
 */
export function targetKey(t) {
  if (t?.kind === 'goto') return `goto:${t.href}`;
  // Not the kind: collectNav's tab pass and its lone-forward pass both report a
  // place-named tab, and the same element twice is one place to look. The first
  // kind offered wins, and the tab pass runs first.
  return `el:${t?.selector ?? ''}:${t?.text}`;
}

/**
 * The breadth pass's work list: what is left is kept sorted, what was taken is
 * kept in order.
 *
 * Two lists, because one did not work. The queue used to be walked by an index
 * and re-sorted WHOLE on every offer, so a target found on a screen sorted in
 * front of the cursor: [A, B] → visit A → offer C → [C, A, B] with the cursor
 * at 1. A was visited twice and C never. Nothing in `npm test` runs that loop,
 * which is why it lasted.
 */
export function targetQueue() {
  /** @type {{ t: any, rank: number }[]} */
  const pending = [];
  /** @type {{ t: any, rank: number }[]} */
  const taken = [];
  return {
    /** @param {{ t: any, rank: number }[]} entries */
    offer(entries) {
      pending.push(...entries);
      pending.sort(preferDirected);
    },
    next() {
      const e = pending.shift();
      if (e) taken.push(e);
      return e;
    },
    tried: () => [...taken],
    get size() { return pending.length; },
  };
}

/**
 * The click that presses a target, as a replayable step — or null for a link,
 * which navigates by itself and needs no step.
 */
export function ownStep(t) {
  if (t?.kind === 'goto') return null;
  return {
    selector: t.selector,
    text: t.text,
    ...(t.kind === 'option' ? { action: 'selectOption', option: t.option || t.text } : {}),
  };
}

/**
 * How to get back to the screen a target opened: a URL to start from, and the
 * clicks from there.
 *
 * A target found away from the front door carries `via` — the route to the
 * screen it was found ON — so its own route is that plus its own click. A link
 * starts from wherever it landed, because loading that URL is the whole route.
 *
 * @param t  the target, possibly carrying `via: { from, steps }`
 * @param where  `{ homeUrl, arrivedUrl }` — the tour's start, and the page after pressing
 */
export function routeTo(t, { homeUrl, arrivedUrl }) {
  const own = ownStep(t);
  if (!own) return { from: arrivedUrl, steps: [] };
  if (t.via) return { from: t.via.from, steps: [...t.via.steps, own] };
  return { from: homeUrl, steps: [own] };
}

/** A route's identity, so "is the page already there?" is a string compare. */
export function routeKey(route) {
  if (!route) return null;
  return JSON.stringify([route.from,
    (route.steps || []).map((s) => [s.selector ?? null, s.text ?? null, s.option ?? null])]);
}

/**
 * Whether the page must be walked back to where this target was found before
 * pressing it.
 *
 * A target collected on some screen is a selector into THAT screen's DOM. The
 * loop used to press it on whatever page was up — after the deeper walk had
 * moved on, or after a sibling target had navigated — and the failure read as
 * "could not open", which blames the control for the walk standing in the
 * wrong place. A link is exempt: it navigates by href from anywhere.
 *
 * @param t     the target
 * @param here  routeKey of the route the page is known to be on, or null
 */
export function needsReplay(t, here) {
  if (!t?.via || t.kind === 'goto') return false;
  return routeKey(t.via) !== here;
}

/**
 * Walk the page along a route: load its start, then replay its clicks.
 * Throws on the first step that cannot be pressed; the caller reports it.
 */
async function replayRoute(page, route, settleMs) {
  await page.goto(route.from, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForTimeout(settleMs);
  for (const step of route.steps) {
    if (step.action === 'selectOption') {
      await pickOption(page, step);
    } else {
      await page.locator(step.selector).filter({ hasText: step.text }).first()
        .click({ timeout: 8000 });
    }
    await page.waitForTimeout(settleMs);
  }
}

/**
 * A screen's identity, so two routes to the same view are not toured twice.
 * Exported so the LLM walk dedupes against exactly the same screens.
 *
 * Being too COARSE here is the expensive direction, and it is silent: two
 * different screens sharing a key are reported as "pressing it changed nothing
 * on the page" and dropped, so the tour exits 0, writes a valid profile, passes
 * doctor, and films one screen. Being too fine only tours a screen twice, which
 * is visible in the output and costs seconds.
 *
 * title + h1 + h2 + button-count alone was too coarse for any app that renders
 * its name ABOVE the region it switches — a Gradio app with seven tabs hashed
 * all seven to the home screen, because the h1 is the app title, there are no
 * h2s, and the buttons ARE the tab strip so the count never moves. h3 and the
 * per-kind control counts are what actually differ between such panels: those
 * seven tabs carried 5, 6, 2, 7, 7, 2 and 0 inputs. Counting the kinds
 * separately rather than totalling them keeps three checkboxes from colliding
 * with three radios.
 */
/**
 * Whether the walk has to return to the front door before trying this target.
 *
 * exploreApp collects its targets ONCE, from the home screen, so every selector
 * it holds describes the home DOM. A target tried from somewhere else is being
 * clicked on a page that may not render it at all — and the failure is an 8s
 * actionability timeout reported as "could not open", which reads like the
 * control is broken rather than like the walk is standing in the wrong place.
 *
 * A tab is the exception both ways: it lives ON the screen it switches, the
 * strip is still there after the last one, and going home would undo it.
 *
 * `atHome` is deliberately NOT derived from the URL. The guard here used to be
 * `page.url() !== url`, which is silent on any application that switches
 * screens without navigating — after six tab switches the page was plainly not
 * home and the URL still said it was, so even cards were never sent back.
 */
export function needsHome(target, state = {}) {
  // Re-scanned from the screen the walk is standing on — the selector describes
  // THIS page's DOM, not the front door's.
  if (target?.fromHere) return false;
  if (state.atHome) return false;
  return target?.kind === 'card' || target?.kind === 'forward' || target?.kind === 'option';
}

/**
 * Directed exits first, then rank.
 *
 * After a wizard step, collectNav offers the next corridor button with
 * `fromHere`. Sibling picker cards are still in the queue at a better rank.
 * Sorting by rank alone goes home and clicks another card, which undoes the
 * walk this screen just opened.
 */
export function preferDirected(a, b) {
  const af = a?.t?.fromHere ? 0 : 1;
  const bf = b?.t?.fromHere ? 0 : 1;
  if (af !== bf) return af - bf;
  return (a?.rank ?? 0) - (b?.rank ?? 0);
}

/**
 * One exclusive picker card is enough. Visiting every sibling then
 * `page.goto` home between them is the dead space between chapters; the
 * product is the corridor after the choice, not a catalogue of the grid.
 */
export function skipSiblingPicker(t, screens = []) {
  // Corridor buttons collected from THIS screen (Workspace Prompt after
  // Configure Agents) used to share kind=card with the picker, so this skipped
  // them as "another Orchestrator". fromHere is the walk saying this is the next
  // step, not a sibling in the grid.
  if (t?.fromHere) return false;
  if (t?.kind !== 'card' && t?.kind !== 'option') return false;
  return screens.some((s) => s.kind === 'card' || s.kind === 'option');
}

/**
 * What to call a screen. Its name becomes a CHAPTER in the finished video, and
 * the app picker counts screens by distinct name.
 *
 * An h1 is the best name a screen has, and preferring it unconditionally was
 * right until an application rendered one h1 ABOVE the region it switches. Then
 * every screen offers the same h1, every chapter reads the same, and a tour
 * that genuinely reached eight screens is reported as one. So an h1 is used
 * only while it still distinguishes; after that the control that opened the
 * screen is the more informative name — it is what a person clicked to get here.
 *
 * @param taken  names already used by screens kept so far. Read, never written:
 *               the caller decides whether to keep this screen after naming it.
 */
export function screenName(probe, target, taken = new Set()) {
  const h1 = probe?.copy?.h1?.[0];
  const label = (target?.text || '').trim();
  if (h1 && !taken.has(h1)) return h1;
  if (label && !taken.has(label)) return label;
  // Both are spoken for. Two routes can reach one screen and still probe
  // differently enough to slip past the dedupe, and whatever the walk decides
  // about that, the chapter list must not end up with two entries reading
  // "Eval" — so suffix rather than collide.
  const base = label || h1 || 'Screen';
  if (!taken.has(base)) return base;
  for (let n = 2; n < 100; n += 1) {
    if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
  }
  return base;
}

export function signature(probe) {
  const copy = probe.copy || {};
  // Inside the overlay only, when one owns the page. probePage collects the
  // WHOLE document, so the tallies otherwise count the buttons of whatever the
  // modal was opened over — which is how the first version of this fix read the
  // right overlay key on all four screens and still recorded all four. What a
  // modal covers is not part of the screen the modal IS.
  //
  // Scoped to the overlay case on purpose. `covered` is transient — a control
  // under a tooltip, or below a sticky element at this scroll position — and
  // dropping those from every signature would hash one screen two ways
  // depending on where it was scrolled, for no gain.
  const n = probe.overlay
    ? (kind) => (probe[kind] || []).filter((c) => c?.covered !== true).length
    : (kind) => (probe[kind] || []).length;
  const picked = (probe.selects || []).map((s) => s.value ?? '').join(',');
  // An overlay does not REPLACE the page, it sits on top of it, so the probe
  // underneath still carries the title and headings of wherever it was opened
  // from. Bootstrap's search overlay was opened from four screens and hashed
  // four ways: the tour recorded four screens that are one shot, and each one's
  // following beat then scrolled the sidebar of the page BENEATH the overlay.
  //
  // So when something fixed and viewport-sized owns the page, that thing is the
  // screen and the page under it is not part of its identity — the same
  // judgement `covered()` makes about one control, asked of the whole viewport.
  // The control TALLIES stay: an overlay is a screen, and dedupes on its own
  // contents the way any other screen does. Only the headings go, because they
  // belong to what is behind it.
  const head = probe.overlay
    ? [`overlay:${probe.overlay}`, '', '', '']
    : [copy.title, copy.h1?.[0], copy.h2?.[0], copy.h3?.[0]];
  return [
    ...head,
    n('buttons'), n('inputs'), n('checkboxes'), n('radios'), n('selects'),
    n('ports'), picked,
  ].join('|');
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
  // Labels the person running this has explicitly permitted despite the refusal
  // rules. Never inferred: only the owner of an application knows that pressing
  // "Launch Agent Swarm" is acceptable today.
  const refuse = (opts.refuse || []).map((a) => String(a).trim()).filter(Boolean);
  // Which press policy this walk runs under. Threaded rather than read from a
  // profile here: exploreApp is handed a URL, not a profile, and a walk that
  // silently assumed own-app on someone else's site would press the controls
  // the whole mode exists to leave alone.
  const kind = opts.kind || 'own-app';

  const exe = resolveExecutable();
  const browser = await chromium.launch({ executablePath: exe.path, headless: true });
  const screens = [];
  const skipped = [];
  let tail = [];
  // Prose from the app's own Help page, when --read-help asked for it. Not a
  // screen — evidence the writers reason from. See core/help-page.mjs.
  let help = null;

  try {
    const ctxOpts = { viewport: { width: opts.width || 1600, height: opts.height || 900 } };
    if (opts.storageState) ctxOpts.storageState = opts.storageState;
    const page = await (await browser.newContext(ctxOpts)).newPage();

    let response = null;
    try {
      response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: opts.timeoutMs || 30000 });
    } catch (err) {
      throw new Error(
        `explore: cannot reach ${url} — ${err.message}\n`
        + '  Is the app running? cofisample films a live UI; there is nothing to tour otherwise.');
    }

    // A tour is where third-party mode is actually entered — `capture` runs much
    // later, at build time — so the door has to be checked HERE too, or a
    // blocked site is toured, scaffolded and reported as a success, and the
    // captcha is only discovered by watching the finished video.
    //
    // Consent first, then the door, in that order and for the same reason
    // capture uses it: a consent wall reads like an interstitial, so judging
    // before dismissal would refuse an ordinary GDPR banner as bot detection.
    // probePage dismisses again a moment later and finds nothing — cheap, and
    // far better than making the door check depend on probePage's internals.
    if (kind === 'third-party') {
      await dismissConsent(page, log);
      await assertOpenDoor(page, { response, url });
    }

    const home = await probePage(page, { ...opts, url, log });
    screens.push({
      name: home.copy?.h1?.[0] || home.copy?.title || 'Home',
      kind: 'home', url, selector: null, probe: home, digest: digestEvidence(home),
    });
    const seen = new Set([signature(home)]);

    // Read the app's own Help page first, when asked to.
    //
    // First for two reasons. What that page says is the vocabulary every later
    // line is written in, and this is the one moment the walk is certainly on the
    // front door — readHelp returns here, and nothing has moved yet. Doing it
    // after the route walk would also skip it entirely under --path-only, which
    // returns before discovery starts.
    //
    // Its own collectNav rather than the one below: that call feeds the queue and
    // ranks by which screens have been visited, so moving it up here would change
    // the order the tour walks in as a side effect of reading documentation.
    //
    // The help page never becomes a screen. See core/help-page.mjs.
    if (opts.readHelp) {
      const link = findHelpLink({ nav: await readNav(page) });
      if (link) help = await readHelp(page, link, { url, settleMs, log });
      else log('  · --read-help: this app exposes no Help, Docs or About link');
    }

    // What this walk found out about individual controls, in the shape
    // learned.mjs folds. The browser path already DECIDED all three of these —
    // it reports them in `skipped` — it just threw the judgement away, so a
    // second tour of the same app walked into the same dead control.
    const lessons = [];

    // A named route runs first and unconditionally: it is the one thing the
    // person running this has actually told us about their application.
    if (opts.route?.length) {
      const routed = await walkRoute(page, opts.route, {
        settleMs, refuse, kind, seen, log, taken: new Set(screens.map((s) => s.name)),
      });
      screens.push(...routed.found);
      tail = routed.tail;
      if (opts.routeOnly) return { screens, skipped, tail, lessons, help };
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
        await page.waitForTimeout(settleMs);
      } catch (err) {
        // The route's screens and its closing press are already in hand, and
        // are the part the operator asked for. Keep them — this used to return
        // without `tail`, which dropped the route's "Launch" from the video
        // without a word — and say why discovery never ran.
        const why = String(err?.message || err).split('\n')[0];
        log(`  ⚠ could not return to ${url} after the route (${why}) — no further discovery`);
        skipped.push(`discovery after --path — could not return to ${url} (${why})`);
        return { screens, skipped, tail, lessons, help };
      }
    }

    const targetKeys = new Set();
    const queue = targetQueue();

    // `via` is the route to the screen these were collected on — see needsReplay.
    const offerTargets = (raw, { fromHere = false, via = null } = {}) => {
      const visited = screens.map((s) => s.name);
      const entries = [];
      for (const t of raw) {
        const key = targetKey(t);
        if (targetKeys.has(key)) continue;
        const j = judgeTarget(t, url, { followButtons: opts.followButtons, refuse, kind });
        if (j.unknown) {
          // Not a skip. See pickButtons in core/plan.mjs for why silence has to
          // be a stop rather than a guess on a site we do not own.
          throw new Error(`explore: ${j.reason}`);
        }
        if (!j.ok) {
          skipped.push(`${t.text || '(unlabelled)'} — ${j.reason}  ${describeControl(t)}`);
          continue;
        }
        targetKeys.add(key);
        const boost = flowRankBoost(opts.knowledge, visited, t.text);
        entries.push({
          t: fromHere ? { ...t, fromHere: true, ...(via ? { via } : {}) } : t,
          rank: j.rank - boost,
        });
      }
      queue.offer(entries);
    };

    const navOpts = { allCards: !!opts.exploreAllCards };
    offerTargets(await readNav(page, navOpts));
    offerTargets(optionTargets(home));
    log(`  ${queue.size} place(s) to look, ${skipped.length} skipped`);

    // Tracked by what the walk DID, not by the address bar — see needsHome().
    // collectNav ran on the front door just above, so this is true here.
    let atHome = true;
    // The route the page is known to be on, or null once anything may have
    // moved it. Lets a target found on the screen just reached skip a replay.
    let here = routeKey({ from: url, steps: [] });

    for (let entry = queue.next(); entry; entry = queue.next()) {
      const { t } = entry;
      if (screens.length >= maxScreens) {
        skipped.push(`${t.text} — stopped at --max-screens ${maxScreens}`);
        continue;
      }
      if (skipSiblingPicker(t, screens)) {
        skipped.push(`${t.text} — one picker card is enough; going deeper instead`);
        continue;
      }

      // Back to where this target was found, first and separately: a replay
      // that fails is the walk losing its place, not this control failing, so
      // it is reported as such and records no lesson against the control.
      if (needsReplay(t, here)) {
        try {
          await replayRoute(page, t.via, settleMs);
          here = routeKey(t.via);
          atHome = false;
        } catch (err) {
          here = null;
          skipped.push(`${t.text} — could not get back to where it was found `
            + `(${String(err.message).split('\n')[0]})`);
          continue;
        }
      }

      let beforeSig;
      let beforeProbe;
      let beforeUrl;
      try {
        // Go back BEFORE measuring. Measuring first would compare this target's
        // result against a screen the walk was about to leave anyway, and every
        // card would then look like it had changed something.
        if (needsHome(t, { atHome })) {
          await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
          await page.waitForTimeout(settleMs);
          atHome = true;
          here = routeKey({ from: url, steps: [] });
        }
        // Where the page stood before this target was tried, so a control that
        // did nothing can be reported as such rather than as a duplicate screen.
        beforeProbe = await probePage(page, {
          ...opts, url: page.url(), settleMs: 0, log: () => {},
        });
        beforeSig = signature(beforeProbe);
        beforeUrl = page.url();

        if (t.kind === 'goto') {
          await page.goto(t.href, { waitUntil: 'domcontentloaded', timeout: 20000 });
        } else if (t.kind === 'option') {
          await pickOption(page, t);
        } else {
          await page.locator(t.selector).filter({ hasText: t.text }).first()
            .click({ timeout: 8000 });
        }
        atHome = false;
        here = null;
        await page.waitForTimeout(settleMs);
      } catch (err) {
        here = null;
        // One unreachable screen is not a reason to abandon the tour.
        skipped.push(`${t.text} — could not open (${String(err.message).split('\n')[0]})`);
        lessonsInto(lessons, { label: t.text, selector: t.selector, outcome: 'blocked' });
        continue;
      }

      // Every click needed to GET here, so the video can retrace them. A card
      // is one step; a card on a wizard is two.
      //
      // Recorded for anything reached by CLICKING, not just cards. A `forward`
      // target — the button that moves an app on — used to record nothing, so
      // plan-screen.mjs had no steps to replay and fell through to a `goto`. In
      // a single-page application that reloads the front door, and every beat
      // after it films the wrong screen: on a real React app that was 5 of 19
      // beats, all downstream of three such gotos. `tab` is excluded because
      // plan-screen has a tabTo branch that already returns to one properly.
      const steps = t.via && t.kind !== 'goto' && t.via.from === url
        // Found deeper, on a route from the front door: every click from there,
        // which is what plan-screen.mjs replays — not just this one.
        ? [...t.via.steps, ownStep(t)]
        : t.kind === 'card' || t.kind === 'forward' || t.kind === 'option'
        ? [{
          selector: t.selector,
          text: t.text,
          ...(t.kind === 'option' ? { action: 'selectOption', option: t.option || t.text } : {}),
        }] : [];

      // Select-then-advance: the card changed nothing, so look for the control
      // that moves the wizard on before concluding this is a dead end.
      let advanced = null;
      if (t.kind === 'card' && signature(await probePage(page, {
        ...opts, url: page.url(), settleMs: 0, log: () => {},
      })) === beforeSig && page.url() === beforeUrl) {
        // The policy is not optional here. Without it isAdvance skips its
        // third-party check, and on a site we do not own "Continue" or "Get
        // started" is the front door of a signup funnel — followForward passed
        // it all along; this call did not.
        advanced = await pressAdvance(page, settleMs, refuse, [], { refuse, kind });
        if (advanced) {
          steps.push(advanced);
          log(`  · ${t.text} only selects — advanced with "${advanced.text}"`);
        }
      }

      // How to get back here later — for the targets this screen offers, which
      // are pressed only after the walk has gone elsewhere.
      const route = routeTo(t, { homeUrl: url, arrivedUrl: page.url() });
      if (advanced && route.steps.length) route.steps.push(advanced);

      const probe = await probePage(page, { ...opts, url: page.url(), log: () => {} });
      const sig = signature(probe);
      if (seen.has(sig)) {
        // Worth telling apart. "Nothing happened" means the control is not
        // navigation at all — a selection in a wizard, or a screen the app
        // could not render — and that is a fact about the app the person can
        // act on. "Somewhere already toured" just means two routes, one screen.
        const inert = sig === beforeSig && page.url() === beforeUrl;
        skipped.push(inert
          ? `${t.text} — pressing it changed nothing on the page`
          : `${t.text} — the same screen as one already toured`);
        // Only the first is a fact about the CONTROL. Reaching a screen another
        // route already reached says nothing about this one, and recording it as
        // inert would demote a perfectly good second way in.
        if (inert) lessonsInto(lessons, { label: t.text, selector: t.selector, outcome: 'inert' });
        continue;
      }
      seen.add(sig);

      const arrived = {
        name: screenName(probe, t, new Set(screens.map((s) => s.name))),
        kind: t.kind,
        url: page.url(),
        selector: t.selector,
        text: t.text,
        steps,
        probe,
        digest: digestEvidence(probe),
        // Where it was pressed and what it changed — the comparison this loop
        // always made to classify the target, kept instead of discarded.
        from: screens.find((s) => signature(s.probe) === beforeSig)?.name ?? null,
        effect: diffDigests(digestEvidence(beforeProbe), digestEvidence(probe)),
      };
      screens.push(arrived);
      here = routeKey(route);
      lessonsInto(lessons, { label: t.text, selector: t.selector, outcome: 'ok' });
      log(`  + ${t.kind === 'tab' ? 'tab' : 'screen'}: ${t.text}`);

      const before = queue.size;
      offerTargets(await readNav(page, navOpts), { fromHere: true, via: route });
      offerTargets(optionTargets(probe), { fromHere: true, via: route });
      if (queue.size > before) {
        log(`  · ${queue.size - before} more place(s) from ${arrived.name}`);
      }

      // Then keep going forward from here rather than straight back to the
      // front door. Breadth is what the loop above finds; this is depth.
      // A picker card that advanced is already in a corridor. Waiting for
      // --deep used to stop at Configure Agents and never open Workspace Prompt.
      const keepGoing = opts.deep || t.kind === 'card' || t.kind === 'option'
        || t.kind === 'forward';
      if (keepGoing && screens.length < maxScreens) {
        screens.push(...await followForward(page, arrived, {
          settleMs,
          refuse,
          kind,
          seen,
          log,
          // So a deeper screen under the same h1 is not a second chapter of
          // the same name — "Alpha, Alpha, Alpha".
          taken: new Set(screens.map((s) => s.name)),
          // What a deeper screen offers — a tab strip, a History link — joins
          // the queue with the route to it. Without this, anything visible only
          // from a screen this walk reached was never queued at all.
          offerFrom: async (deepProbe, forwardSteps) => {
            const via = { from: route.from, steps: [...route.steps, ...forwardSteps] };
            const was = queue.size;
            offerTargets(await readNav(page, navOpts), { fromHere: true, via });
            offerTargets(optionTargets(deepProbe), { fromHere: true, via });
            if (queue.size > was) log(`  · ${queue.size - was} more place(s) from deeper in`);
          },
          budget: maxScreens - screens.length,
          useLLM: opts.useLLM,
          llm: opts.llm,
          llmConfig: opts.llmConfig,
          engines: opts.engines,
        }));
        // The forward walk pressed things; the page is no longer `route`.
        here = null;
      }
    }

    // ── And then, if a model is available, whatever the patterns missed ──────
    // Strictly additive: the pattern pass has already produced a usable tour,
    // and this only spends the screen budget it left over.
    if (opts.useLLM && screens.length < maxScreens) {
      const { walkWithLLM } = await import('./explore-llm.mjs');
      const more = await walkWithLLM(page, {
        startUrl: url,
        budget: maxScreens - screens.length,
        // Everything the pattern pass already pressed. Without this the model
        // spends its whole budget re-suggesting controls that have been tried,
        // and every one comes back "led somewhere already toured".
        tried: queue.tried().map(({ t: x }) => x.text).filter(Boolean),
        refuse,
        kind,
        settleMs,
        seen,
        llm: opts.llm,
        config: opts.llmConfig,
        engines: opts.engines,
        knowledge: opts.knowledge,
        // The screens the pattern pass reached, in order — the prefix a learned
        // flow is matched against, exactly as flowRankBoost uses it above.
        visited: screens.map((s) => s.name).filter(Boolean),
        log,
      });
      screens.push(...more.screens);
      skipped.push(...more.skipped);
    }

    return { screens, skipped, tail, lessons, help };
  } finally {
    await browser.close();
  }
}
