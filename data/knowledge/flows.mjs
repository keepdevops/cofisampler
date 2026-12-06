// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Learned screen sequences, as ranking hints.
 *
 * Flows are DATA in the store; this is how explore and plan ask "have we walked
 * this way before?" without either module knowing about learned-store.mjs.
 */

import { query as queryKnowledge } from './retrieve.mjs';

/**
 * What a declared route is worth, in units of "times walked".
 *
 * Deliberately larger than any `seen` a real application accumulates in the
 * handful of tours between one demo and the next. A person typing
 * `--path "Orchestrator,Configure Agents,Launch"` has told cofisample the route
 * their product demo takes; discovery walking some other order twice is not
 * better evidence than that, and the first tour after the operator's is exactly
 * when the two would otherwise tie.
 */
const DECLARED_WORTH = 5;

/**
 * What one lap that reached the payoff is worth, in units of "times walked".
 *
 * Between a route walked four times that never demonstrated anything and one
 * walked twice that both times ended with "Launch" visibly working, the second
 * is the tour worth repeating. Smaller than a declared route: an operator naming
 * the path is a statement of intent about the whole demo, while a payoff is
 * evidence about one lap — strong, but the kind that should accumulate rather
 * than settle it outright.
 */
const PAYOFF_WORTH = 3;

/**
 * How much this flow is worth trusting.
 *
 * Three kinds of evidence, added rather than substituted: how often the route was
 * walked, whether a person named it, and how often walking it actually paid off.
 * Adding means a declared route that stops working is eventually overtaken by an
 * order that holds, and a route nobody named can still win by earning it.
 */
export const confidence = (flow) => (flow?.seen || 1)
  + (flow?.declared ? DECLARED_WORTH : 0)
  + (flow?.payoffs || 0) * PAYOFF_WORTH;

/** Does a learned flow continue through this navigation label from here? */
function matchesNext(flow, visited, label) {
  const seq = flow?.screens || [];
  if (seq.length <= visited.length) return false;
  if (!visited.every((name, i) => seq[i] === name)) return false;
  const next = String(seq[visited.length] ?? '').trim();
  const want = String(label ?? '').trim();
  if (!next || !want) return false;
  return next.toLowerCase() === want.toLowerCase();
}

/**
 * Lower rank is better. Returns a boost subtracted from judgeTarget's rank.
 *
 * @param knowledge indexed records from recordsFrom()
 * @param visitedNames screen names toured so far, home included
 * @param targetText the navigation control label being considered
 */
export function flowRankBoost(knowledge, visitedNames = [], targetText = '') {
  if (!knowledge?.docs || visitedNames.length === 0) return 0;
  const hits = queryKnowledge(knowledge, visitedNames.join(' '), { kind: 'flow', k: 5 });
  let boost = 0;
  for (const hit of hits) {
    if (!matchesNext(hit, visitedNames, targetText)) continue;
    boost = Math.max(boost, confidence(hit));
  }
  return boost;
}

/**
 * Reorder toured screens to follow the best-known flow, home fixed first.
 *
 * Only permutes screens already found — it never invents a visit. When no flow
 * matches, the explore order is kept.
 */
export function orderScreensByFlow(screens = [], knowledge) {
  if (!knowledge?.docs || screens.length < 3) return screens;
  const home = screens[0];
  const rest = screens.slice(1);
  const hits = queryKnowledge(knowledge, rest.map((s) => s.name).join(' '), { kind: 'flow', k: 3 });
  let best = null;
  for (const hit of hits) {
    const seq = hit?.screens || [];
    if (seq[0] !== home.name) continue;
    const tail = seq.slice(1);
    if (tail.length === 0) continue;
    const score = confidence(hit) * tail.length;
    if (!best || score > best.score) best = { tail, score };
  }
  if (!best) return screens;

  const byName = new Map(rest.map((s) => [s.name, s]));
  const ordered = [];
  const used = new Set();
  for (const name of best.tail) {
    const sc = byName.get(name);
    if (!sc || used.has(name)) continue;
    ordered.push(sc);
    used.add(name);
  }
  for (const sc of rest) {
    if (!used.has(sc.name)) ordered.push(sc);
  }
  if (ordered.length !== rest.length) return screens;
  return [home, ...ordered];
}
