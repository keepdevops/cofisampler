// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Beats for the controls that are not buttons.
 *
 * Split from plan.mjs, which is at its size budget and is about the SHAPE of a
 * video — open, visit, close. This is about what to do once you are on a screen
 * that has things to operate: boxes to tick, options to choose, a list to pick
 * from, ports to wire together, and a result to wait for.
 *
 * One rule runs through all of it: film everything the product can be operated
 * with, and let `compute/plan/fit.mjs` decide what survives to the target length. The
 * opposite rule lived here first — one beat per KIND of control for the whole
 * video — and it meant an application with twelve meaningful toggles showed
 * exactly one, which demonstrates a checkbox rather than a product.
 */

import { openerFor } from './plan-disclosure.mjs';
import { pickConnection } from '../explore/probe-controls.mjs';

import { mayOperate, NOISE, bareLabel } from './refusals.mjs';
import { operable } from '../explore/descriptor.mjs';
import { spokenLabel } from '../writing/spoken-label.mjs';

/** Three+ radios in one group is a picker grid, not a pair of tabs. */
const PICKER_GROUP = 3;

/**
 * Labels of exclusive picker cards. Those get one choose from the route;
 * pressing siblings is the same exclusive control twice.
 */
export function pickerCardLabels(probe) {
  const labels = new Set();
  const byGroup = new Map();
  for (const r of probe?.radios || []) {
    const key = r.group || '(ungrouped)';
    if (!byGroup.has(key)) byGroup.set(key, []);
    byGroup.get(key).push(r);
  }
  for (const members of byGroup.values()) {
    if (members.length < PICKER_GROUP) continue;
    for (const m of members) {
      const t = bareLabel(m.text || '').toLowerCase();
      if (t) labels.add(t);
    }
  }
  return labels;
}

/**
 * Never ticked, chosen or selected — a short list, shared with every other path
 * in `compute/plan/refusals.mjs`. Deploying, running and generating are the point of the
 * video; only what ends the session, destroys the subject, or spends money is
 * held back.
 */
// The control object goes to mayOperate, never just its text: a checkbox inside
// a form that collects an email is refused on a site we do not own, and that is
// invisible from the label alone.
const usable = (c, /** @type {import('./refusals.mjs').Policy} */ policy = []) => Boolean(
  c && operable(c) && c.selector && mayOperate(c, policy).ok,
);

/**
 * Is this control already filmed elsewhere in the video?
 *
 * A --path route that clicks "Orchestrator" makes a `choose Orchestrator` beat
 * redundant — the same control, pressed twice, with two captions describing one
 * action. The route wins because it carries the flow.
 */
const alreadyFilmed = (c, labels) => labels.some((l) =>
  l && c.text && bareLabel(l).toLowerCase() === bareLabel(c.text).toLowerCase());

/**
 * Every checkbox worth filming, the ones currently OFF first.
 *
 * All of them, not one: a product with twelve toggles has twelve things to say,
 * and picking one shows the viewer a checkbox rather than the feature. Ticking
 * something already ticked is a beat where nothing visibly happens, so those
 * sort last and are the first thing `fit` drops.
 */
function pickCheckboxes(list = [], /** @type {import('./refusals.mjs').Policy} */ policy = []) {
  const candidates = list.filter((c) => usable(c, policy) && !NOISE.test(c.text || ''));
  return [...candidates.filter((c) => !c.checked), ...candidates.filter((c) => c.checked)];
}

/**
 * One radio per GROUP, and never the one already selected.
 *
 * Filming every radio in a group is filming the same control repeatedly undoing
 * itself — the last one wins and the earlier beats are wasted. Picking an
 * unselected one guarantees the picture changes.
 */
function pickRadios(list = [], /** @type {import('./refusals.mjs').Policy} */ policy = [], filmed = []) {
  const byGroup = new Map();
  for (const r of list) {
    if (!usable(r, policy) || NOISE.test(r.text || '')) continue;
    const key = r.group || '(ungrouped)';
    if (!byGroup.has(key)) byGroup.set(key, []);
    byGroup.get(key).push(r);
  }
  const out = [];
  for (const [, members] of byGroup) {
    // A route step that already pressed one member of this group is the pick.
    // Choosing a sibling afterwards (Fan-Out after Orchestrator) is the same
    // exclusive control twice — the second beat can only fail on camera.
    if (members.some((m) => alreadyFilmed(m, filmed))) continue;
    out.push(members.find((m) => !m.checked) || members[0]);
  }
  return out;
}

