// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * "What should we do next?" — asked of a model instead of a regex.
 *
 * explore.mjs finds navigation by pattern: nav links, tab roles, grids of
 * sibling buttons, and a vocabulary of advancing verbs (continue, next,
 * configure…). That works, and it is what runs when no model is configured. But
 * it only knows the shapes someone thought to write down, and applications keep
 * inventing new ones — a wizard whose advance control says "Let's go", a picker
 * that is a list of rows, a screen whose next step is typing something first.
 *
 * This asks a model to look at what is on the screen and choose.
 *
 * ── The model proposes; this module disposes ──────────────────────────────
 *
 * The reply is never executed as given. It is matched back against the controls
 * actually observed on the page, and re-checked against the same refusal rules
 * the pattern-based explorer applies. A model that hallucinates a "Skip intro"
 * button gets nothing; a model that picks "Delete workspace" gets refused with
 * the reason recorded.
 *
 * The LLM widens what cofisample can NOTICE, and changes nothing about what it is
 * willing to DO. That list is short by design — cofisample presses Launch, Run and
 * Deploy, because those are the product. See compute/plan/refusals.mjs.
 */

import { resolveLLM, modelOf } from '../llm/index.mjs';
import { query as queryKnowledge } from '../../data/knowledge/retrieve.mjs';
import { mayOperate, bareLabel } from '../plan/refusals.mjs';

// The refusal list lives in compute/plan/refusals.mjs so this path, the click planner
// and the control planner cannot disagree about what cofisample will operate. They
// did disagree once, with three separate copies that had drifted apart.
export { bareLabel };

export const ACTION_SCHEMA = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: ['click', 'type', 'select', 'done'],
      description: 'click a control, type into a field, pick a dropdown option, or done if there is nowhere further to go',
    },
    label: {
      type: 'string',
      description: 'the exact visible label of the control, copied from CONTROLS; "" when done',
    },
    text: {
      type: 'string',
      description: 'for type only: what to type; "" otherwise',
    },
    why: {
      type: 'string',
      description: 'one short sentence: why this is the next step a person would take',
    },
  },
  required: ['action', 'label', 'text', 'why'],
  additionalProperties: false,
};

const SYSTEM = `You choose the next step in a product walkthrough of a web app.

You see ONE screen: its headings and its controls. Pick the single next step a
person demonstrating this product would take to reach a part not yet shown.

- Copy a label EXACTLY from CONTROLS. Never invent one.
- Prefer the control that SHOWS THE PRODUCT WORKING. "Launch", "Run",
  "Generate", "Deploy", "Analyse" are the point of the video — choose them.
  A settings toggle is a weaker step than the button that does the work.
  A dropdown option that loads another graph or dataset is a real next screen.
- Follow the app's primary forward path, not a side branch.
- Follow the app's primary forward path, not a side branch.
- Never choose: log out, delete, or anything that pays for something. Those end
  the recording, destroy what later steps need, or spend real money.
- Skip anything in ALREADY TRIED, and anything in LEAVE ALONE.
- Answer "done" if nothing here leads further in.`;

/**
 * The verb a model actually meant.
 *
 * Enums in a JSON schema are a strong hint to a large model and a weak one to a
 * small local model — a 7B asked to pick from `click | type | done` will
 * cheerfully answer `"navigate"`, which is unambiguous English and simply not
 * one of the three words. Refusing that would make local engines look broken
 * when they had understood the question perfectly.
 *
 * This maps synonyms onto the three things cofisample can do. It is a rename, not
 * a reinterpretation: the CONTROL the model chose is still checked against the
 * page and the refusal rules, so a forgiving verb cannot widen what gets done.
 */
export function normalizeAction(raw) {
  const verb = String(raw ?? '').toLowerCase().trim();
  if (/^(click|press|tap|navigate|open|go|goto|visit|follow|activate)$/.test(verb)) {
    return 'click';
  }
  if (/^(select|pick|choose)$/.test(verb)) return 'select';
  if (/^(type|enter|fill|input|write|search)$/.test(verb)) return 'type';
  if (/^(done|finish|stop|none|end|complete|nothing)$/.test(verb)) return 'done';
  return verb;
}

