// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The LLM seam — one place that knows how to ask a model a question.
 *
 * Before this, "the LLM" meant a hardwired if/else inside the dialogue writer:
 * an Anthropic key or an OpenAI key, and nothing else could be plugged in. That
 * is the wrong shape for a tool whose whole design is that everything
 * app-specific lives behind a contract — and especially wrong for anyone running
 * models locally, who has no API key to offer and does not want one.
 *
 * So an engine is a module with five exports, exactly like a TTS provider:
 *
 *   name                       identifier used by --llm
 *   available(config)          boolean, checked at call time
 *   unavailableReason(config)  a sentence naming the fix
 *   complete({ system, prompt, schema, maxTokens, config }) → Promise<object>
 *   DEFAULT_MODEL              what it uses when the config names none
 *
 * `complete` returns a PARSED OBJECT, not text. Every engine is responsible for
 * getting JSON back by whatever means it supports — a strict schema where the
 * vendor has one, a json mode plus the schema in the prompt where it does not —
 * so callers never write a parser and never see a vendor's response shape.
 *
 * ── Adding an engine ──────────────────────────────────────────────────────
 *
 * Three ways, in ascending order of effort:
 *
 *   1. It speaks the OpenAI chat API (vLLM, LM Studio, LiteLLM, Groq,
 *      Together, Azure, OpenRouter…) — nothing to write:
 *          export COFISAMPLE_LLM_URL=http://localhost:11434/v1
 *          export COFISAMPLE_LLM_MODEL=llama3.1
 *   2. It speaks something else — a profile supplies its own engine object,
 *      the same way it supplies custom actions:
 *          llm: { name: 'mine', available: () => true, complete: async (o) => ({…}) }
 *   3. It deserves to ship with cofisample — add a module and list it below,
 *      in ENGINES if a bare COFISAMPLE_LLM_URL/KEY should reach it, or in
 *      NAMED_ENGINES (see that constant's own comment) if it has a
 *      well-known default door instead.
 */

import * as anthropic from './anthropic.mjs';
import * as openai from './openai.mjs';
import * as compatible from './compatible.mjs';
import * as ollama from './ollama.mjs';
import * as llamaServer from './llama-server.mjs';
import * as matrixSafe from './matrix-safe.mjs';

/**
 * Order matters: 'auto' takes the first available.
 *
 * `compatible` is FIRST on purpose. Pointing COFISAMPLE_LLM_URL at a local engine
 * is an explicit, deliberate act — nobody sets it by accident — whereas an
 * ANTHROPIC_API_KEY is commonly just present in a shell. Someone running a
 * model on their own machine should not silently have their pages sent to a
 * vendor because a key happened to be exported.
 */
export const ENGINES = [compatible, anthropic, openai];

/**
 * Engines with a well-known default door (Ollama's :11434, a llama-server
 * `cofisample up llama` just started, matrix-safe's :8765) — reachable only
 * by naming them explicitly (--llm ollama), never by 'auto'.
 *
 * A baked-in default URL is not evidence a server is actually listening the
 * way ENGINES' explicit config is: putting these in the pool 'auto' walks
 * would mean a fresh clone with nothing configured gets a doomed connection
 * attempt to localhost:11434 instead of today's "no engine is configured,
 * here is every fix" message. So the two pools stay separate.
 */
export const NAMED_ENGINES = [ollama, llamaServer, matrixSafe];

export const ENGINE_NAMES = ENGINES.map((e) => e.name);
export const NAMED_ENGINE_NAMES = NAMED_ENGINES.map((e) => e.name);

/** A custom engine is only usable if it actually implements the contract. */
function assertEngine(engine) {
  for (const key of ['name', 'complete']) {
    if (!engine?.[key]) {
      throw new Error(
        `llm: a custom engine needs "${key}". It must export { name, available, `
        + 'unavailableReason, complete } — see compute/llm/index.mjs');
    }
  }
  return {
    available: () => true,
    unavailableReason: () => 'custom engine',
    DEFAULT_MODEL: null,
    ...engine,
  };
}

/**
 * Pick an engine.
 *
 * @param requested  an engine name, 'auto'/null to choose by availability, or
 *                   an engine OBJECT supplied by a profile
 * @param config     the profile's `llm` block; engines read url/model/key here
 * @param extra      additional engines to consider, e.g. a profile's own
 * @throws naming the fix. Never falls back silently: being handed a local
 *         model's output when a cloud one was asked for — or the reverse —
 *         changes both the quality and the privacy of the result.
 */
export function resolveLLM(requested, config = {}, extra = []) {
  const custom = extra.map(assertEngine);
  const autoPool = [...custom, ...ENGINES];
  const all = [...autoPool, ...NAMED_ENGINES];

  // A profile may hand over an engine object rather than name one.
  if (requested && typeof requested === 'object') return assertEngine(requested);

  const want = requested && requested !== 'auto' ? String(requested) : null;

  if (want) {
    const chosen = all.find((e) => e.name === want);
    if (!chosen) {
      throw new Error(
        `llm: unknown engine "${want}". One of: ${all.map((e) => e.name).join(', ')}, auto`);
    }
    if (!chosen.available(config)) {
      throw new Error(`llm: engine "${want}" is not usable here — ${chosen.unavailableReason(config)}`);
    }
    return chosen;
  }

  // 'auto' only ever walks ENGINES — a NAMED_ENGINES default door is not
  // evidence it is running, so it must never be reached implicitly.
  const found = autoPool.find((e) => e.available(config));
  if (found) return found;

  throw new Error(
    'llm: no engine is configured. Any ONE of these is enough:\n'
    + autoPool.map((e) => `  ${e.name}: ${e.unavailableReason(config)}`).join('\n'));
}

/** Is any engine usable at all? Callers use this to offer an offline path. */
export function anyLLM(config = {}, extra = []) {
  try {
    resolveLLM('auto', config, extra);
    return true;
  } catch {
    return false;
  }
}

/**
 * Which model an engine will actually use.
 *
 * Reported rather than assumed: "the LLM decided to click Deploy" is a very
 * different sentence depending on whether the LLM was Claude or a 3B model
 * someone is running on a laptop.
 */
export function modelOf(engine, config = {}) {
  return config.model || process.env.COFISAMPLE_LLM_MODEL || engine.DEFAULT_MODEL || 'default';
}
