/**
 * Advanced / doctor startup copy must follow beats.json's live URL.
 *
 *   node --test core/profile-startup.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alignStartup } from './profile.mjs';
import { scaffoldFor } from './driver/index.mjs';

test('a stale :7788 wait-line is rewritten to the beats.json widgets URL', () => {
  const steps = alignStartup(
    [
      'start aigui with the cofisample bridge enabled:  COFISAMPLE_BRIDGE_PORT=7788 /x/aigui',
      'wait for http://127.0.0.1:7788/widgets to answer',
    ],
    {
      video: { url: 'http://127.0.0.1:8765/widgets' },
      driver: { name: 'imgui', port: 8765 },
    },
  );
  assert.match(steps.join('\n'), /8765/);
  assert.doesNotMatch(steps.join('\n'), /7788/);
});

test('HEROCAP_BRIDGE_PORT in a hand-written step tracks the same port', () => {
  const steps = alignStartup(
    ['HEROCAP_BRIDGE_PORT=7788 /Users/caribou/aigui/build/aigui'],
    { video: { url: 'http://localhost:8765/widgets' }, driver: { port: 8765 } },
  );
  assert.equal(steps[0], 'HEROCAP_BRIDGE_PORT=8765 /Users/caribou/aigui/build/aigui');
});

test('imgui scaffold takes the port from the URL when driver.port is absent', () => {
  const steps = scaffoldFor('imgui').startupSteps(
    { name: 'imgui' },
    'aigui',
    'http://127.0.0.1:8765/widgets',
  );
  assert.match(steps.join('\n'), /8765/);
  assert.doesNotMatch(steps.join('\n'), /7788/);
});
