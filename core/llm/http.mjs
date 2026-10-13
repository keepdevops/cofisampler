// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The parts every engine shares: one POST, and getting an object back out.
 *
 * Kept apart from the engines so that adding one is a matter of describing a
 * vendor's request and response shape, not re-implementing error handling and
 * JSON recovery for the fourth time.
 */

/**
 * POST JSON, get JSON, or throw something a person can act on.
 *
 * @throws with the vendor's own error text included — an LLM call that fails
 *         because a model name is wrong should say so, not "HTTP 400".
 */
export async function postJson(url, headers, body, who) {
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new Error(
      `llm(${who}): cannot reach ${url} — ${err.message}\n`
      + '  Is the engine running? For a local one, check COFISAMPLE_LLM_URL.');
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`llm(${who}): HTTP ${res.status} ${res.statusText} — ${detail}`);
  }
  return res.json();
}

/**
 * Text → object, forgivingly.
 *
 * A vendor with strict schema support returns exactly the object asked for and
 * this is a plain JSON.parse. A local model asked for "JSON only" regularly
 * returns it wrapped in a ```json fence, or with a sentence of preamble, and
 * refusing that would make every small model unusable for no good reason.
 *
 * What it will NOT do is guess at malformed JSON. Recovering a fence is
 * unambiguous; repairing broken syntax is inventing content.
 *
 * @throws naming what came back, so a model that ignored the instruction is
 *         identifiable rather than a mystery parse error.
 */

/**
 * Flatten a chat `content` value. Local servers send a string, a list of
 * parts, or an empty string with the text in `reasoning_content`.
 */
export function messageContent(part) {
  if (part == null) return '';
  if (typeof part === 'string') return part;
  if (Array.isArray(part)) return part.map(messageContent).join('');
  if (typeof part === 'object') {
    const fromContent = typeof part.content === 'string'
      ? part.content
      : Array.isArray(part.content) ? part.content.map(messageContent).join('') : '';
    return [part.text, fromContent, part.reasoning_content].filter((s) => typeof s === 'string').join('');
  }
  return '';
}

export function toObject(text, who) {
  const raw = typeof text === 'string' ? text : messageContent(text);
  if (!raw.trim()) {
    throw new Error(`llm(${who}): the reply was empty`);
  }
  const body = raw;

  const attempts = [body];

  // ```json … ``` or bare ``` … ```
  const fenced = body.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) attempts.push(fenced[1]);

  // The outermost {...}, for a reply with prose either side of it.
  const first = body.indexOf('{');
  const last = body.lastIndexOf('}');
  if (first !== -1 && last > first) attempts.push(body.slice(first, last + 1));

  for (const candidate of attempts) {
    try {
      const value = JSON.parse(candidate);
      if (value && typeof value === 'object') return value;
    } catch { /* try the next shape */ }
  }

  throw new Error(
    `llm(${who}): the reply was not JSON. It began:\n  ${body.slice(0, 160).replace(/\n/g, ' ')}`);
}

/**
 * A JSON Schema, rendered into the prompt.
 *
 * For engines with no structured-output mode — most local ones — this is the
 * only way the shape gets communicated. Belt and braces for the ones that do
 * support it costs a few tokens and makes small models markedly more reliable.
 */
export function schemaHint(schema) {
  if (!schema) return '';
  return '\n\nReply with JSON only — no prose, no code fence — matching this schema:\n'
    + `${JSON.stringify(schema)}\n`;
}
