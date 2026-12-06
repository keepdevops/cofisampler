// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Connect's LLM body: a live llama.cpp door is enough. Explore stays a
 * separate checkbox, never implied by finding a writer.
 *
 *   node --test web/connect.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { llmConnectBody } from './llm-fields.js';

test('Connect LLM on :8087 is llama-server and does not enable explore', () => {
  const body = llmConnectBody({ url: 'http://127.0.0.1:8087/v1' });
  assert.deepEqual(body, {
    llmUrl: 'http://127.0.0.1:8087/v1',
    llm: 'llama-server',
  });
  assert.equal('llmExplore' in body, false);
  assert.equal('llmPath' in body, false);
});
