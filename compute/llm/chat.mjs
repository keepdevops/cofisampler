// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Interactive chat against any OpenAI-compatible /chat/completions.
 *
 * complete() in compatible.mjs is JSON-for-tours. This is the person-facing
 * loop: messages in, text out, SSE when the engine streams.
 */

import { parseJsonValues, deltaText, textFromValues, splitSse, payloadsFromFrame } from './chat-parse.mjs';

export { parseJsonValues, deltaText, textFromValues };

function trim(v) {
  return String(v ?? '').trim();
}

export function chatConfig({ url, model, apiKey } = {}) {
  const u = trim(url);
  const m = trim(model);
  if (!u) {
    throw new Error('chat: set an OpenAI-compatible URL (llama.cpp http://127.0.0.1:8080/v1)');
  }
  if (!m) {
    throw new Error(`chat: name the model ${u} lists — fill Model, or pick one from GET /v1/models`);
  }
  if (!/^https?:\/\//i.test(u)) {
    throw new Error('chat: URL must be http(s) — this talks to the engine in-process, not via a shell');
  }
  return { url: u.replace(/\/+$/, ''), model: m, apiKey: trim(apiKey) || null };
}

function endpoint(url) {
  return `${String(url).replace(/\/+$/, '')}/chat/completions`;
}

function headers(apiKey) {
  const h = { 'content-type': 'application/json' };
  if (apiKey) h.authorization = `Bearer ${apiKey}`;
  return h;
}

function failHttp(who, res, detail) {
  throw new Error(`llm(${who}): HTTP ${res.status} ${res.statusText} — ${detail}`);
}

async function readError(res) {
  return (await res.text().catch(() => '')).slice(0, 300);
}

function ingestPayload(payload, onDelta) {
  let text = '';
  for (const chunk of parseJsonValues(payload)) {
    const bit = deltaText(chunk);
    if (bit) {
      text += bit;
      onDelta?.(bit);
    }
  }
  return text;
}

/** Concatenate OpenAI-style SSE `data:` lines (and JSONL) into one reply. */
export async function readChatStream(res, onDelta) {
  const dec = new TextDecoder();
  let buf = '';
  let text = '';
  const take = (chunk) => {
    buf += chunk;
    const { frames, rest } = splitSse(buf);
    buf = rest;
    for (const frame of frames) {
      const payloads = payloadsFromFrame(frame);
      if (payloads.length) {
        for (const p of payloads) text += ingestPayload(p, onDelta);
      } else {
        text += ingestPayload(frame, onDelta);
      }
    }
  };
  if (res.body) {
    for await (const piece of res.body) {
      take(dec.decode(piece, { stream: true }));
    }
  } else {
    take(await res.text());
  }
  take(dec.decode());
  if (buf.trim()) text += ingestPayload(buf, onDelta);
  return text;
}

function replyFromBody(raw, onDelta) {
  const { frames, rest } = splitSse(raw);
  const blocks = [...frames, rest].filter((b) => String(b).trim());
  if (!blocks.length) return ingestPayload(raw, onDelta);
  let text = '';
  for (const frame of blocks) {
    const payloads = payloadsFromFrame(frame);
    if (payloads.length) {
      for (const p of payloads) text += ingestPayload(p, onDelta);
    } else {
      text += ingestPayload(frame, onDelta);
    }
  }
  return text;
}

export async function chat(opts = {}) {
  const cfg = chatConfig(opts);
  const messages = Array.isArray(opts.messages) ? opts.messages : [];
  if (!messages.length) throw new Error('chat: messages is empty — send at least one user turn');
  const stream = Boolean(opts.stream);
  const body = {
    model: cfg.model,
    messages,
    stream,
    ...(opts.maxTokens ? { max_tokens: opts.maxTokens } : {}),
  };
  let res;
  try {
    res = await fetch(endpoint(cfg.url), {
      method: 'POST',
      headers: headers(cfg.apiKey),
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new Error(
      `llm(chat): cannot reach ${endpoint(cfg.url)} — ${err.message}\n`
      + '  Is llama.cpp / the OpenAI-compatible server running at that URL?');
  }
  if (!res.ok) {
    const detail = await readError(res);
    if (stream && /stream/i.test(detail)) {
      return chat({ ...opts, stream: false });
    }
    failHttp('chat', res, detail);
  }

  if (stream) {
    const text = await readChatStream(res, opts.onDelta);
    if (!String(text).trim()) {
      throw new Error(
        'llm(chat): the reply was empty — check the model name (GGUF id from GET /v1/models), '
        + 'not the prompt; type questions in the chat box under Advanced');
    }
    return { text, model: cfg.model, streamed: true };
  }
  const raw = await res.text();
  const text = replyFromBody(raw, opts.onDelta);
  if (!String(text).trim()) throw new Error('llm(chat): the reply was empty');
  return { text, model: cfg.model, streamed: false };
}