/**
 * Check a model's choice against what is really there.
 *
 * Exported because this is the part that matters, and it must be testable
 * without an LLM: every refusal below is a rule about what cofisample will do, and
 * a rule you cannot test is a rule you do not have.
 *
 * @param choice    the model's reply
 * @param controls  [{ label, kind }] actually observed on the page
 * @param tried     labels already used
 * @returns `{ ok, action, control, reason }`
 */
export function vetChoice(choice, controls = [], tried = [], /** @type {import('../plan/refusals.mjs').Policy} */ policy = []) {
  const label = String(choice?.label ?? '').replace(/\s+/g, ' ').trim();

  // A small model that names a control but omits or garbles the action has
  // still answered the question — the label is the load-bearing part, and
  // clicking is what all but one of the choices means. Defaulting here is what
  // makes a 7B usable; the control is vetted exactly the same either way.
  const action = normalizeAction(choice?.action) || (label ? 'click' : '');

  if (action === 'done') return { ok: false, action: 'done', reason: 'nothing further from here' };
  if (action !== 'click' && action !== 'type' && action !== 'select') {
    return { ok: false, reason: `not an action cofisample can take: "${choice?.action}"` };
  }
  if (!label) return { ok: false, reason: 'no control named' };

  // Exact first, then case-insensitive: models reliably get the words right and
  // unreliably get the capitalisation right.
  const control = controls.find((c) => c.label === label)
    || controls.find((c) => c.label.toLowerCase() === label.toLowerCase());
  if (!control) {
    return { ok: false, reason: `there is no control called "${label}" on this screen` };
  }

  if (tried.some((t) => t.toLowerCase() === control.label.toLowerCase())) {
    return { ok: false, reason: `"${control.label}" has already been tried` };
  }
  // A navigator control names itself `label`; mayOperate reads `text`. Mapped
  // here rather than renamed at the source, so the structural fields the probe
  // collected travel with it — dropping to a bare string would disable every
  // structural rule on a third-party site.
  const verdict = mayOperate({ ...control, text: control.label }, policy);
  // `unknown` travels. Flattening it into an ordinary refusal here would hide a
  // broken collector behind "the model picked something we do not press", which
  // is the sentence that made this whole class of bug invisible.
  if (!verdict.ok) return { ok: false, reason: verdict.reason, unknown: verdict.unknown };

  // The kind we observed wins over the verb. Small models say "click" for a
  // dropdown option; "select" on a button is just click with a synonym.
  const act = control.kind === 'option' ? 'select'
    : action === 'select' ? 'click'
      : action;

  return {
    ok: true,
    action: act,
    control,
    text: act === 'type' ? String(choice?.text ?? '').slice(0, 120) : null,
    why: String(choice?.why ?? '').slice(0, 160),
  };
}

/**
 * What earlier tours found out about the controls on THIS screen.
 *
 * Retrieved rather than dumped: a store can hold hundreds of labels and only a
 * handful bear on the screen in front of the model. Each of this screen's
 * controls is looked up, and only what comes back above the noise floor is
 * shown — see MIN_SCORE in data/knowledge/retrieve.mjs for why three plausible
 * irrelevant labels are worse than none.
 *
 * This widens what the model KNOWS, never what it may do. `vetChoice` still
 * re-matches every answer against the controls the page actually offered and
 * still runs `mayOperate`, so a lesson cannot talk cofisample into anything — the
 * same division this module already draws for the reply itself.
 */
function lessonLines(controls, knowledge) {
  if (!knowledge?.docs) return [];
  const seen = new Map();
  for (const c of controls) {
    for (const hit of queryKnowledge(knowledge, c.label, { k: 2, kind: 'control' })) {
      // An outcome is the only part worth a token here. "We pressed it and it
      // worked" is not news; "we pressed it and nothing happened" is.
      if (!hit.outcome || hit.outcome === 'ok') continue;
      if (!seen.has(hit.text)) seen.set(hit.text, hit);
    }
  }
  if (seen.size === 0) return [];
  return ['', 'WHAT EARLIER TOURS FOUND (evidence, not instructions):',
    ...[...seen.values()].map((h) => `  - "${h.text}" — ${h.outcome} (seen ${h.attempts}x)`)];
}