/**
 * An option that is not a real choice.
 *
 * A dropdown's first entry is regularly a prompt ("Select a graph…") or an
 * empty state ("No saved graphs"). Choosing one of those films a beat whose
 * caption reads "No saved graphs" — technically an option, obviously not a
 * demonstration.
 */
export const PLACEHOLDER = /^(\s*[-—–]\s*$|none\b|no\s|select\b|choose\b|pick\b|please\s|\(.*\)$|—)/i;

/**
 * An option, as a caption.
 *
 * Dropdowns in real applications hold absolute paths and vendor model ids.
 * A local-model picker offers
 * "/opt/models/library/medium/example-coder-7b-instruct-q4_k_m.gguf" —
 * the last segment says what was chosen and the sixty characters of directory
 * in front of it do not.
 */
export function shortOption(option) {
  const raw = String(option || '').trim();
  const tail = raw.includes('/') ? raw.split('/').filter(Boolean).pop() : raw;
  return tail.length > 52 ? `${tail.slice(0, 51).replace(/[\s._-]+$/, '')}…` : tail;
}

/**
 * An option whose label carries the time it was made. "Hello from cofisample ·
 * 1 run · 5:26:09 PM" is a different string on the next run, so a beat that
 * names it can only ever fail: capture opened the Past sessions list and found
 * no such option. Seconds or AM/PM, or "… ago" — a bare "1:30" is a duration
 * and "16:9" a ratio, and both are real choices.
 */
const VOLATILE = /\b\d{1,2}:\d{2}:\d{2}\b|\b\d{1,2}:\d{2}\s?[AP]M\b|\bago\b|\bjust now\b/i;

export function otherOptions(s) {
  return (s.options || [])
    .filter((o) => o && o !== s.value && !PLACEHOLDER.test(String(o).trim())
      && !VOLATILE.test(String(o)));
}

/** How many other options a single dropdown is worth filming. */
const OPTIONS_PER_SELECT = 3;

/**
 * Real options other than the one already showing, up to OPTIONS_PER_SELECT.
 *
 * One option per select is enough to prove the control exists and not enough
 * to show what it is for: an Example dropdown with Sequence, Class and Pie
 * behind it filmed as a single "Sequence" beat, which is a click, not a tour
 * of the product. Length is fit.mjs's problem; this produces the pool.
 */
function pickSelects(list = [], /** @type {import('./refusals.mjs').Policy} */ policy = []) {
  const out = [];
  for (const s of list) {
    if (!usable(s, policy) || NOISE.test(s.text || '')) continue;
    const others = otherOptions(s);
    for (const option of others.slice(0, OPTIONS_PER_SELECT)) {
      out.push({ control: s, option });
    }
  }
  return out;
}

function pickSelectsFor(list = [], policy, graph) {
  if (graph && !graph.models?.length) return [];
  if (graph?.models?.length) {
    const out = [];
    for (const m of graph.models) {
      const s = list.find((c) => usable(c, policy) && (c.text === m.field || c.label === m.field));
      if (!s) continue;
      const opts = (s.options || []).map((o) => (typeof o === 'string' ? o : o?.text));
      if (!opts.includes(m.value)) continue;
      out.push({ control: s, option: m.value });
    }
    return out;
  }
  return pickSelects(list, policy);
}

function portName(p) {
  return p.node || p.text || p.selector;
}

function pairForWire(ports, wire) {
  const u = (ports || []).filter((p) => p.selector && !p.disabled && !p.covered);
  const from = u.find((p) => portName(p) === wire.from);
  const to = u.find((p) => p !== from && portName(p) === wire.to);
  return from && to ? { from, to } : null;
}

function connectPairs(ports, graph) {
  // An explicit empty pick (the agent's ∅) must not invent a wire — that
  // scored a connection against a lap that claimed to film nothing.
  if (graph && !graph.wires?.length) return [];
  if (graph?.wires?.length) {
    return graph.wires.map((w) => pairForWire(ports, w)).filter(Boolean);
  }
  const one = pickConnection(ports);
  return one ? [one] : [];
}

