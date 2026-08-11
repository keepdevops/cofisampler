/**
 * Which explorer a tour uses.
 *
 * `exploreApp` needs a Chromium. Sending a native ImGui profile down that path
 * films a browser showing the bridge's JSON — a real video, of the wrong thing,
 * reported as a success. That is why this is a test and not a comment.
 *
 *   node --test core/tour-command.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { walkKindFor } from './tour-command.mjs';

test('a tour with no driver flag is a browser tour, as it always was', () => {
  assert.equal(walkKindFor({ url: 'http://localhost:3000' }), 'browser');
});

test('--driver imgui tours through the bridge, never through Chromium', () => {
  assert.equal(walkKindFor({ url: 'http://127.0.0.1:7788/widgets', driver: 'imgui' }), 'native');
});

test('--driver cdp is honoured even when the url looks like a bridge', () => {
  // Explicit beats inferred. Someone pointing --driver cdp at a bridge port is
  // debugging the bridge's own JSON, and second-guessing them would make that
  // impossible.
  assert.equal(walkKindFor({ url: 'http://127.0.0.1:7788/widgets', driver: 'cdp' }), 'browser');
});

test('an unknown driver is refused by name, not silently toured as a browser', () => {
  // Falling back to cdp here would produce a video of the wrong application
  // from a typo, which is the failure this whole seam exists to prevent.
  assert.throws(() => walkKindFor({ url: 'http://x', driver: 'imgu' }), /imgu/);
});
