// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * How CLI flags become the config the compatible engine already reads.
 *
 * The engine has always honoured config.url / config.model. Nothing in the CLI
 * or the UI used to pass them, so a llama-server sitting on :8092 was invisible
 * unless you exported COFISAMPLE_LLM_URL in the shell that started cofisample.
 *
 *   node --test compute/llm/config.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { llmConfigFrom, llmEngineFrom, parseLlmUrl, parseLlmModel } from './config.mjs';

test('empty flags are an empty config — env still owns the default path', () => {
  assert.deepEqual(llmConfigFrom({}), {});
  assert.equal(llmEngineFrom({}), undefined);
});

test('kebab flags become { url, model } the compatible engine already reads', () => {
  assert.deepEqual(llmConfigFrom({
    'llm-url': 'http://127.0.0.1:8092/v1',
    'llm-model': '/Users/Shared/llama/models/large/Qwen2.5-14B-Instruct-Q4_K_M.gguf',
  }), {
    url: 'http://127.0.0.1:8092/v1',
    model: '/Users/Shared/llama/models/large/Qwen2.5-14B-Instruct-Q4_K_M.gguf',
  });
});

test('camelCase body keys from the web UI land the same way', () => {
  assert.deepEqual(llmConfigFrom({
    llmUrl: 'http://127.0.0.1:8092/v1',
    llmModel: 'qwen2.5',
  }), { url: 'http://127.0.0.1:8092/v1', model: 'qwen2.5' });
});

test('whitespace-only values are absent, not a blank URL the engine would POST to', () => {
  assert.deepEqual(llmConfigFrom({ 'llm-url': '  ', 'llm-model': '\t' }), {});
});

test('a URL without --llm picks the compatible engine, so env is not required', () => {
  assert.equal(llmEngineFrom({ 'llm-url': 'http://127.0.0.1:8092/v1' }), 'compatible');
  assert.equal(llmEngineFrom({ llm: 'anthropic', 'llm-url': 'http://127.0.0.1:8092/v1' }), 'anthropic');
});

test('--llm-path with no engine named uses llama-server, not auto', () => {
  assert.equal(llmEngineFrom({ 'llm-path': true }), 'llama-server');
  assert.equal(llmEngineFrom({ 'llm-path': true, llm: 'ollama' }), 'ollama');
  assert.equal(llmEngineFrom({ 'llm-path': true, 'llm-url': 'http://127.0.0.1:9001/v1' }), 'compatible');
});

test('an http(s) URL is accepted, including a path and a port', () => {
  assert.equal(parseLlmUrl('http://127.0.0.1:8092/v1'), 'http://127.0.0.1:8092/v1');
  assert.equal(parseLlmUrl('https://api.groq.com/openai/v1'), 'https://api.groq.com/openai/v1');
});

test('a URL that could be argv, a file, or a script is refused', () => {
  assert.throws(() => parseLlmUrl('--profile'), /http\(s\) URL/);
  assert.throws(() => parseLlmUrl('javascript:alert(1)'), /http\(s\) URL/);
  assert.throws(() => parseLlmUrl('file:///etc/passwd'), /http\(s\) URL/);
  assert.throws(() => parseLlmUrl('not a url'), /http\(s\) URL/);
});

test('a model may be a name or a filesystem path; a flag-shaped value is not', () => {
  assert.equal(parseLlmModel('llama3.1'), 'llama3.1');
  assert.equal(
    parseLlmModel('/Users/Shared/llama/models/large/Qwen2.5-14B-Instruct-Q4_K_M.gguf'),
    '/Users/Shared/llama/models/large/Qwen2.5-14B-Instruct-Q4_K_M.gguf',
  );
  assert.throws(() => parseLlmModel('--profile'), /model name or path/);
  assert.throws(() => parseLlmModel(''), /model name or path/);
});
