// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Claude, over plain `fetch`.
 *
 * Dependency-free for the reason the whole project is: cofisample has exactly one
 * npm dependency (playwright-core), and this is one POST returning JSON. The
 * vendor SDK would be a larger install than the tool it is being added to.
 *
 * Structured outputs are used where available, so the reply is an object or an
 * error — never prose that fails to parse at the end of a long run.
 */

import { postJson, toObject, schemaHint } from './http.mjs';

export const name = 'anthropic';

export const DEFAULT_MODEL = 'claude-opus-5';

const key = (config = {}) => config.apiKey || process.env.ANTHROPIC_API_KEY || null;

export function available(config) {
  return Boolean(key(config));
}

export function unavailableReason() {
  return 'set ANTHROPIC_API_KEY (or llm.apiKey in the profile)';
}

export async function complete(opts = {}) {
  const config = opts.config || {};
  const model = config.model || process.env.COFISAMPLE_LLM_MODEL || DEFAULT_MODEL;

  const body = {
    model,
    // max_tokens bounds thinking AND the reply together on current models, so a
    // small budget here truncates the answer rather than the reasoning.
    max_tokens: opts.maxTokens ?? 8000,
    system: opts.system,
    messages: [{ role: 'user', content: opts.prompt }],
  };
  if (opts.schema) {
    body.output_config = {
      effort: config.effort || 'medium',
      format: { type: 'json_schema', schema: opts.schema },
    };
  }

  const data = await postJson('https://api.anthropic.com/v1/messages', {
    'x-api-key': key(config),
    'anthropic-version': '2023-06-01',
  }, body, name);

  // A safety decline is a 200 with an empty content array. Reading content[0]
  // without checking turns a refusal into a confusing `undefined`.
  if (data.stop_reason === 'refusal') {
    throw new Error(`llm(${name}): the request was declined by the model's safety classifiers`);
  }
  if (data.stop_reason === 'max_tokens') {
    throw new Error(`llm(${name}): the reply was cut off before it was complete`);
  }

  const text = (data.content || []).find((b) => b.type === 'text')?.text;
  return toObject(text, name);
}

/** Exported for the compatible engine's prompt, which has no schema mode. */
export { schemaHint };