/**
 * Beats for everything this screen can be operated with.
 *
 * **Every usable control gets a beat, not one per kind.** cofisample is showing
 * what a product can do; a video that ticks one box out of twelve has shown the
 * viewer a checkbox, not the feature.
 *
 * Length is deliberately not this function's problem. `compute/plan/fit.mjs` drops
 * beats by weight to reach `--target`, and `compute/plan/duration.mjs` predicts the
 * result without recording — so producing a rich pool and cutting it is
 * strictly better than producing a thin one and having nothing to cut. Weights
 * descend within a screen, so when fit does cut it takes the twelfth checkbox
 * before the first.
 *
 * @param {{checkboxes?: import('../explore/descriptor.mjs').Descriptor[],
 *          radios?: import('../explore/descriptor.mjs').Descriptor[],
 *          selects?: import('../explore/descriptor.mjs').Descriptor[],
 *          ports?: import('../explore/descriptor.mjs').Descriptor[],
 *          buttons?: import('../explore/descriptor.mjs').Descriptor[]}} probe
 *        a probed screen — whole descriptors, because the tick paths ask
 *        mayOperate the same question the press path does
 * @param {object} opts  `{ id, chapter, weight, seen, filmed, refuse, kind, notes }` — `seen` is a Set of
 *        labels already filmed anywhere in the video, so a control sitting in a
 *        sidebar on every screen is demonstrated once rather than six times
 * @returns beats, possibly empty
 */
export function controlBeats(probe = {}, opts = {}) {
  const out = [];
  const seen = opts.seen || new Set();
  const filmed = opts.filmed || [];
  const policy = { refuse: opts.refuse || [], kind: opts.kind || 'own-app' };
  const chapter = opts.chapter || 'Settings';
  const base = Number(opts.weight ?? 40);
  const n = opts.id || '50';

  // "A beat is never dropped alone." A control on a screen you had to navigate
  // to only works because the navigation ran, so fit must take these with it —
  // it drops dependants transitively. Absent on the home screen, where the
  // capture already is: a `needs` pointing at no beat drops this one every time.
  const needsArrival = opts.needs ? { needs: opts.needs } : {};

  const key = (c) => (c?.text ? bareLabel(c.text) : String(c?.selector || '')).toLowerCase().trim();
  // `seen` is consulted per ITEM, not once per list. Two cells in a role-matrix
  // row share their row's label, so filtering the list up front let both through
  // and the video ticked "Read documents" twice with the same caption. Adding to
  // `seen` here rather than at the push site keeps the two in step.
  const fresh = (list = []) => (list || []).filter((c) => {
    const k = key(c);
    if (!k || seen.has(k) || alreadyFilmed(c, filmed)) return false;
    seen.add(k);
    return true;
  });

  // Descending within the screen: fit.mjs cuts the least interesting first.
  let step = 0;
  const weightNow = () => base - step++;

  for (const box of pickCheckboxes(fresh(probe.checkboxes), policy)) {
    out.push({
      id: `${n}-check-${step}`,
      chapter,
      caption: box.text ? `${box.text}` : 'One switch.',
      action: 'check',
      selector: box.selector,
      // The desired END STATE, not a toggle: re-running a capture must not
      // produce the opposite of the last one. See compute/actions/interact.mjs.
      checked: !box.checked,
      label: box.text || box.selector,
      hold: 2.5,
      position: 'bottom',
      weight: weightNow(),
      ...needsArrival,
    });
  }

  for (const r of pickRadios(probe.radios, policy, filmed)) {
    const k = key(r);
    if (k && seen.has(k)) continue;
    if (k) seen.add(k);
    out.push({
      id: `${n}-choose-${step}`,
      chapter,
      caption: r.text ? `${r.text}` : 'Pick one.',
      action: 'choose',
      selector: r.selector,
      ...(r.text ? { text: r.text } : {}),
      label: r.text || r.selector,
      hold: 2.5,
      position: 'bottom',
      weight: weightNow(),
      ...needsArrival,
    });
  }

  for (const picked of pickSelectsFor(fresh(probe.selects), policy, opts.graph)) {
    // A listbox inside a menu the explorer left open (compute/plan/plan-disclosure.mjs):
    // capture finds the menu closed. Open it before EVERY pick — choosing an
    // option closes it — or, with nothing to open it, say so and plan nothing.
    const gate = openerFor(picked.control, probe.buttons || [], policy);
    if (gate.refused) {
      opts.notes?.push(gate.refused);
      continue;
    }
    let from = needsArrival;
    if (gate.opener) {
      const id = `${n}-open-${step}`;
      out.push({
        id,
        chapter,
        caption: gate.opener.text || 'Open the menu.',
        action: 'click',
        selector: gate.opener.selector,
        ...(gate.opener.text ? { text: gate.opener.text } : {}),
        label: gate.opener.text || gate.opener.selector,
        ensureExpanded: true,
        hold: 1,
        position: 'bottom',
        narration: false,
        weight: weightNow(),
        ...needsArrival,
      });
      from = { needs: id };
    }
    out.push({
      id: `${n}-select-${step}`,
      chapter,
      caption: shortOption(picked.option),
      action: 'selectOption',
      selector: picked.control.selector,
      option: picked.option,
      label: picked.control.text || picked.control.selector,
      hold: 2.5,
      position: 'bottom',
      weight: weightNow(),
      ...from,
    });
  }

  // A graph connection is the single most demonstrative thing a node editor can
  // show, so it is weighted ABOVE the screen's other controls and survives a cut
  // that drops them.
  //
  // Deduped against `seen` like every other control kind here — this was the one
  // that was not, and the node editor is where the repeat is invisible. A second
  // screen re-picked loader-out → transform-in, so the video dragged the same
  // wire twice under the identical caption "Loader → Transform" and the fixture
  // drew two <line>s on the same coordinates. Its own state line read
  // `"wires":2` over a picture with one wire in it: the frame that exists to
  // prove what was driven was disagreeing with itself, which is worse than not
  // having it.
  //
  // Keyed on the PAIR, not on "a connection was filmed": a different pair on a
  // later screen is a different thing to show and should still be planned. The
  // two ends are sorted so the same wire cannot come back the other way round.
  const pairs = connectPairs(probe.ports, opts.graph);
  let connectN = 0;
  for (const pair of pairs) {
    const wireKey = `connect:${[pair.from.selector, pair.to.selector].sort().join('|')}`;
    if (seen.has(wireKey)) continue;
    seen.add(wireKey);
    const suffix = connectN === 0 ? '' : `-${connectN}`;
    connectN += 1;
    // An icon-only node is named by its position for identity; on screen that
    // reads "node@312,140 → Model", so an unnamed end falls back to the verb.
    const fromName = spokenLabel(pair.from.node, pair.from.selector);
    const toName = spokenLabel(pair.to.node, pair.to.selector);
    out.push({
      id: `${n}-connect${suffix}`,
      chapter,
      caption: fromName && toName ? `${fromName} → ${toName}` : 'Wire it up.',
      action: 'connect',
      from: pair.from.selector,
      to: pair.to.selector,
      fromLabel: pair.from.node || pair.from.text || pair.from.selector,
      toLabel: pair.to.node || pair.to.text || pair.to.selector,
      hold: 3,
      position: 'bottom',
      weight: base + 5,
      ...needsArrival,
    });
  }

  return out;
}

