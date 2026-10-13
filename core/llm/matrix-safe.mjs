// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * matrix-safe's own front door — POST /api/generate, not /v1/chat/completions.
 *
 * matrix-safe (a local multi-agent control plane, see
 * https://github.com/…/swarm-matrix-clean for the app this was built
 * against) is not itself OpenAI-shaped: /api/generate takes {agent, prompt}
 * and streams matrix-safe's own SSE events (ready/token/done/error), not an
 * OpenAI chunk stream. It multiplexes several backends behind one agent
 * config, keeping at most one resident at a time (max_resident=1) — so a
 * design that resolved a child llama-server's port once and connected to it
 * directly would be fragile against that backend being evicted mid-session
 * by an unrelated agent call. Speaking /api/generate directly sidesteps
 * that: matrix-safe handles acquisition/eviction correctly on every call.
 *
 * Lives in NAMED_ENGINES, not ENGINES — see ollama.mjs's docstring for why.
 */

import { toObject, schemaHint } from './http.mjs';

export const name = 'matrix-safe';

/** There is no universal default agent — matrix-safe always multiplexes several. */
export const DEFAULT_MODEL = null;

const DEFAULT_URL = 'http://localhost:8765';

const baseUrl = (config = {}) => config.url || process.env.COFISAMPLE_MATRIX_SAFE_URL || DEFAULT_URL;

// The "model" slot carries an agent config filename here (e.g.
// "developer.json"), not a weights id — matrix-safe routes by agent, not by
// model name. COFISAMPLE_MATRIX_SAFE_AGENT is the dedicated var; the shared
// COFISAMPLE_LLM_MODEL / --llm-model also works so no new CLI flag is needed.
const agentName = (config = {}) =>
  config.model || process.env.COFISAMPLE_MATRIX_SAFE_AGENT || process.env.COFISAMPLE_LLM_MODEL || null;

// matrix-safe multiplexes several agents — guessing one would be exactly the
// silent fallback this project's engines refuse to do.
export function available(config) {
  return Boolean(agentName(config));
}

export function unavailableReason(config) {
  return 'set COFISAMPLE_MATRIX_SAFE_AGENT or --llm-model to an agent config filename\n'
    + `      (list them: curl ${baseUrl(config)}/api/agents)`;
}

/**
 * Read the SSE body of one /api/generate call.
 *
 * Frames are `event: NAME\ndata: JSON\n\n`. Accumulates every `token`
 * event's content into one string; an `error` event throws immediately with
 * matrix-safe's own message, since there is nothing further to accumulate.
 */
async function readGenerateStream(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`llm(${name}): HTTP ${res.status} ${res.statusText} — ${detail}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let text = '';
  let finishReason = null;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });

    let idx;
    while ((idx = buf.indexOf('\n\n')) !== -1) {
      const frame = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const lines = frame.split('\n');
      const eventLine = lines.find((l) => l.startsWith('event: '));
      const dataLine = lines.find((l) => l.startsWith('data: '));
      if (!eventLine || !dataLine) continue;

      const event = eventLine.slice('event: '.length).trim();
      const data = JSON.parse(dataLine.slice('data: '.length));

      if (event === 'token') text += data.content || '';
      else if (event === 'error') throw new Error(`llm(${name}): ${data.error}`);
      else if (event === 'done') finishReason = data.finish_reason;
    }
  }

  return { text, finishReason };
}

export async function complete(opts = {}) {
  const config = opts.config || {};
  if (!available(config)) throw new Error(`llm(${name}): ${unavailableReason(config)}`);

  const url = `${String(baseUrl(config)).replace(/\/+$/, '')}/api/generate`;
  // matrix-safe's GenerateRequest has no separate system-prompt field, and no
  // response_format/json-mode concept — the schema-in-prompt hint is the
  // only way the shape gets communicated here.
  const prompt = (opts.system ? `${opts.system}\n\n` : '') + opts.prompt + schemaHint(opts.schema);
  const body = {
    agent: agentName(config),
    prompt,
    ...(opts.maxTokens ? { max_tokens: opts.maxTokens } : {}),
  };

  const { text, finishReason } = await readGenerateStream(url, body);
  if (finishReason === 'length') {
    throw new Error(
      `llm(${name}): ${agentName(config)} hit its token limit before finishing.\n`
      + '  Raise the agent config\'s max_tokens, or use a smaller task.');
  }

  return toObject(text, name);
}
