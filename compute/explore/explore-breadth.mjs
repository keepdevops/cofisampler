// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The breadth pass: every place the app's navigation points at, tried one at a
 * time, each followed forward as deep as it goes.
 *
 * Split out of explore.mjs, where this was the middle of exploreApp. The
 * caller has already loaded the front door, probed it and walked any --path;
 * this queues what the front door offers and works through the queue.
 */

import { collectNav, judgeTarget } from './explore-nav.mjs';
import { collectorArgs, assertComplete, describeControl } from './descriptor.mjs';
import { optionTargets } from './explore-options.mjs';
import { flowRankBoost } from '../../data/knowledge/flows.mjs';
import { followForward } from './explore-walk.mjs';
import { targetKey, targetQueue, routeKey, needsReplay, replayRoute, skipSiblingPicker } from './explore-route.mjs';
import { tryTarget } from './explore-target.mjs';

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
        // Not a skip. See pickButtons in compute/plan/plan.mjs for why silence has to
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

  // Where the page is, shared with tryTarget, which moves it:
  //   atHome — tracked by what the walk DID, not by the address bar; see
  //            needsHome(). collectNav ran on the front door just above, so
  //            this starts true.
  //   here   — the route the page is known to be on, or null once anything may
  //            have moved it. Lets a target found on the screen just reached
  //            skip a replay.
  const pos = { atHome: true, here: routeKey({ from: url, steps: [] }) };

  for (let entry = queue.next(); entry; entry = queue.next()) {
    const { t } = entry;
    if (screens.length >= maxScreens) {
      skipped.push(`${t.text} — stopped at --max-screens ${maxScreens}`);
      continue;
    }
    // One card per picker grid makes a tight hero video; a walk that feeds
    // several films asks for every card (spotlight and howto may aim at any).
    if (!opts.allSiblings && skipSiblingPicker(t, screens)) {
      skipped.push(`${t.text} — one picker card is enough; going deeper instead`);
      continue;
    }

    // Back to where this target was found, first and separately: a replay
    // that fails is the walk losing its place, not this control failing, so
    // it is reported as such and records no lesson against the control.
    if (needsReplay(t, pos.here)) {
      try {
        await replayRoute(page, t.via, settleMs);
        pos.here = routeKey(t.via);
        pos.atHome = false;
      } catch (err) {
        pos.here = null;
        skipped.push(`${t.text} — could not get back to where it was found `
          + `(${String(err.message).split('\n')[0]})`);
        continue;
      }
    }

    const tried = await tryTarget(page, t, w, pos);
    if (!tried) continue;
    const { arrived, route } = tried;

    const before = queue.size;
    offerTargets(await readNav(page, navOpts), { fromHere: true, via: route });
    offerTargets(optionTargets(arrived.probe), { fromHere: true, via: route });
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
      pos.here = null;
    }
  }

  return queue;
}
