// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Any engine that speaks the OpenAI chat API — which is most of them.
 *
 * This is the "add other LLMs" door, and it is the reason cofisample does not need
 * a module per vendor. Point it at a base URL and it works:
 *
 *   Ollama       export COFISAMPLE_LLM_URL=http://localhost:11434/v1
 *   LM Studio    export COFISAMPLE_LLM_URL=http://localhost:1234/v1
 *   vLLM         export COFISAMPLE_LLM_URL=http://localhost:8000/v1
 *   llama.cpp    export COFISAMPLE_LLM_URL=http://localhost:8080/v1
 *   LiteLLM      export COFISAMPLE_LLM_URL=http://localhost:4000
 *   Groq         export COFISAMPLE_LLM_URL=https://api.groq.com/openai/v1
 *   OpenRouter   export COFISAMPLE_LLM_URL=https://openrouter.ai/api/v1
 *
 *   export COFISAMPLE_LLM_MODEL=llama3.1        # whatever that server serves
 *   export COFISAMPLE_LLM_KEY=…                 # only if it wants one
 *
 * ── Why this one is tried first ───────────────────────────────────────────
 *
 * Setting COFISAMPLE_LLM_URL is deliberate; an exported ANTHROPIC_API_KEY often is
 * not. Someone running a model on their own machine should not have their
 * application's screens sent to a vendor because a key happened to be in the
 * shell. Local wins by default, and --llm names another explicitly.
 *
 * ── Getting JSON out of a small model ─────────────────────────────────────
 *
 * Strict schema support is rare outside the big vendors, so this asks in three
 * overlapping ways: json_object response format where supported, the schema
 * rendered into the prompt, and a forgiving parse that recovers a fenced or
 * prose-wrapped object. Any one of those failing is survivable; all three
 * failing means the model genuinely did not comply, and that is reported.
 */

import { postJson, toObject, schemaHint } from './http.mjs';

export const name = 'compatible';

/** No sensible default: the model is whatever that particular server serves. */
export const DEFAULT_MODEL = null;

const baseUrl = (config = {}) => config.url || process.env.COFISAMPLE_LLM_URL || null;
const model = (config = {}) => config.model || process.env.COFISAMPLE_LLM_MODEL || null;
const key = (config = {}) => config.apiKey || process.env.COFISAMPLE_LLM_KEY || null;

export function available(config) {
  return Boolean(baseUrl(config) && model(config));
}

export function unavailableReason(config) {
  if (!baseUrl(config)) {
    return 'set COFISAMPLE_LLM_URL or --llm-url to any OpenAI-compatible server\n'
      + '      (Ollama http://localhost:11434/v1, LM Studio :1234/v1, vLLM :8000/v1)\n'
      + '      and COFISAMPLE_LLM_MODEL / --llm-model to the model it serves';
  }
  return `set COFISAMPLE_LLM_MODEL — ${baseUrl(config)} is configured but no model is named`;
}

/** `…/v1` and `…/v1/` and `…` all have to end up at one endpoint. */
function endpoint(config) {
  return `${String(baseUrl(config)).replace(/\/+$/, '')}/chat/completions`;
}

export async function complete(opts = {}) {
  const config = opts.config || {};
  if (!available(config)) throw new Error(`llm(${name}): ${unavailableReason(config)}`);

  const headers = {};
  // Many local servers ignore auth entirely; sending an empty bearer upsets
  // some of them, so the header only appears when there is a key to put in it.
  if (key(config)) headers.authorization = `Bearer ${key(config)}`;

  const body = {
    model: model(config),
    messages: [
      ...(opts.system ? [{ role: 'system', content: opts.system }] : []),
      // The schema goes in the PROMPT, not just the response_format: a server
      // that ignores response_format still sees what shape is wanted.
      { role: 'user', content: opts.prompt + schemaHint(opts.schema) },
    ],
    ...(opts.maxTokens ? { max_tokens: opts.maxTokens } : {}),
  };
  // json_object is widely supported where json_schema is not. A server that
  // knows neither ignores the field, which is why the prompt carries the schema.
  if (opts.schema) body.response_format = { type: 'json_object' };

  let data;
  try {
    data = await postJson(endpoint(config), headers, body, name);
  } catch (err) {
    // A server that rejects response_format outright is common enough to be
    // worth one retry without it rather than a failed run.
    if (opts.schema && /response_format/i.test(err.message)) {
      delete body.response_format;
      data = await postJson(endpoint(config), headers, body, name);
    } else {
      throw err;
    }
  }

  const choice = data.choices?.[0];
  if (choice?.finish_reason === 'length') {
    throw new Error(
      `llm(${name}): ${model(config)} hit its token limit before finishing.\n`
      + '  Raise the server\'s context or output limit, or use a smaller task.');
  }
  return toObject(choice?.message, name);
}
