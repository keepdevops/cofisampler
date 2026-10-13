// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveLLM, anyLLM, modelOf, ENGINE_NAMES } from './index.mjs';
import { toObject, schemaHint, messageContent } from './http.mjs';
import * as compatible from './compatible.mjs';

const KEYS = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'COFISAMPLE_LLM_URL', 'COFISAMPLE_LLM_MODEL', 'COFISAMPLE_LLM_KEY'];

/** Run with a known-empty environment, so a real key cannot skew a test. */
function bare(fn) {
  const saved = {};
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  try { return fn(); } finally {
    for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v;
  }
}

test('a local engine is preferred over a cloud one', () => {
  // Someone running a model locally must not have their screens sent to a
  // vendor because a key happened to be exported.
  bare(() => {
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
    process.env.COFISAMPLE_LLM_URL = 'http://localhost:11434/v1';
    process.env.COFISAMPLE_LLM_MODEL = 'llama3.1';
    assert.equal(resolveLLM('auto').name, 'compatible');
  });
});

test('a cloud engine is used when there is no local one', () => {
  bare(() => {
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
    assert.equal(resolveLLM('auto').name, 'anthropic');
  });
});

test('naming an engine explicitly overrides the order', () => {
  bare(() => {
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
    process.env.COFISAMPLE_LLM_URL = 'http://localhost:11434/v1';
    process.env.COFISAMPLE_LLM_MODEL = 'llama3.1';
    assert.equal(resolveLLM('anthropic').name, 'anthropic');
  });
});

test('with nothing configured, the refusal names every way to fix it', () => {
  bare(() => {
    assert.equal(anyLLM(), false);
    try {
      resolveLLM('auto');
      assert.fail('should have thrown');
    } catch (err) {
      assert.match(err.message, /COFISAMPLE_LLM_URL/);
      assert.match(err.message, /ANTHROPIC_API_KEY/);
      assert.match(err.message, /OPENAI_API_KEY/);
    }
  });
});

test('a base URL without a model is not usable, and says which is missing', () => {
  bare(() => {
    process.env.COFISAMPLE_LLM_URL = 'http://localhost:11434/v1';
    assert.equal(compatible.available({}), false);
    assert.match(compatible.unavailableReason({}), /COFISAMPLE_LLM_MODEL/);
  });
});

test('config beats the environment, so a profile can pin its own engine', () => {
  bare(() => {
    assert.equal(compatible.available({ url: 'http://x/v1', model: 'm' }), true);
    assert.equal(modelOf(compatible, { model: 'phi3' }), 'phi3');
  });
});

test('an unknown engine names the ones that exist', () => {
  assert.throws(() => resolveLLM('gpt5000'), /unknown engine/);
  assert.deepEqual(ENGINE_NAMES, ['compatible', 'anthropic', 'openai']);
});

// ── named connectors: reachable by name, never by 'auto' ───────────────────

test('a named connector is reachable by --llm name without a URL or model flag', () => {
  bare(() => {
    assert.equal(resolveLLM('llama-server').name, 'llama-server');
  });
});

test("'auto' never picks a named connector — a baked-in default is not evidence it is running", () => {
  bare(() => {
    // Nothing at all configured: 'auto' must still give the current, complete
    // "no engine is configured" message, not silently try localhost:11434.
    try {
      resolveLLM('auto');
      assert.fail('should have thrown');
    } catch (err) {
      assert.match(err.message, /no engine is configured/);
      assert.doesNotMatch(err.message, /ollama/);
      assert.doesNotMatch(err.message, /llama-server/);
    }
  });
});

test('ollama requires a model name — it cannot guess which of several to use', () => {
  bare(() => {
    assert.throws(() => resolveLLM('ollama'), /COFISAMPLE_LLM_MODEL/);
    process.env.COFISAMPLE_LLM_MODEL = 'llama3.1';
    assert.equal(resolveLLM('ollama').name, 'ollama');
  });
});

test('matrix-safe requires an agent name — it cannot guess which one to use', () => {
  bare(() => {
    assert.throws(() => resolveLLM('matrix-safe'), /COFISAMPLE_MATRIX_SAFE_AGENT/);
    process.env.COFISAMPLE_LLM_MODEL = 'developer.json';
    assert.equal(resolveLLM('matrix-safe').name, 'matrix-safe');
  });
});

test('a profile may supply its own engine object', () => {
  const mine = { name: 'mine', complete: async () => ({ ok: true }) };
  const picked = resolveLLM('mine', {}, [mine]);
  assert.equal(picked.name, 'mine');
  // and passing the object directly works too
  assert.equal(resolveLLM(mine).name, 'mine');
});

test('a custom engine missing the contract is refused, not half-used', () => {
  assert.throws(() => resolveLLM({ name: 'broken' }), /needs "complete"/);
  assert.throws(() => resolveLLM('x', {}, [{ complete: async () => ({}) }]), /needs "name"/);
});

// ── getting an object out of a model that was not asked politely ───────────

test('plain JSON parses', () => {
  assert.deepEqual(toObject('{"a":1}', 'test'), { a: 1 });
});

test('multipart and reasoning-only replies still yield the text', () => {
  assert.equal(messageContent([{ type: 'text', text: '{"a":1}' }]), '{"a":1}');
  assert.equal(
    messageContent({ content: '', reasoning_content: '{"a":2}' }),
    '{"a":2}',
  );
  assert.equal(messageContent('{"a":3}'), '{"a":3}');
});

test('a fenced reply is recovered — small models love a code fence', () => {
  assert.deepEqual(toObject('```json\n{"a":1}\n```', 'test'), { a: 1 });
  assert.deepEqual(toObject('```\n{"a":2}\n```', 'test'), { a: 2 });
});

test('an object wrapped in prose is recovered', () => {
  assert.deepEqual(toObject('Sure! Here you go:\n{"a":3}\nHope that helps.', 'test'), { a: 3 });
});

test('genuinely broken output is reported, never guessed at', () => {
  assert.throws(() => toObject('{"a": ', 'test'), /was not JSON/);
  assert.throws(() => toObject('no json at all', 'test'), /was not JSON/);
  assert.throws(() => toObject('', 'test'), /empty/);
});

test('the schema is put in the prompt for engines with no schema mode', () => {
  const hint = schemaHint({ type: 'object' });
  assert.match(hint, /JSON only/);
  assert.match(hint, /"type":"object"/);
  assert.equal(schemaHint(null), '');
});
