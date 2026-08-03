/**
 * The good writer: Claude, over plain `fetch`.
 *
 * Dependency-free, for the same reason core/tts/cloud.mjs is: herocap has
 * exactly one npm dependency (playwright-core), and this is one POST returning
 * JSON. The vendor SDK would be a larger install than the whole tool.
 *
 * Which vendor follows the key that is set, so switching is an env var:
 *
 *   ANTHROPIC_API_KEY  → claude-opus-5   (HEROCAP_SCRIPT_MODEL to override)
 *   OPENAI_API_KEY     → gpt-4o
 *
 * Both are asked for a JSON object matching SCHEMA, using each vendor's own
 * structured-output support rather than "reply with JSON and nothing else" —
 * the model cannot then return prose that fails to parse at the end of a run.
 *
 * What comes back is still not trusted: core/script/apply.mjs whitelists four
 * fields and drops the rest, so the worst a bad generation can do is write a
 * poor caption, never a broken selector.
 */

export const name = 'cloud';

const ANTHROPIC_MODEL = 'claude-opus-5';
const OPENAI_MODEL = 'gpt-4o';

/** Vendor is decided by which key exists — checked at call time, not import. */
function vendor() {
  if (process.env.ANTHROPIC_API_KEY) return 'anthropic';
  if (process.env.OPENAI_API_KEY) return 'openai';
  return null;
}

export function available() {
  return vendor() !== null;
}

export function unavailableReason() {
  return 'the "cloud" writer needs an API key. Set one and re-run:\n'
    + '    export ANTHROPIC_API_KEY=sk-ant-…     (Claude, recommended)\n'
    + '    export OPENAI_API_KEY=sk-…\n'
    + '  Or write offline with no key:  --writer heuristic';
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

const SYSTEM = `You write the script for a short product video of a real web application.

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
3. Match the beat's action. A "click" beat is a moment of cause and effect; a
   "scroll" beat is a survey; a "hold" beat is a title card.
4. The first beat introduces the product. The last is a closing card — give it
   a short caption and narration "" so the video ends on the picture.
5. No second person plural marketing voice, no "unleash", "seamless",
   "revolutionize", "game-changing", "empower". Write plainly.
6. typeText is "" unless the beat's action is "type". When it is, write a short
   realistic query for this specific application.`;

/** POST and return the parsed JSON body, with the vendor's own error text. */
async function post(url, headers, body, which) {
  let res;
  try {
    res = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new Error(
      `script(${which}): request failed — ${err.message}\n`
      + '  To write offline instead: herocap script --writer heuristic');
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`script(${which}): HTTP ${res.status} ${res.statusText} — ${detail}`);
  }
  return res.json();
}

/** Claude. Structured outputs, so the reply is a JSON object or an error. */
async function writeAnthropic(prompt) {
  const data = await post('https://api.anthropic.com/v1/messages', {
    'x-api-key': process.env.ANTHROPIC_API_KEY,
    'anthropic-version': '2023-06-01',
  }, {
    model: process.env.HEROCAP_SCRIPT_MODEL || ANTHROPIC_MODEL,
    // Generous, because max_tokens bounds thinking and the reply together and
    // a script for a dozen beats plus reasoning does not fit in a small budget.
    max_tokens: 8000,
    system: SYSTEM,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
    messages: [{ role: 'user', content: prompt }],
  }, 'anthropic');

  // A safety decline is a 200 with an empty content array — reading content[0]
  // without this check turns a refusal into a confusing undefined.
  if (data.stop_reason === 'refusal') {
    throw new Error('script(anthropic): the request was declined by the model\'s safety classifiers.\n'
      + '  Write offline instead:  herocap script --writer heuristic');
  }
  if (data.stop_reason === 'max_tokens') {
    throw new Error('script(anthropic): the reply was cut off before it was complete.\n'
      + '  Try again, or write offline:  herocap script --writer heuristic');
  }
  const text = (data.content || []).find((b) => b.type === 'text')?.text;
  if (!text) throw new Error('script(anthropic): the reply contained no text block');
  return JSON.parse(text);
}

/** OpenAI, through the same structured-output door. */
async function writeOpenai(prompt) {
  const data = await post('https://api.openai.com/v1/chat/completions', {
    authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
  }, {
    model: process.env.HEROCAP_SCRIPT_MODEL || OPENAI_MODEL,
    messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }],
    response_format: {
      type: 'json_schema',
      json_schema: { name: 'herocap_script', strict: true, schema: SCHEMA },
    },
  }, 'openai');

  const choice = data.choices?.[0];
  if (choice?.finish_reason === 'length') {
    throw new Error('script(openai): the reply was cut off before it was complete');
  }
  const text = choice?.message?.content;
  if (!text) throw new Error('script(openai): the reply contained no content');
  return JSON.parse(text);
}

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
 * @param opts { digest, plan, name, log }
 * @returns { lines } in the shape applyScript expects
 * @throws naming the offline fallback — a script run that dies on a network
 *         blip should not leave someone without a way to finish the video.
 */
export async function write(opts = {}) {
  const which = vendor();
  if (!which) throw new Error(`script: ${unavailableReason()}`);
  const log = opts.log || (() => {});

  const prompt = [
    `APPLICATION: ${opts.name || opts.digest?.title || 'this application'}`,
    '',
    'EVIDENCE (observed on the page):',
    JSON.stringify(opts.digest ?? {}, null, 2),
    ...(opts.digests && Object.keys(opts.digests).length > 1 ? [
      '',
      'EVIDENCE PER SCREEN — a beat\'s "chapter" names the screen it is on.',
      'Describe each beat using ITS screen\'s words, not the first screen\'s:',
      JSON.stringify(opts.digests, null, 2),
    ] : []),
    '',
    'PLAN (beats already recorded, in order):',
    JSON.stringify(opts.plan ?? [], null, 2),
    '',
    'Write one line for every beat in the plan, using each beat\'s id exactly.',
  ].join('\n');

  const model = process.env.HEROCAP_SCRIPT_MODEL
    || (which === 'anthropic' ? ANTHROPIC_MODEL : OPENAI_MODEL);
  log(`  asking ${which}/${model} for ${opts.plan?.length ?? 0} line(s)`);

  let raw;
  try {
    raw = which === 'anthropic' ? await writeAnthropic(prompt) : await writeOpenai(prompt);
  } catch (err) {
    // A JSON.parse failure here means structured output did not hold, which is
    // worth saying plainly rather than surfacing as "Unexpected token".
    if (err instanceof SyntaxError) {
      throw new Error(`script(${which}): the reply was not valid JSON — ${err.message}`);
    }
    throw err;
  }
  return normalize(raw);
}
