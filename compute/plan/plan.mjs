// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Screens → a video with a shape.
 *
 * scaffold.mjs proposes beats for ONE screen and orders them
 * observation-then-mutation, because a probe of a single state is invalidated
 * by anything that changes it. A tour has real screens, so it can have an arc
 * instead: open on the product, visit each place in turn, close.
 *
 * ── Weights are the interesting part ──────────────────────────────────────
 *
 * Every beat carries a `weight`, and compute/plan/fit.mjs drops the lightest first. The
 * weights here descend by screen, so shortening a tour degrades the way a
 * person would shorten it: the 2-minute cut visits everything, the 30-second
 * cut is the home screen and one more, and the 15-second cut is the home screen.
 * Nothing has to re-plan for that to work — the ordering is already in the file.
 *
 * Nothing here invents a selector. Every beat is anchored to something
 * explore.mjs actually saw, and a beat with nothing to hang on is skipped.
 */

import { awaitBeat } from './plan-controls.mjs';
import { screenBeats } from './plan-screen.mjs';
import { orderScreensByFlow } from '../../data/knowledge/flows.mjs';
import { bareLabel, isTeardown } from './refusals.mjs';
import { CODE_HOST } from '../writing/type-sample.mjs';
import { placeOf } from './plan-pick.mjs';
import { pressPlanner } from './plan-press.mjs';

/** Weight of the first screen's beats; each later screen is worth less. */
const SCREEN_WEIGHT = 50;
const SCREEN_STEP = 6;

/**
 * Plan a video.
 *
 * @param {object} opts  `{ screens, name, tail, title, press, refuse, kind }`
 * @returns `{ beats, notes }`
 */
