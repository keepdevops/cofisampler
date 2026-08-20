/**
 * Everything that has to be true before a native capture is worth starting —
 * the machine-level half, true for any native driver, bridge or not.
 *
 * This is doctor's whole reason for existing, applied to the driver that needs
 * it most. The browser path fails fast and legibly: a wrong selector throws in
 * a second. The native path fails at a distance — a missing Accessibility grant
 * drops every CGEvent SILENTLY, so the recorder runs for a full minute, the log
 * says "clicked", and the video shows an app nobody touched. That cost two
 * takes before it was understood, and it is exactly the kind of failure a
 * one-second check should catch.
 *
 * Pure over plain inputs: the probing itself is a spawn, the JUDGEMENT is here.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { machineChecks, commandFromPs, commandFromLsof } from './native-preflight.mjs';

/* ── What doctor must refuse, with no bridge in the picture ──────────────── */

test('the machine checks say nothing about a bridge', () => {
  // The point of the split: a driver with no bridge must not be told to set
  // COFISAMPLE_BRIDGE_PORT. Before this, an AX user whose Accessibility grant was
  // missing got a paragraph about an ImGui bridge they do not have.
  const problems = machineChecks({
    trusted: false, screenRecording: false, swiftc: false, pid: null, window: null,
  });
  assert.ok(problems.length >= 3, `expected trust/recording/swiftc problems, got ${problems.length}`);
  for (const p of problems) {
    assert.ok(!/bridge|COFISAMPLE_BRIDGE_PORT|widgets/i.test(p),
      `machine-level check leaked a bridge concept: ${p}`);
  }
});

test('every machine problem names a fix, not just a fault', () => {
  // House rule. A missing Accessibility grant drops every click SILENTLY, so the
  // message has to say where to grant it.
  const problems = machineChecks({ trusted: false, screenRecording: false, swiftc: false });
  for (const p of problems) {
    assert.ok(/System Settings|xcode-select|install|grant/i.test(p),
      `problem states a fault with no fix: ${p}`);
  }
});

const ok = {
  trusted: true, screenRecording: true, swiftc: true, pid: 39310, window: { x: 0, y: 0, w: 1400, h: 900 },
};

test('a machine that cannot move the cursor is a problem, not a warning', () => {
  // The silent one. Without this the run "succeeds" and films an untouched app.
  const problems = machineChecks({ ...ok, trusted: false });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /Accessibility/);
  assert.match(problems[0], /System Settings/, 'the message has to name the fix');
});

test('a machine that cannot record the screen is a problem too', () => {
  const problems = machineChecks({ ...ok, screenRecording: false });
  assert.match(problems.join(), /Screen Recording/);
});

test('an app with no window on screen cannot be filmed', () => {
  const problems = machineChecks({ ...ok, window: null });
  assert.match(problems.join(), /window/i);
});

test('a healthy machine reports no problems at all', () => {
  const problems = machineChecks(ok, { screen: { w: 1728, h: 1117 } });
  assert.deepEqual(problems, []);
});

test('no swiftc means the cursor cannot be built, and says how to get it', () => {
  const problems = machineChecks({ ...ok, swiftc: false });
  assert.match(problems.join(), /xcode-select --install/);
});

/* ── Telling someone how to start the app again ───────────────────────────── */

test('the startup hint names the binary that was ACTUALLY running', () => {
  // The first version said `COFISAMPLE_BRIDGE_PORT=7788 aigui`, and `aigui` is not
  // on anyone's PATH — so the one instruction doctor gives could not be run.
  // The path is knowable: scaffolding probed a live process, so ask that process
  // what it is.
  assert.equal(commandFromPs('/Users/caribou/aigui/build/aigui\n'), '/Users/caribou/aigui/build/aigui');
});

test('a process that will not say what it is falls back to the profile name', () => {
  assert.equal(commandFromPs(''), null);
  assert.equal(commandFromPs('   \n'), null);
});

test('the command is absolute, or it only works from one directory', () => {
  // `ps -o comm=` reports argv[0] as invoked — "build-release/aigui" — which
  // fails from anywhere but ~/aigui. lsof knows the real path of the text
  // segment, which is the binary, wherever it was launched from.
  assert.equal(
    commandFromLsof('p50319\nftxt\nn/Users/caribou/aigui/build-release/aigui\n'),
    '/Users/caribou/aigui/build-release/aigui');
  assert.equal(commandFromLsof('p50319\nftxt\n'), null);
});
