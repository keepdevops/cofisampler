// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Pull JSON values out of llama.cpp / OpenAI-compatible streams.
 *
 * V8's JSON.parse on `null{"choices":...}` throws
 * "Unexpected non-whitespace character after JSON at position 4" — a leading
 * `null` (role delta) glued to the next object with no separator. Same shape
 * as NDJSON and `data: null` + `data: {...}` concatenated. Never parse the
 * whole buffer as one value.
 */

export function deltaText(chunk) {
  if (!chunk || typeof chunk !== 'object') return '';
  const choice = chunk.choices?.[0];
  const t = choice?.delta?.content ?? choice?.message?.content ?? chunk.text;
  return typeof t === 'string' ? t : '';
}

function stripPrefix(rest) {
  if (/^data:/i.test(rest)) return rest.replace(/^data:\s*/i, '');
  if (rest.startsWith('[DONE]')) return rest.slice(6);
  return null;
}

/**
 * Every JSON value in `text`, in order. Skips SSE `data:` prefixes and [DONE].
 */
export function parseJsonValues(text) {
  const values = [];
  let rest = String(text ?? '');
  let guard = 0;
  while (rest.length && guard++ < 1e4) {
    rest = rest.replace(/^\s+/, '');
    if (!rest) break;
    const stripped = stripPrefix(rest);
    if (stripped !== null) {
      rest = stripped;
      continue;
    }
    try {
      values.push(JSON.parse(rest));
      break;
    } catch (err) {
      const m = /position (\d+)/i.exec(err.message);
      const pos = m ? Number(m[1]) : -1;
      if (pos > 0) {
        try {
          values.push(JSON.parse(rest.slice(0, pos)));
          rest = rest.slice(pos);
          continue;
        } catch { /* fall through and skip a character */ }
      }
      const next = rest.search(/\{|data:/i);
      if (next < 0) break;
      rest = rest.slice(next === 0 ? 1 : next);
    }
  }
  return values;
}

export function textFromValues(values) {
  let text = '';
  for (const v of values) text += deltaText(v);
  return text;
}

/** Split SSE events on blank lines, including llama.cpp CRLF. */
export function splitSse(buf) {
  const norm = String(buf ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const parts = norm.split('\n\n');
  return { frames: parts.slice(0, -1), rest: parts.at(-1) ?? '' };
}

export function payloadsFromFrame(frame) {
  const out = [];
  for (const line of String(frame).split('\n')) {
    if (!line.startsWith('data:')) continue;
    out.push(line.slice(5).trim());
  }
  return out;
}
