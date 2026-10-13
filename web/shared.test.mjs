// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Network failures from the panel must name the drop, not "Failed to fetch".
 *
 *   node --test web/shared.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { networkError } from './shared.js';

test('a dropped fetch names the path and that the server closed', () => {
  const err = networkError('/api/connect', new TypeError('Failed to fetch'));
  assert.match(err.message, /\/api\/connect/);
  assert.match(err.message, /closed the connection/);
});