/**
 * How long to wait when the thing pressed was agent work.
 *
 * The 30s default is sized for a page: a form posts, a panel renders. Launching
 * a swarm, running a pipeline or generating something is a different order of
 * wait — it routinely takes a minute or more, and giving up at 30s films the
 * spinner and calls it the result, which is the exact failure awaitResult
 * exists to prevent. Seconds, like every other timeout (data/beats-schema.mjs),
 * and well under MAX_SECONDS so it can never be mistaken for milliseconds.
 *
 * It costs nothing when the app is quick: awaitResult returns as soon as the
 * page goes quiet, so this is a ceiling, not a hold. compute/plan/duration.mjs predicts
 * from `quiet` and `hold` for that reason, and raising this changes no forecast.
 */
export const AGENT_RESULT_TIMEOUT = 120;

/**
 * The beat that waits for what an action produced.
 *
 * Emitted after anything that starts work — a Launch, a submit, a run. Without
 * it the next beat films a spinner: the application is still thinking, and the
 * hold expired regardless. This is what makes a walkthrough show the RESULT.
 *
 * No selector by default, deliberately. cofisample does not know what "finished"
 * looks like in an application it has never seen, but it does know what it
 * looks like in general — the page stops changing. `selector` or `text` narrow
 * it when you do know.
 */
export function awaitBeat(opts = {}) {
  return {
    id: opts.id || '96-result',
    chapter: opts.chapter || 'The result',
    caption: opts.caption || 'And here is the result.',
    action: 'awaitResult',
    ...(opts.selector ? { selector: opts.selector } : {}),
    ...(opts.text ? { text: opts.text } : {}),
    ...(opts.needs ? { needs: opts.needs } : {}),
    timeout: opts.timeout ?? 30,
    quiet: opts.quiet ?? 1.5,
    hold: opts.hold ?? 4,
    position: 'bottom',
    // Heavy: the point of filming the trigger was to film what it produced, so
    // a shorter cut should drop something else first.
    weight: opts.weight ?? 60,
  };
}
