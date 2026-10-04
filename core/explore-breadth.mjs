// @ts-check
/**
 * The breadth pass: every place the app's navigation points at, tried one at a
 * time, each followed forward as deep as it goes.
 *
 * Split out of explore.mjs, where this was the middle of exploreApp. The
 * caller has already loaded the front door, probed it and walked any --path;
 * this queues what the front door offers and works through the queue.
 */

import { probePage } from './probe.mjs';
import { digestEvidence } from './evidence.mjs';
import { diffDigests } from './effect.mjs';
import { collectNav, judgeTarget } from './explore-nav.mjs';
import { collectorArgs, assertComplete, describeControl } from './descriptor.mjs';
import { optionTargets, pickOption } from './explore-options.mjs';
import { flowRankBoost } from './knowledge/flows.mjs';
import { lessonsInto } from './learned-cycle.mjs';
import { followForward } from './explore-walk.mjs';
import { pressAdvance } from './explore-press.mjs';
import { signature, screenName } from './explore-screen.mjs';
import { targetKey, targetQueue, ownStep, routeTo, routeKey, needsReplay, replayRoute,
  needsHome, skipSiblingPicker } from './explore-route.mjs';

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
export async function readNav(page, navOpts = {}) {
  return assertComplete(
    await page.evaluate(collectNav, { ...collectorArgs(), ...navOpts }),
    'explore-nav.mjs collectNav()',
  );
}

/**
 * Work through every target the front door offers, and every target the
 * screens it reaches offer in turn.
 *
 * @param page  a live page, standing on the front door
 * @param {object} w  the walk so far — written to as it goes:
 *   `screens`, `skipped`, `lessons` and `seen` are appended to
 * @param {string} w.url        the front door
 * @param {any} w.opts          exploreApp's options
 * @param {any[]} w.screens
 * @param {string[]} w.skipped
 * @param {any[]} w.lessons
 * @param {Set<string>} w.seen  screen signatures already toured
 * @param {any} w.home          the front door's probe
 * @param {number} w.settleMs
 * @param {string[]} w.refuse
 * @param {string} w.kind       the press policy
 * @param {number} w.maxScreens
 * @param {(m: string) => void} w.log
 * @returns the queue, so the caller can tell a later pass what was already tried
 */
export async function walkBreadth(page, w) {
  const { url, opts, screens, skipped, lessons, seen, home, settleMs, refuse, kind, maxScreens, log } = w;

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
    const steps = t.via && t.kind !== 'goto'
      // Found deeper: every click from where its route starts, which is what
      // plan-screen.mjs replays — not just this one. When that start is not
      // the front door, `stepsFrom` below says where it is.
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
      ...(t.via && t.kind !== 'goto' && t.via.from !== url ? { stepsFrom: t.via.from } : {}),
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
        // The route to `arrived`, so a deeper screen's clicks are recorded
        // from where they really start — a link-reached page, or the front
        // door through a tab — not from `arrived.steps` alone.
        baseRoute: route,
        homeUrl: url,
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

  return queue;
}
