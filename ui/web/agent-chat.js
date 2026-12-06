// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Interactive agent panel — same OpenAI-compatible URL/model as Walk, but a
 * chat loop rather than caption generation.
 *
 * `.js` so the web server maps it to text/javascript.
 */

import { parseJsonValues, splitSse } from '../../compute/llm/chat-parse.mjs';

export const AGENT_SYSTEM = 'You are the local cofisample agent. Help with tours, '
  + 'beats, captions, and the recording pipeline. Be concrete. Name the fix, '
  + 'not just the fault. You cannot press the app from this chat.';

function dataOf(frame) {
  const lines = String(frame).replace(/\r\n/g, '\n').split('\n');
  const dataLine = lines.find((l) => l.startsWith('data:'));
  if (!dataLine) return null;
  const values = parseJsonValues(dataLine.slice(5));
  return values.find((v) => v && typeof v === 'object') ?? values.at(-1) ?? null;
}

/** Reuse the runner's SSE shape: event + JSON data. */
export function parseAgentFrame(frame) {
  if (!String(frame).trim()) return null;
  const ev = /event: (\w+)/.exec(frame);
  const data = dataOf(frame);
  if (!ev || data == null) {
    throw new Error(`agent: SSE frame missing event or data:\n${frame}`);
  }
  return { event: ev[1], data };
}

/**
 * Parse our /api/chat SSE (LF or CRLF) without JSON.parse'ing the whole body.
 * That is the "Unexpected non-whitespace character after JSON at position 4"
 * failure: `null` then the next object, or two events in one string.
 */
export function consumeAgentSse(raw) {
  const { frames, rest } = splitSse(raw);
  let reply = '';
  let error = null;
  for (const frame of [...frames, rest]) {
    if (!String(frame).trim()) continue;
    let parsed;
    try { parsed = parseAgentFrame(frame); } catch { continue; }
    if (!parsed) continue;
    if (parsed.event === 'delta' && parsed.data?.text) reply += parsed.data.text;
    if (parsed.event === 'error') error = parsed.data?.error || 'chat failed';
    if (parsed.event === 'done' && parsed.data?.text && !reply) reply = parsed.data.text;
  }
  return { reply, error };
}

export function usingLine({ url, model } = {}) {
  const m = String(model || '').trim();
  const u = String(url || '').trim();
  if (!m || !u) return '';
  return `using ${m} at ${u}`;
}

export function chatPayload({ url, model, messages, stream = true }) {
  const u = String(url || '').trim();
  const m = String(model || '').trim();
  if (!u || !m) {
    throw new Error('Fill the LLM URL and model above, or pick a discovered server');
  }
  return { url: u, model: m, messages, stream };
}

export function withSystem(history) {
  return [{ role: 'system', content: AGENT_SYSTEM }, ...history];
}

/** One HTTP body from /api/chat — SSE, JSON, or glued values — never JSON.parse the whole stream. */
export function readChatHttpBody(raw) {
  const s = String(raw ?? '');
  if (/^\s*(event:|data:)/m.test(s)) return consumeAgentSse(s);
  const values = parseJsonValues(s);
  const obj = values.find((v) => v && typeof v === 'object');
  if (obj?.error) return { reply: '', error: obj.error };
  if (typeof obj?.text === 'string') return { reply: obj.text, error: null };
  return consumeAgentSse(s);
}
