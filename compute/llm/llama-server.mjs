// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * A llama-server this tool (or the user) launched — see `cofisample up llama`
 * in scripts/cofisample-servers.sh, whose default port this reads so the two
 * stay in sync without the port being written down twice.
 *
 * llama.cpp's server is one model per process; most builds ignore the
 * "model" field in the request entirely. So, unlike ollama.mjs, no model
 * name is required to be "available" — there is nothing to disambiguate.
 *
 * Lives in NAMED_ENGINES, not ENGINES — see ollama.mjs's docstring for why.
 * available() here is unconditionally true, which is only safe because of
 * that: 'auto' never reaches this module, so there is no risk of it
 * attempting a doomed connection when nothing is actually running.
 */

import { postJson, toObject, schemaHint } from './http.mjs';

export const name = 'llama-server';

export const DEFAULT_MODEL = null;

const DEFAULT_PORT = process.env.COFISAMPLE_LLAMA_PORT || '9001';
// 127.0.0.1, not localhost: `up llama` binds --host 127.0.0.1, and Node
// fetch('http://localhost:…') on Darwin often hits ::1 and fails.
export const DEFAULT_URL = `http://127.0.0.1:${DEFAULT_PORT}/v1`;

const baseUrl = (config = {}) => config.url || process.env.COFISAMPLE_LLAMA_URL || DEFAULT_URL;
const model = (config = {}) => config.model || process.env.COFISAMPLE_LLM_MODEL || null;
const key = (config = {}) => config.apiKey || process.env.COFISAMPLE_LLM_KEY || null;

// Nothing to check: the door is baked in, not a missing piece of config.
export function available() {
  return true;
}

export function unavailableReason() {
  return 'unreachable — this should not happen';
}

function endpoint(config) {
  return `${String(baseUrl(config)).replace(/\/+$/, '')}/chat/completions`;
}

export async function complete(opts = {}) {
  const config = opts.config || {};

  const headers = {};
  if (key(config)) headers.authorization = `Bearer ${key(config)}`;

  const body = {
    // Omitted, not guessed, when unset — many llama-server builds are happy
    // with no "model" key at all; sending a made-up one is worse than absent.
    ...(model(config) ? { model: model(config) } : {}),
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
      `llm(${name}): hit its token limit before finishing.\n`
      + '  Raise the server\'s context or output limit, or use a smaller task.');
  }
  return toObject(choice?.message, name);
}
