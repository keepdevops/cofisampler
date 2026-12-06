// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Ollama's own OpenAI-compatible door — a name, not a URL to remember.
 *
 * Ollama is the compatible engine in every way that matters (same
 * /chat/completions wire format, same forgiving JSON recovery for small
 * models) except one: it always knows its own address. `--llm-url` still
 * exists for someone running Ollama somewhere else; this module exists so
 * the common case — Ollama on this machine, default port — needs neither.
 *
 * Lives in NAMED_ENGINES, not ENGINES: a baked-in default door is not
 * evidence Ollama is actually running, so 'auto' never reaches for it —
 * only an explicit --llm ollama does. See compute/llm/index.mjs.
 */

import { postJson, toObject, schemaHint } from './http.mjs';

export const name = 'ollama';

/** Whatever `ollama list` has pulled; no universal default. */
export const DEFAULT_MODEL = null;

const DEFAULT_URL = 'http://localhost:11434/v1';

const baseUrl = (config = {}) => config.url || process.env.COFISAMPLE_OLLAMA_URL || DEFAULT_URL;
const model = (config = {}) => config.model || process.env.COFISAMPLE_LLM_MODEL || null;
const key = (config = {}) => config.apiKey || process.env.COFISAMPLE_LLM_KEY || null;

// Ollama routes by model name — with several pulled, guessing one would be
// exactly the silent fallback this project's engines refuse to do.
export function available(config) {
  return Boolean(model(config));
}

export function unavailableReason(config) {
  return `set COFISAMPLE_LLM_MODEL — Ollama is reachable by default at ${baseUrl(config)}\n`
    + '      but no model is named (list installed models with: ollama list)';
}

/** `…/v1` and `…/v1/` and `…` all have to end up at one endpoint. */
function endpoint(config) {
  return `${String(baseUrl(config)).replace(/\/+$/, '')}/chat/completions`;
}

export async function complete(opts = {}) {
  const config = opts.config || {};
  if (!available(config)) throw new Error(`llm(${name}): ${unavailableReason(config)}`);

  const headers = {};
  if (key(config)) headers.authorization = `Bearer ${key(config)}`;

  const body = {
    model: model(config),
    messages: [
      ...(opts.system ? [{ role: 'system', content: opts.system }] : []),
      { role: 'user', content: opts.prompt + schemaHint(opts.schema) },
    ],
    ...(opts.maxTokens ? { max_tokens: opts.maxTokens } : {}),
  };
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