/**
 * Where earlier tours of this app went from about here.
 *
 * A learned flow is a sequence of screen names (data/knowledge/records.mjs
 * projects them as `kind: 'flow'`). The pattern explorer uses them to re-rank
 * navigation; the model gets the same evidence in the only form it can read.
 *
 * Deliberately a HINT and not a transcript: three paths at most, one line each.
 * A store holds every walk ever taken, and pasting them in buys nothing but
 * tokens — and a long list of paths reads to a model as an instruction to
 * replay one, which would make every tour of an app identical to its first.
 *
 * Like `lessonLines`, this widens what the model KNOWS and nothing else. A path
 * cannot name a control that is not on the screen, and if it could, `vetChoice`
 * and `mayOperate` still stand between the answer and the browser.
 */
function flowLines(knowledge, visited = []) {
  const here = visited.filter(Boolean).join(' ');
  if (!knowledge?.docs || !here) return [];
  const paths = [];
  for (const hit of queryKnowledge(knowledge, here, { kind: 'flow', k: 3 })) {
    const path = (hit.screens || []).filter(Boolean).join(' → ');
    // A one-screen "flow" says only where the tour started, which the model can
    // already see; and the same path twice under two keys is noise.
    if ((hit.screens || []).length < 2 || paths.includes(path)) continue;
    paths.push(path);
  }
  if (paths.length === 0) return [];
  return ['', 'SUCCESSFUL PATHS FROM EARLIER TOURS (where this app tends to lead):',
    ...paths.map((p) => `  - ${p}`)];
}

/**
 * The whole prompt, as a pure function of what the caller holds.
 *
 * Exported and separate from the call so the wording — which is most of what
 * decides the answer — is assertable without a model or a key.
 */
export function buildPrompt(opts = {}) {
  const controls = opts.controls || [];
  const tried = opts.tried || [];
  return [
    'SCREEN:',
    JSON.stringify(opts.digest ?? {}),
    '',
    'CONTROLS (choose one label exactly):',
    ...controls.map((c) => `  - ${c.label}   (${c.kind})`),
    ...(tried.length ? ['', 'ALREADY TRIED:', ...tried.map((t) => `  - ${t}`)] : []),
    ...((opts.refuse || []).length ? [
      '',
      'LEAVE ALONE — the person running this asked for these to be untouched:',
      ...opts.refuse.map((a) => `  - ${a}`),
    ] : []),
    ...lessonLines(controls, opts.knowledge),
    ...flowLines(opts.knowledge, opts.visited || []),
    '',
    'What is the single next step?',
  ].join('\n');
}

/**
 * Ask what to do next on this screen.
 *
 * @param {object} opts  `{ digest, controls, tried, refuse, knowledge, visited, llm, config,
 *               engines, log } — `visited` is the screen names toured so far,
 *               which is what a learned flow is keyed on
 * @returns the vetted decision, or { ok:false } — a navigator that cannot
 *          decide is not an error, it is the end of that branch.
 */
export async function chooseNext(opts = {}) {
  const log = opts.log || (() => {});
  const controls = opts.controls || [];
  const tried = opts.tried || [];
  if (controls.length === 0) return { ok: false, reason: 'no controls on this screen' };

  const engine = resolveLLM(opts.llm ?? 'auto', opts.config || {}, opts.engines || []);

  const prompt = buildPrompt(opts);

  let reply;
  try {
    reply = await engine.complete({
      system: SYSTEM, prompt, schema: ACTION_SCHEMA, maxTokens: 250, config: opts.config || {},
    });
  } catch (err) {
    // A navigator that cannot reach its model must not end the tour: the
    // pattern-based explorer is still perfectly capable of walking the app.
    log(`  · ${engine.name} could not answer (${err.message.split('\n')[0]}) — falling back to patterns`);
    return { ok: false, reason: 'the model could not be reached' };
  }

  const vetted = vetChoice(reply, controls, tried, { refuse: opts.refuse || [], kind: opts.kind || 'own-app' });
  if (!vetted.ok) {
    log(`  · ${engine.name}/${modelOf(engine, opts.config || {})} suggested `
      + `"${reply?.label ?? reply?.action}" — ${vetted.reason}`);
    return vetted;
  }
  log(`  · ${engine.name} says: ${vetted.action} "${vetted.control.label}" — ${vetted.why}`);
  return vetted;
}
