// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Which explorer a tour uses.
 *
 * `exploreApp` needs a Chromium. Sending a native ImGui profile down that path
 * films a browser showing the bridge's JSON — a real video, of the wrong thing,
 * reported as a success. That is why this is a test and not a comment.
 *
 *   node --test ui/cli/tour-command.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { walkKindFor, walkBudget, walkFlagsFromProfile, tourName } from './tour-command.mjs';
import { DEFAULT_MAX_SCREENS } from '../../compute/explore/explore.mjs';

test('a tour with no driver flag is a browser tour, as it always was', () => {
  assert.equal(walkKindFor({ url: 'http://localhost:3000' }), 'browser');
});

test('--driver imgui tours through the bridge, never through Chromium', () => {
  assert.equal(walkKindFor({ url: 'http://127.0.0.1:7788/widgets', driver: 'imgui' }), 'native');
});

test('a recut of an imgui profile walks natively, even with no --driver on the flags', () => {
  // The web UI's Re-cut path sends --profile and --target, not --driver.
  // walkKindFor then defaulted to cdp and Chromium opened /widgets — connection
  // refused on a stale port, or a JSON dump if anything answered.
  const flags = walkFlagsFromProfile(
    { url: 'http://127.0.0.1:7788/widgets' },
    { driver: { name: 'imgui', port: 8765 }, video: { url: 'http://127.0.0.1:8765/widgets' } },
  );
  assert.equal(walkKindFor(flags), 'native');
  assert.equal(flags['bridge-port'], 8765);
});

test('an explicit --driver still beats the profile block', () => {
  const flags = walkFlagsFromProfile(
    { driver: 'cdp' },
    { driver: { name: 'imgui', port: 8765 } },
  );
  assert.equal(walkKindFor(flags), 'browser');
});

test('--driver cdp is honoured even when the url looks like a bridge', () => {
  // Explicit beats inferred. Someone pointing --driver cdp at a bridge port is
  // debugging the bridge's own JSON, and second-guessing them would make that
  // impossible.
  assert.equal(walkKindFor({ url: 'http://127.0.0.1:7788/widgets', driver: 'cdp' }), 'browser');
});

test('no --target still follows the flow — linger is not the default', () => {
  assert.deepEqual(walkBudget({}), { maxScreens: DEFAULT_MAX_SCREENS, deep: true });
});

test('--target lengthens the walk, not the holds — a 3-minute cut goes deeper', () => {
  const b = walkBudget({ target: '3:00' });
  assert.equal(b.maxScreens, 12);
  assert.equal(b.deep, true);
});

test('a short --target still follows the flow — discovery, not linger', () => {
  const b = walkBudget({ target: '45' });
  assert.equal(b.maxScreens, 4);
  assert.equal(b.deep, true);
});

test('an explicit --max-screens is an instruction, not a default to overwrite', () => {
  assert.equal(walkBudget({ target: '3:00', 'max-screens': 5 }).maxScreens, 5);
});

test('--no-deep keeps a long target from following the flow', () => {
  assert.equal(walkBudget({ target: '3:00', 'no-deep': true }).deep, false);
});

test('--deep false is the only way to stay at the front door', () => {
  assert.equal(walkBudget({ deep: false }).deep, false);
});

test('an unknown driver is refused by name, not silently toured as a browser', () => {
  // Falling back to cdp here would produce a video of the wrong application
  // from a typo, which is the failure this whole seam exists to prevent.
  assert.throws(() => walkKindFor({ url: 'http://x', driver: 'imgu' }), /imgu/);
});

test('a tour with neither --url nor --name names the missing flag, not "Invalid URL"', () => {
  // `new URL(undefined)` threw a bare TypeError that named neither the flag nor
  // the command — and --url is optional on purpose, so a native tour that
  // forgot --name hit it every time.
  assert.throws(() => tourName({}), /tour: --url is required for the browser driver/);
  assert.throws(() => tourName({ driver: 'imgui' }), /tour: --name is required for the imgui driver/);
});

test('a malformed --url is refused naming the flag', () => {
  assert.throws(() => tourName({ url: 'not a url' }), /tour: --url "not a url" is not a URL/);
});

test('--name wins, and a URL alone names the tour after its host', () => {
  assert.equal(tourName({ name: 'calc', driver: 'ax' }), 'calc');
  assert.equal(tourName({ url: 'http://my.app.local:3000/x' }), 'my-app-local');
});

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cutTour, parseRefuse } from './tour-command.mjs';

const probeOf = (name) => ({
  ready: '#root', landmarks: [{ selector: 'main', tag: 'main', text: name }],
  buttons: [], inputs: [], scrollables: [], copy: { title: name },
});
const WALK = {
  name: 'demo', kind: 'own-app', refuse: [], skipped: [], tail: [], lessons: [], help: null,
  screens: [
    { name: 'Home', kind: 'home', url: 'http://app.test/', probe: probeOf('Home'), digest: { title: 'Demo' } },
    { name: 'Reports', kind: 'goto', url: 'http://app.test/reports', steps: [], probe: probeOf('Reports'), digest: { title: 'Reports' } },
  ],
};

test('cutTour plans a video from a saved walk, with no browser', async () => {
  // The half of a tour that does not need the app running. --films calls it
  // once per film on one walk; --from-map calls it on a walk from disk.
  const out = await cutTour(WALK, {
    flags: { url: 'http://app.test/' }, log: () => {},
    learnedOpts: { dir: mkdtempSync(join(tmpdir(), 'cut-')) },
  });
  assert.equal(out.name, 'demo');
  assert.equal(out.beats[0].id, '01-open');
  assert.equal(out.beats.at(-1).id, '99-outro');
  assert.ok(out.beats.some((b) => b.chapter === 'Reports'), 'Reports is filmed');
  assert.equal(typeof out.analysis, 'string');
});

test('--refuse is parsed once, trimmed, empties dropped', () => {
  assert.deepEqual(parseRefuse({ refuse: ' Reindex all, ,Delete ' }), ['Reindex all', 'Delete']);
  assert.deepEqual(parseRefuse({}), []);
});

test('--from-map and --aim are refused without --films, not silently ignored', async () => {
  const { tourCommand } = await import('./tour-command.mjs');
  await assert.rejects(tourCommand({ flags: { url: 'http://app.test/', 'from-map': 'x.json' }, log: () => {} }),
    /--from-map and --aim only work with --films/);
  await assert.rejects(tourCommand({ flags: { url: 'http://app.test/', aim: 'Reports' }, log: () => {} }),
    /--from-map and --aim only work with --films/);
});