export function planTour(opts = {}) {
  const screens = opts.knowledge
    ? orderScreensByFlow(opts.screens || [], opts.knowledge)
    : (opts.screens || []);
  const name = opts.name || 'this application';
  const notes = [];
  if (screens.length === 0) throw new Error('plan: no screens to build a video from');

  const home = screens[0];
  const ready = home.probe?.ready || 'body';
  // The caller derives this (brand, or the shortest half of a compound title).
  // Falling back to the raw <title> puts "App — Long Marketing Tagline" on the
  // title plate, which is a headline nobody would have written.
  const title = opts.title || home.digest?.brand || name;
  // The plate renders chapter as the headline and caption beneath it, so the
  // caption is the TAGLINE — repeating the product name in both is not a title
  // card, it is the same word twice.
  const d = home.digest || {};
  const tagline = (() => {
    const halves = String(d.title || '').split(/\s+[|·—–-]\s+/).map((x) => x.trim()).filter(Boolean);
    const other = halves.length >= 2 ? halves.find((h) => h !== title) : null;
    const raw = other || d.description || d.lede || '';
    return raw.length > 52 ? `${raw.slice(0, 51).replace(/[,;:.\s]+$/, '')}…` : raw;
  })();

  // Beats are heterogeneous by design — a hold, a click, a scroll and an
  // awaitResult carry different fields — so the array must not take its type
  // from whichever kind is seeded first, which is the opening title plate.
  /** @type {object[]} */
  const beats = [{
    id: '01-open',
    // The title plate renders `chapter` as its headline and `caption` beneath
    // (see compute/pipeline/template.mjs). Both must be the PRODUCT: a slug typed at the
    // command line has no business being the biggest text in the video.
    chapter: title,
    caption: tagline || title,
    action: 'hold',
    selector: ready,
    hold: 3,
    position: 'center',
    weight: 100,
    pinned: true,
  }];

  // `sequential` when the screens form one forward journey rather than spokes
  // off the front door. A single card then a corridor (Configure Agents →
  // Workspace Prompt) is one journey — treating the card as a spoke replayed
  // Fan-Out + Configure Agents before every later screen, which is the dead
  // space between chapters. Several cards are still siblings and each replays.
  const rest = screens.slice(1);
  const spokes = rest.filter((s) => s.kind === 'card' || s.kind === 'option');
  const corridor = rest.some((s) => s.kind === 'deep' || s.kind === 'route');
  const sequential = (spokes.length <= 1 && corridor)
    || rest.every((s) => s.kind === 'route' || s.kind === 'deep');
  const state = {
    homeUrl: home.url, sequential, replayed: 0,
    // Labels already filmed, so a sidebar control is shown once not six times.
    seenLabels: new Set(),
    // Every label the route or the tail already presses.
    filmedLabels: [
      ...screens.flatMap((sc) => (sc.steps || []).map((st) => st.text)),
      ...(opts.tail || []).map((t) => t.text),
    ].filter(Boolean),
    // Labels the user asked to leave alone. Reaches the control planner too,
    // so --refuse covers a checkbox as well as a button.
    refuse: opts.refuse || [],
    kind: opts.kind || 'own-app',
    knowledge: opts.knowledge || null,
    graph: opts.graph || null,
    // The tour's notes, so a control the screen planner refuses is named.
    notes,
    // Whether the video already has its typing beat. ONE flag for both paths
    // that type — screenBeats (a plain screen) and emitType below (after a form
    // opener). It used to live on `state` in one and on the caller's `opts` in
    // the other, so neither saw the other's beat and a tour typed twice.
    typedOn: false,
  };
  // A press must happen while ITS screen is on screen. Emitting every press at
  // the END of the video is what the first version did, and three of four beats
  // then failed on a real application: each was anchored to a different screen's
  // probe, and by the time they ran the browser was wherever the last navigation
  // beat left it. Only a global nav button survived. So the press goes inside the
  // screen's own block, last — observation before mutation, exactly the ordering
  // rule scaffold.mjs follows — and the next screen re-navigates from home.
  const pressLabels = new Set(state.filmedLabels.map((l) => bareLabel(l).toLowerCase()));
  // Seeded with the ROUTE STEPS, exactly as filmedLabels is. The real collision
  // on Calculator was not between two presses: the step that REACHED the second
  // screen pressed the clear key while it read "Clear", and that screen's own
  // press beat then pressed the same key while it read "All Clear".
  const pressedAt = new Set(
    screens.flatMap((sc) => (sc.steps || []).map(placeOf)).filter(Boolean));
  // What this tour observed, lowercased to match bareLabel comparisons. Passed
  // in rather than read from the learned store, so planning stays pure and the
  // freshest evidence — this walk's own — is what it uses.
  const inertLabels = new Set(
    (opts.lessons || [])
      .filter((l) => l.outcome === 'inert')
      .map((l) => String(l.label || '').toLowerCase().trim())
      .filter(Boolean));
  const teardownAt = [...screens.keys()].reverse()
    .find((i) => (screens[i].probe?.buttons || []).some((b) => isTeardown(b.text || '')));

  const planner = pressPlanner({
    opts, state, notes, homeUrl: home.url,
    pressLabels, pressedAt, inertLabels, teardownAt,
  });

  screens.forEach((screen, i) => {
    const weight = SCREEN_WEIGHT - i * SCREEN_STEP;
    const made = screenBeats(screen, i, weight, state);
    const presses = planner.beatsFor(screen, i, made);
    if (made.length === 0 && presses.length === 0) {
      notes.push(`${screen.name}: nothing worth filming on it — skipped`);
      return;
    }
    beats.push(...made, ...presses);
  });

  if (opts.press === false) notes.push('buttons left alone (--no-press)');
  else if (planner.pressed() === 0) notes.push('no button meaningful enough to press on any screen');

  // Trailing route steps that opened no screen — the "Launch" at the end of a
  // flow. Filmed just before the outro, which is where they happen.
  for (const [i, step] of (opts.tail || []).entries()) {
    beats.push({
      id: `95-do-${i + 1}`,
      chapter: 'Run it',
      caption: step.text,
      action: 'click',
      selector: step.selector,
      text: step.text,
      label: step.text,
      hold: 3,
      position: 'bottom',
      weight: 30,
    });
  }

  // Something was triggered at the end of the route — wait for what it produced
  // and film that. Without this the video ends on the button press, which is the
  // least interesting frame of the whole thing.
  if ((opts.tail || []).length > 0) {
    beats.push(awaitBeat({
      id: '96-result',
      chapter: 'The result',
      caption: opts.resultCaption || 'And here is what comes back.',
      selector: opts.resultSelector,
    }));
  }

  beats.push({
    id: '99-outro',
    chapter: title,
    caption: tagline || title,
    action: 'hold',
    selector: ready,
    hold: 3,
    position: 'center',
    weight: 100,
    pinned: true,
  });

  const toured = screens.length;
  notes.push(`${toured} screen(s) toured: ${screens.map((s) => s.name).join(', ')}`);
  return { beats: preserveConnect(beats), notes };
}

/**
 * A connect beat is anchored to ports that exist because of the document on
 * screen. A type beat into a code editor fill('')s that document first. Drop
 * those types when a connect is in the cut — connect is the product, typing
 * over the source is decoration.
 */
function preserveConnect(beats) {
  if (!beats.some((b) => b.action === 'connect')) return beats;
  return beats.filter((b) => !(
    b.action === 'type' && CODE_HOST.test(String(b.selector || ''))
  ));
}
