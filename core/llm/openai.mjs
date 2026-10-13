// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * OpenAI's chat API, over plain `fetch`.
 *
 * Kept separate from `compatible` even though the wire format is the same:
 * this one knows the real endpoint, reads OPENAI_API_KEY, and can use strict
 * structured outputs, which most OpenAI-compatible servers cannot.
 */

import { postJson, toObject } from './http.mjs';

export const name = 'openai';

export const DEFAULT_MODEL = 'gpt-4o';

const key = (config = {}) => config.apiKey || process.env.OPENAI_API_KEY || null;

export function available(config) {
  return Boolean(key(config));
}

export function unavailableReason() {
  return 'set OPENAI_API_KEY (or llm.apiKey in the profile)';
}

export async function complete(opts = {}) {
  const config = opts.config || {};
  const model = config.model || process.env.COFISAMPLE_LLM_MODEL || DEFAULT_MODEL;

  const body = {
    model,
    messages: [
      ...(opts.system ? [{ role: 'system', content: opts.system }] : []),
      { role: 'user', content: opts.prompt },
    ],
  };
  if (opts.schema) {
    body.response_format = {
      type: 'json_schema',
      json_schema: { name: 'cofisample', strict: true, schema: opts.schema },
    };
  }

  const data = await postJson('https://api.openai.com/v1/chat/completions', {
    authorization: `Bearer ${key(config)}`,
  }, body, name);

  const choice = data.choices?.[0];
  if (choice?.finish_reason === 'length') {
    throw new Error(`llm(${name}): the reply was cut off before it was complete`);
  }
  return toObject(choice?.message?.content, name);
}
