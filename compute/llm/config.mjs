// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * CLI / UI flags → the `{ url, model }` bag `compute/llm/compatible.mjs` already
 * reads. The engine has honoured config.url for as long as it has existed;
 * nothing used to pass one, so a llama-server on the machine was invisible
 * unless COFISAMPLE_LLM_URL was exported in the process that started cofisample.
 */

function trim(v) {
  return typeof v === 'string' ? v.trim() : '';
}

/** An http(s) base URL. Refuses anything that could be argv, a file, or a script. */
export function parseLlmUrl(v) {
  const s = trim(v);
  if (!s || s.startsWith('-')) {
    throw new Error(`wants an http(s) URL (got "${v}")`);
  }
  let u;
  try { u = new URL(s); } catch {
    throw new Error(`wants an http(s) URL (got "${v}")`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`wants an http(s) URL (got "${v}")`);
  }
  return s;
}

/** A model id or a .gguf path. A leading dash would become a second flag. */
export function parseLlmModel(v) {
  const s = trim(v);
  if (!s || s.startsWith('-')) {
    throw new Error(`wants a model name or path (got "${v}")`);
  }
  return s;
}

/**
 * @param flags  parsed CLI flags, or a connect-body shaped object
 * @returns { url?, model? } — omitted keys stay absent so env can still fill them
 */
export function llmConfigFrom(flags = {}) {
  const url = trim(flags['llm-url'] || flags.llmUrl);
  const model = trim(flags['llm-model'] || flags.llmModel);
  const out = {};
  if (url) out.url = url;
  if (model) out.model = model;
  return out;
}

/**
 * Name the engine. A URL picks compatible. `--llm-path` with neither a name
 * nor a URL picks llama-server — that door is NAMED, so `'auto'` never
 * reaches it and `--llm-path` used to throw "no engine is configured"
 * even when `cofisample up llama` was the intended local path.
 */
export function llmEngineFrom(flags = {}) {
  if (flags.llm) return flags.llm;
  if (trim(flags['llm-url'] || flags.llmUrl)) return 'compatible';
  if (flags['llm-path']) return 'llama-server';
  return undefined;
}
