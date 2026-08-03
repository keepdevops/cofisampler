/**
 * Beats for the controls that are not buttons.
 *
 * Split from plan.mjs, which is at its size budget and is about the SHAPE of a
 * video — open, visit, close. This is about what to do once you are on a screen
 * that has things to operate: boxes to tick, options to choose, a list to pick
 * from, ports to wire together, and a result to wait for.
 *
 * One rule runs through all of it: film the smallest number of interactions
 * that show the control works. A walkthrough that ticks every checkbox on a
 * settings page is a stress test, not a demonstration — so each kind gets one
 * beat, chosen for the one most likely to mean something.
 */

import { pickConnection } from './probe-controls.mjs';

/** Chrome that means nothing to a viewer. Mirrors the other refusal lists. */
const NOISE = /(theme|dark mode|light mode|cookie|analytics|newsletter|terms|privacy|remember me)/i;

/** Anything whose label reads destructive is never ticked or chosen. */
const FORBIDDEN = /(delete|remove|destroy|revoke|reset|deactivate|disable account|unsubscribe)/i;

const usable = (c) => c && !c.disabled && c.selector && !FORBIDDEN.test(c.text || '');

/**
 * Is this control already filmed elsewhere in the video?
 *
 * A --path route that clicks "Orchestrator" makes a `choose Orchestrator` beat
 * redundant — the same control, pressed twice, with two captions describing one
 * action. The route wins because it carries the flow.
 */
const alreadyFilmed = (c, labels) => labels.some((l) =>
  l && c.text && l.toLowerCase().trim() === c.text.toLowerCase().trim());

/**
 * The checkbox worth filming: one that is currently OFF, so the video shows it
 * being turned on. Ticking something already ticked is a beat where nothing
 * visibly happens.
 */
function pickCheckbox(list = []) {
  const candidates = list.filter((c) => usable(c) && !NOISE.test(c.text || ''));
  return candidates.find((c) => !c.checked) || candidates[0] || null;
}

/**
 * One radio per GROUP, and never the one already selected.
 *
 * Filming every radio in a group is filming the same control repeatedly undoing
 * itself — the last one wins and the earlier beats are wasted. Picking an
 * unselected one guarantees the picture changes.
 */
function pickRadios(list = []) {
  const byGroup = new Map();
  for (const r of list) {
    if (!usable(r) || NOISE.test(r.text || '')) continue;
    const key = r.group || '(ungrouped)';
    if (!byGroup.has(key)) byGroup.set(key, []);
    byGroup.get(key).push(r);
  }
  const out = [];
  for (const [, members] of byGroup) {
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
const PLACEHOLDER = /^(\s*[-—–]\s*$|none\b|no\s|select\b|choose\b|pick\b|please\s|\(.*\)$|—)/i;

/**
 * An option, as a caption.
 *
 * Dropdowns in real applications hold absolute paths and vendor model ids.
 * Agent Smith's model picker offers
 * "/Users/Shared/llama/models/medium/qwen2.5-coder-7b-instruct-q4_k_m.gguf" —
 * the last segment says what was chosen and the sixty characters of directory
 * in front of it do not.
 */
export function shortOption(option) {
  const raw = String(option || '').trim();
  const tail = raw.includes('/') ? raw.split('/').filter(Boolean).pop() : raw;
  return tail.length > 52 ? `${tail.slice(0, 51).replace(/[\s._-]+$/, '')}…` : tail;
}

/** A select is only worth a beat if it has a REAL option other than the current one. */
function pickSelect(list = []) {
  for (const s of list) {
    if (!usable(s) || NOISE.test(s.text || '')) continue;
    const other = (s.options || [])
      .find((o) => o && o !== s.value && !PLACEHOLDER.test(o.trim()));
    if (other) return { control: s, option: other };
  }
  return null;
}

/**
 * Beats for whatever this screen can be operated with.
 *
 * @param probe   a probed screen
 * @param opts { id, chapter, weight, done } — `done` is a Set of kinds already
 *        filmed elsewhere in the video, so a checkbox is demonstrated once
 *        rather than on every screen that happens to have one
 * @returns beats, possibly empty
 */
export function controlBeats(probe = {}, opts = {}) {
  const out = [];
  const done = opts.done || new Set();
  const filmed = opts.filmed || [];
  const fresh = (list = []) => list.filter((c) => !alreadyFilmed(c, filmed));
  const chapter = opts.chapter || 'Settings';
  const weight = Number(opts.weight ?? 40);
  const n = opts.id || '50';

  if (!done.has('check')) {
    const box = pickCheckbox(fresh(probe.checkboxes));
    if (box) {
      done.add('check');
      out.push({
        id: `${n}-check`,
        chapter,
        caption: box.text ? `${box.text}` : 'One switch.',
        action: 'check',
        selector: box.selector,
        // The desired END STATE, not a toggle: re-running a capture must not
        // produce the opposite of the last one. See actions/interact.mjs.
        checked: !box.checked,
        label: box.text || box.selector,
        hold: 2.5,
        position: 'bottom',
        weight,
      });
    }
  }

  if (!done.has('choose')) {
    const radios = pickRadios(fresh(probe.radios));
    if (radios.length > 0) {
      done.add('choose');
      const r = radios[0];
      out.push({
        id: `${n}-choose`,
        chapter,
        caption: r.text ? `${r.text}` : 'Pick one.',
        action: 'choose',
        selector: r.selector,
        ...(r.text ? { text: r.text } : {}),
        label: r.text || r.selector,
        hold: 2.5,
        position: 'bottom',
        weight,
      });
    }
  }

  if (!done.has('selectOption')) {
    const picked = pickSelect(fresh(probe.selects));
    if (picked) {
      done.add('selectOption');
      out.push({
        id: `${n}-select`,
        chapter,
        caption: shortOption(picked.option),
        action: 'selectOption',
        selector: picked.control.selector,
        option: picked.option,
        label: picked.control.text || picked.control.selector,
        hold: 2.5,
        position: 'bottom',
        weight,
      });
    }
  }

  // A graph connection is the single most demonstrative thing a node editor can
  // show, so it outranks the others and is filmed even if a checkbox already was.
  if (!done.has('connect')) {
    const pair = pickConnection(probe.ports);
    if (pair) {
      done.add('connect');
      out.push({
        id: `${n}-connect`,
        chapter,
        caption: pair.from.node && pair.to.node
          ? `${pair.from.node} → ${pair.to.node}`
          : 'Wire it up.',
        action: 'connect',
        from: pair.from.selector,
        to: pair.to.selector,
        fromLabel: pair.from.node || pair.from.text || pair.from.selector,
        toLabel: pair.to.node || pair.to.text || pair.to.selector,
        hold: 3,
        position: 'bottom',
        weight: weight + 5,
      });
    }
  }

  return out;
}

/**
 * The beat that waits for what an action produced.
 *
 * Emitted after anything that starts work — a Launch, a submit, a run. Without
 * it the next beat films a spinner: the application is still thinking, and the
 * hold expired regardless. This is what makes a walkthrough show the RESULT.
 *
 * No selector by default, deliberately. herocap does not know what "finished"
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
    timeout: opts.timeout ?? 30,
    quiet: opts.quiet ?? 1.5,
    hold: opts.hold ?? 4,
    position: 'bottom',
    // Heavy: the point of filming the trigger was to film what it produced, so
    // a shorter cut should drop something else first.
    weight: opts.weight ?? 60,
  };
}
