// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The good writer: whatever LLM you have, through the shared engine seam.
 *
 * This module used to contain its own vendor plumbing — an Anthropic branch, an
 * OpenAI branch, and an if/else on which key happened to be set. That made "the
 * LLM" a private detail of the dialogue writer, so a local model could not be
 * used for it and no other vendor could be added without editing this file.
 *
 * Everything vendor-shaped now lives in compute/llm/. This module's job is what it
 * should always have been: the prompt, and the shape of the answer.
 *
 *   cofisample script --writer cloud --llm compatible     # a local model
 *   COFISAMPLE_LLM_URL=http://localhost:11434/v1 cofisample script --writer cloud
 *
 * What comes back is still not trusted: compute/script/apply.mjs whitelists four
 * fields and drops the rest, so the worst a bad generation can do is write a
 * poor caption, never a broken selector.
 */

import { resolveLLM, anyLLM, modelOf } from '../llm/index.mjs';

export const name = 'cloud';

export function available(config = {}) {
  return anyLLM(config.llm || {}, config.engines || []);
}

export function unavailableReason(config = {}) {
  try {
    resolveLLM('auto', config.llm || {}, config.engines || []);
    return 'available';
  } catch (err) {
    return err.message.replace(/^llm: /, '');
  }
}

/** The shape the model must return. Kept flat so every field is required. */
const SCHEMA = {
  type: 'object',
  properties: {
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'the beat id, copied exactly from the plan' },
          chapter: { type: 'string', description: 'two or three words naming this moment' },
          caption: { type: 'string', description: 'burned on screen, at most 52 characters' },
          narration: {
            type: 'string',
            description: 'the spoken line, one or two sentences; "" to keep this beat silent',
          },
          typeText: {
            type: 'string',
            description: 'only for an action of "type": what to type; "" otherwise',
          },
        },
        required: ['id', 'chapter', 'caption', 'narration', 'typeText'],
        additionalProperties: false,
      },
    },
  },
  required: ['lines'],
  additionalProperties: false,
};

export const SYSTEM = `You write the script for a short product video of a real web application.

You are given EVIDENCE — text actually observed on the page — and a PLAN of beats
already recorded in order. Write one line per beat, in the plan's order.

Every beat gets two tracks, because they are read in different ways:

  caption    burned into the picture. At most 52 characters. Most people watch
             muted in a feed, so this alone must carry the point. Write it like
             a headline: concrete, no verb-less fragments, no trailing ellipsis.
  narration  spoken aloud over the same beat. This is where the detail the
             caption had no room for goes. It must not simply restate the
             caption.

             When a beat carries a "words" number, that is how many words fit
             in the time that beat is on screen. Treat it as a hard ceiling and
             aim just under it. Going over does not make the video longer — it
             makes the line get sped up until it sounds rushed, or run over the
             next beat. With no "words" given, write one or two sentences,
             roughly 12 to 30 words.

Rules, in order of importance:

1. Only say things the EVIDENCE supports. You are describing an application you
   cannot see. If the evidence does not mention a capability, it does not exist.
   Never invent metrics, customer names, integrations, speeds or prices.
2. Name the thing. "Everything lives under Projects" beats "This is the part
   that matters." Quote the app's own words where they are good.

   The evidence may carry "help" — what the application itself says a named
   control does, taken from its tooltips and accessible descriptions — and
   "sections", what it says a heading is for. These are the authors of the
   product explaining their own feature, so prefer them over anything you would
   infer from a label. A beat that presses "Deploy" should say what Deploy does
   according to its help, not that a button was pressed. Reword them to fit the
   beat and the word budget; do not quote a tooltip verbatim if it reads like an
   instruction to a user rather than a description of the product.
3. Match the beat's action. A "click" beat is a moment of cause and effect; a
   "scroll" beat is a survey; a "hold" beat is a title card.
4. The first beat introduces the product. The last is a closing card — give it
   a short caption and narration "" so the video ends on the picture.
5. Never "unleash", "seamless", "revolutionize", "game-changing", "empower".
   Write plainly — unless a VOICE is given, in which case write in that voice,
   marketing register included. A VOICE changes how a line sounds,
   never what it claims: rules 1, 5 and 7 hold whatever it says.

   When a VOICE asks for benefits (feature → benefit), say what a step does,
   then what it gets the viewer — and take that benefit from the EVIDENCE: the
   application's own help, sections and lede, or what an effect showed,
   never from what such products usually promise. "Orchestrator splits a goal
   and hands each part to a specialist" is a benefit the evidence states;
   "ship faster" is one it does not.
6. typeText is "" unless the beat's action is "type". When it is, write a short
   realistic query for this specific application.
7. A plan entry may carry "effect" — what the page actually showed after that
   beat ran, measured on the recording. When it is present, the narration says
   what the effect shows, in the application's own words: cause, then the
   effect. "states" is a thing whose condition changed ("Agent 1":
   "Idle→Running") — say what it became. When "effect" is null, the beat
   changed nothing visible: claim no outcome for it, and describe only what
   was pressed.

The beats are one story, not six independent labels. Across the whole plan:

  opening   the first beat makes a promise — what this application is for.
  middle    the beats between it demonstrate that promise, one screen at a
            time, in the order the FLOW gives. Each carries the story forward
            instead of restarting it; do not re-introduce the product.
  payoff    a "click" beat is the payoff — the moment the promise is kept.
            Write cause and effect, not "here is a button".
  outro     the last beat recaps what was shown. Nothing new appears in it.

chapter is the name of this moment in two or three words. A beat's plan entry
already carries the screen it is on; keep that meaning and shorten it if it is
long. Do not rename a screen into something the evidence never called it.`;

