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
 * The LLM widens what herocap can NOTICE, and changes nothing about what it is
 * willing to DO. That list is short by design — herocap presses Launch, Run and
 * Deploy, because those are the product. See core/refusals.mjs.
 */

import { resolveLLM, modelOf } from './llm/index.mjs';
import { mayOperate, bareLabel } from './refusals.mjs';

// The refusal list lives in core/refusals.mjs so this path, the click planner
// and the control planner cannot disagree about what herocap will operate. They
// did disagree once, with three separate copies that had drifted apart.
export { bareLabel };

export const ACTION_SCHEMA = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: ['click', 'type', 'done'],
      description: 'click a control, type into a field, or done if there is nowhere further to go',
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
 * This maps synonyms onto the three things herocap can do. It is a rename, not
 * a reinterpretation: the CONTROL the model chose is still checked against the
 * page and the refusal rules, so a forgiving verb cannot widen what gets done.
 */
export function normalizeAction(raw) {
  const verb = String(raw ?? '').toLowerCase().trim();
  if (/^(click|press|tap|select|choose|navigate|open|go|goto|visit|follow|activate)$/.test(verb)) {
    return 'click';
  }
  if (/^(type|enter|fill|input|write|search)$/.test(verb)) return 'type';
  if (/^(done|finish|stop|none|end|complete|nothing)$/.test(verb)) return 'done';
  return verb;
}

/**
 * Check a model's choice against what is really there.
 *
 * Exported because this is the part that matters, and it must be testable
 * without an LLM: every refusal below is a rule about what herocap will do, and
 * a rule you cannot test is a rule you do not have.
 *
 * @param choice    the model's reply
 * @param controls  [{ label, kind }] actually observed on the page
 * @param tried     labels already used
 * @returns { ok, action, control, reason }
 */
export function vetChoice(choice, controls = [], tried = [], refuse = []) {
  const label = String(choice?.label ?? '').replace(/\s+/g, ' ').trim();

  // A small model that names a control but omits or garbles the action has
  // still answered the question — the label is the load-bearing part, and
  // clicking is what all but one of the choices means. Defaulting here is what
  // makes a 7B usable; the control is vetted exactly the same either way.
  const action = normalizeAction(choice?.action) || (label ? 'click' : '');

  if (action === 'done') return { ok: false, action: 'done', reason: 'nothing further from here' };
  if (action !== 'click' && action !== 'type') {
    return { ok: false, reason: `not an action herocap can take: "${choice?.action}"` };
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
  const verdict = mayOperate(control.label, refuse);
  if (!verdict.ok) return { ok: false, reason: verdict.reason };

  return {
    ok: true,
    action,
    control,
    text: action === 'type' ? String(choice?.text ?? '').slice(0, 120) : null,
    why: String(choice?.why ?? '').slice(0, 160),
  };
}

/**
 * Ask what to do next on this screen.
 *
 * @param opts { digest, controls, tried, refuse, llm, config, engines, log }
 * @returns the vetted decision, or { ok:false } — a navigator that cannot
 *          decide is not an error, it is the end of that branch.
 */
export async function chooseNext(opts = {}) {
  const log = opts.log || (() => {});
  const controls = opts.controls || [];
  const tried = opts.tried || [];
  if (controls.length === 0) return { ok: false, reason: 'no controls on this screen' };

  const engine = resolveLLM(opts.llm ?? 'auto', opts.config || {}, opts.engines || []);

  const prompt = [
    'SCREEN:',
    JSON.stringify(opts.digest ?? {}, null, 2),
    '',
    'CONTROLS (choose one label exactly):',
    ...controls.map((c) => `  - ${c.label}   (${c.kind})`),
    ...(tried.length ? ['', 'ALREADY TRIED:', ...tried.map((t) => `  - ${t}`)] : []),
    ...((opts.refuse || []).length ? [
      '',
      'LEAVE ALONE — the person running this asked for these to be untouched:',
      ...opts.refuse.map((a) => `  - ${a}`),
    ] : []),
    '',
    'What is the single next step?',
  ].join('\n');

  let reply;
  try {
    reply = await engine.complete({
      system: SYSTEM, prompt, schema: ACTION_SCHEMA, maxTokens: 1000, config: opts.config || {},
    });
  } catch (err) {
    // A navigator that cannot reach its model must not end the tour: the
    // pattern-based explorer is still perfectly capable of walking the app.
    log(`  · ${engine.name} could not answer (${err.message.split('\n')[0]}) — falling back to patterns`);
    return { ok: false, reason: 'the model could not be reached' };
  }

  const vetted = vetChoice(reply, controls, tried, opts.refuse || []);
  if (!vetted.ok) {
    log(`  · ${engine.name}/${modelOf(engine, opts.config || {})} suggested `
      + `"${reply?.label ?? reply?.action}" — ${vetted.reason}`);
    return vetted;
  }
  log(`  · ${engine.name} says: ${vetted.action} "${vetted.control.label}" — ${vetted.why}`);
  return vetted;
}