/**
 * Prose from the app's own Help or Docs page, when --read-help went and read one.
 *
 * Labelled as NOT on screen, and told so explicitly. It is the best description
 * of the product that exists — its authors writing at length about it — and it is
 * also the one piece of evidence a viewer cannot check against the picture. So it
 * is for understanding what the application is FOR; a caption that quotes it
 * describes a page the video never shows.
 */
function helpLine(appHelp) {
  const text = String(appHelp ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return [];
  return [
    '',
    'FROM THE APPLICATION\'S OWN HELP PAGE (read separately, NOT shown in the',
    'video). Use it to understand what this product is for and to get its',
    'vocabulary right. Do not describe this page or imply the viewer is looking',
    'at it:',
    text.slice(0, 1200),
  ];
}

/** The screens this tour walks, in order — the spine the arc is written along. */
function flowLine(flow) {
  const names = (flow || []).map((s) => String(s ?? '').trim()).filter(Boolean);
  if (names.length < 2) return [];
  return ['', `FLOW (the screens this video walks, in order): ${names.join(' → ')}`];
}

/** Mid/long-term dialogue memory for the prompt. */
function memoryLines(opts) {
  const blocks = [];
  const avoid = (opts.avoid || []).filter(Boolean);
  const claims = (opts.claims || []).filter(Boolean);
  const stockBan = (opts.stockBan || []).filter(Boolean);
  if (avoid.length) {
    blocks.push(
      '',
      'AVOID THESE PHRASES (already used in earlier scripts of this app — do not reuse):',
      ...avoid.map((t) => `- ${t}`),
    );
  }
  if (claims.length) {
    blocks.push(
      '',
      'ALREADY CLAIMED (do not contradict; do not restate as if new):',
      ...claims.map((t) => `- ${t}`),
    );
  }
  if (stockBan.length) {
    blocks.push(
      '',
      'STOCK BANS (cross-app boilerplate — never use these stems):',
      ...stockBan.map((t) => `- ${t}`),
    );
  }
  return blocks;
}

/**
 * The second pass, when lines came back over their word budget.
 *
 * Said as an instruction rather than by re-sending the whole prompt with a
 * smaller plan, because the model otherwise treats the short plan as the whole
 * video and rewrites beat three as if it were the opening.
 */
const RETRY_NOTE = [
  '',
  'These beats are a REWRITE of lines that ran over their word budget. They are',
  'part of a longer video that is otherwise already written, so do not re-open or',
  'close the story here. Say the same thing in fewer words: cut detail, never',
  'accuracy, and stay under each beat\'s "words" number.',
];

/**
 * The other second pass (compute/script/thin.mjs): lines a pitch left thin. Same
 * framing as RETRY_NOTE, for the same reason — the short plan is not the video.
 */
const LONGER_NOTE = [
  '',
  'These beats are a REWRITE of lines that used too little of their room. They are',
  'part of a longer video that is otherwise already written, so do not re-open or',
  'close the story here. Each beat has room for its "words" number: use most of it.',
  'Say what the step does, then what it gets the viewer — taken from the EVIDENCE.',
  'Add nothing the evidence does not support; a short true line beats a long invented one.',
];

/**
 * Both vendors are asked for "" rather than a missing field, because a required
 * field is what makes the schema strict. Translate that back into the shape
 * applyScript speaks: an absent key, or `false` for a deliberately silent beat.
 */
function normalize(raw) {
  const lines = Array.isArray(raw?.lines) ? raw.lines : [];
  return {
    lines: lines.map((line) => {
      const out = { id: line.id };
      if (line.caption) out.caption = line.caption;
      if (line.chapter) out.chapter = line.chapter;
      out.narration = line.narration ? line.narration : false;
      if (line.typeText) out.typeText = line.typeText;
      return out;
    }),
  };
}

/**
 * Write a script.
 *
 * @param opts { digest, digests, plan, flow, appHelp, retry, name, log }
 * @returns { lines } in the shape applyScript expects
 * @throws naming the offline fallback — a script run that dies on a network
 *         blip should not leave someone without a way to finish the video.
 */
export async function write(opts = {}) {
  const log = opts.log || (() => {});
  const llmConfig = opts.config?.llm || opts.llm || {};
  const engine = resolveLLM(opts.engine ?? 'auto', llmConfig, opts.engines || []);

  const prompt = [
    `APPLICATION: ${opts.name || opts.digest?.title || 'this application'}`,
    ...(opts.style ? [
      '',
      'VOICE (the video author\'s brief — how the lines should sound):',
      opts.style,
    ] : []),
    ...(opts.example ? [
      '',
      'EXAMPLE of a line in this voice, about some other product. Copy its shape, not its words —',
      'every noun and every claim must still come from the EVIDENCE:',
      opts.example,
    ] : []),
    '',
    'EVIDENCE (observed on the page):',
    JSON.stringify(opts.digest ?? {}, null, 2),
    ...(opts.digests && Object.keys(opts.digests).length > 1 ? [
      '',
      'EVIDENCE PER SCREEN — a beat\'s "chapter" names the screen it is on.',
      'Describe each beat using ITS screen\'s words, not the first screen\'s:',
      JSON.stringify(opts.digests, null, 2),
    ] : []),
    ...helpLine(opts.appHelp),
    ...flowLine(opts.flow),
    ...memoryLines(opts),
    '',
    'PLAN (beats already recorded, in order):',
    JSON.stringify(opts.plan ?? [], null, 2),
    ...(opts.retry === 'longer' ? LONGER_NOTE : (opts.retry ? RETRY_NOTE : [])),
    '',
    'Write one line for every beat in the plan, using each beat\'s id exactly.',
  ].join('\n');

  log(`  asking ${engine.name}/${modelOf(engine, llmConfig)} for ${opts.plan?.length ?? 0} line(s)`);

  const raw = await engine.complete({
    system: SYSTEM, prompt, schema: SCHEMA, maxTokens: 8000, config: llmConfig,
  });
  return normalize(raw);
}
