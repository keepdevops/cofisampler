// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The ImGui bridge half of preflight: finding a pid by the port a bridge
 * listens on, and the combined report doctor prints for an ImGui profile —
 * bridge diagnostics composed with the machine-level checks from
 * `native-preflight.test.mjs`.
 *
 * Split out of `native-preflight.test.mjs` alongside `imgui-preflight.mjs`
 * itself: these tests are about the bridge, or about `nativeChecks` as the
 * combined function doctor actually calls, so they belong with the module
 * that now owns that combination.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pidFromLsof, nativeChecks, observe } from './imgui-preflight.mjs';

/* ── Finding the app without being told ───────────────────────────────────── */

test('the process to film is discovered from the port it is already serving', () => {
  // Requiring COFISAMPLE_APP_PID meant looking up a pid by hand before every run,
  // and a stale one films whatever inherited that number. The bridge port is
  // already in the profile, and whoever is listening on it IS the app.
  assert.equal(pidFromLsof('aigui   39310 caribou    6u  IPv4 ... TCP 127.0.0.1:7788 (LISTEN)\n'), 39310);
});

test('two processes on one port is refused rather than picked between', () => {
  // Filming the wrong one of two is silent and total: every beat runs, and the
  // video is of an application nobody asked for.
  const two = 'aigui 39310 x 6u IPv4 TCP 127.0.0.1:7788 (LISTEN)\n'
    + 'aigui 41000 x 6u IPv4 TCP 127.0.0.1:7788 (LISTEN)\n';
  assert.throws(() => pidFromLsof(two), /two|more than one|39310.*41000/i);
});

test('nothing listening is a clear answer, not a crash', () => {
  assert.equal(pidFromLsof(''), null);
  assert.equal(pidFromLsof('\n  \n'), null);
});

test('observe with no port does not touch the machine', async () => {
  // doctor --driver imgui on a fixture (and the registry-name test) has no
  // bridge port. The old path still fetched /widgets, pgrep'd the profile name
  // (matching almost everything when the name is "p"), and ran ffmpeg
  // avfoundation — which hangs this suite when Screen Recording is not granted.
  // No port means there is nothing to film; report that and stop.
  const prev = process.env.COFISAMPLE_BRIDGE_PORT;
  delete process.env.COFISAMPLE_BRIDGE_PORT;
  try {
    const t0 = Date.now();
    const seen = await observe({ name: 'p' });
    assert.ok(Date.now() - t0 < 1000, 'must not wait on fetch/ffmpeg/shim');
    assert.equal(seen.probed, false);
    assert.match(seen.bridge.reason, /no port/);
    const out = nativeChecks(seen);
    assert.match(out.problems.join(), /bridge-port|driver\.port/i);
    assert.doesNotMatch(out.problems.join(), /Accessibility|Screen Recording|swiftc/);
  } finally {
    if (prev !== undefined) process.env.COFISAMPLE_BRIDGE_PORT = prev;
  }
});

/* ── What doctor prints for an ImGui profile: bridge + machine, combined ─── */

const ok = {
  trusted: true, screenRecording: true, swiftc: true,
  bridge: { reachable: true, items: 20 }, pid: 39310, window: { x: 0, y: 0, w: 1400, h: 900 },
};

test('a bridge nobody is answering is named with the port', () => {
  const out = nativeChecks({ ...ok, bridge: { reachable: false, reason: 'connection refused' }, pid: null }, { port: 7788 });
  assert.match(out.problems.join(), /7788/);
});

test('a bridge answering with no controls is a problem, not an empty app', () => {
  // An empty widget list reads as "this app has nothing to film", which is
  // plausible and wrong — it usually means the window is minimised, so ImGui is
  // not submitting items.
  const out = nativeChecks({ ...ok, bridge: { reachable: true, items: 0 } });
  assert.match(out.problems.join(), /no controls|nothing to/i);
});

test('why the frame could not be read is repeated, not replaced by a guess', () => {
  // The shim knows what went wrong — a failed build, a denied AX call, no answer
  // at all. Swallowing it left doctor with one story to tell for every cause,
  // and it told that story about an app that was plainly not minimised.
  const out = nativeChecks({ ...ok, window: null, windowReason: 'AXUIElementCopyAttributeValue: -25204' });
  assert.match(out.problems.join(), /-25204/);
  assert.match(out.lines.join('\n'), /-25204/, 'the printed line has to carry it too');
});

test('a bridge reporting controls does NOT rule out minimised', () => {
  // Measured, against a real GLFW/ImGui app: minimised with ⌘M and hidden with
  // ⌘H, the bridge kept answering with all 36 controls. The render loop runs
  // while iconified and the bridge is served from it, so "items are arriving"
  // says nothing about where the window is.
  //
  // Doctor used to conclude the opposite and print "the app is submitting
  // controls, so it is NOT minimised" — steering someone away from the
  // one-second fix at the exact moment it was the answer. An inference that is
  // wrong is worse than no inference: it is read as a finding.
  const out = nativeChecks({
    ...ok, window: null, windowReason: 'the window is minimised', bridge: { reachable: true, items: 36 },
  });
  assert.match(out.problems.join(), /minimis/i, 'what the shim saw has to survive');
  assert.doesNotMatch(out.problems.join(), /NOT minimised/,
    'doctor must not contradict the shim on the strength of the bridge');
});

test('doctor names the window state the shim observed, never one it guessed', () => {
  // Hidden and minimised have different fixes (⌘H vs the Dock), and a window on
  // another Space has a third. One message for all three sent someone hunting.
  for (const [reason, want] of [
    ['the app is hidden (⌘H)', /hidden/i],
    ['the window is minimised', /minimis/i],
    ['the window is on another Space', /Space/i],
  ]) {
    const out = nativeChecks({ ...ok, window: null, windowReason: reason });
    assert.match(out.problems.join(), want, `"${reason}" reached the user`);
  }
});

test('with no reason from the shim, doctor states the fault without inventing a cause', () => {
  const out = nativeChecks({ ...ok, window: null, windowReason: null });
  assert.match(out.problems.join(), /window/i);
  assert.doesNotMatch(out.problems.join(), /NOT minimised/);
});

test('a window partly off screen is a WARNING, because the video is still usable', () => {
  // Not a refusal: plenty of people work with a window hanging off an edge, and
  // refusing would be cofisample deciding how someone arranges their desktop. But
  // it silently crops the recording, so it has to be said.
  const out = nativeChecks({ ...ok, window: { x: -505, y: 149, w: 1672, h: 1052 } }, { screen: { w: 1728, h: 1117 } });
  assert.equal(out.problems.length, 0);
  assert.match(out.warnings.join(), /off ?-?screen|cropped|edge/i);
});

test('a healthy machine with a healthy bridge reports no problems at all', () => {
  const out = nativeChecks(ok, { screen: { w: 1728, h: 1117 } });
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.warnings, []);
});

test('every line doctor prints says what was checked and how it went', () => {
  // A check that could not run must never look like a check that passed —
  // the fingerprint bug shipped green precisely because those two looked alike.
  const out = nativeChecks(ok, { port: 7788 });
  assert.ok(out.lines.length >= 4);
  for (const line of out.lines) assert.match(line, /\S/);
  assert.match(out.lines.join('\n'), /7788/);
  assert.match(out.lines.join('\n'), /39310/);
});

/* ── Telling someone how to start the app again ───────────────────────────── */

test('an app that IS running but has no bridge is told apart from one that is not running', () => {
  // The case that actually happened: aigui was running the whole time, from a
  // binary that contains the bridge — it had simply been started without the
  // environment variable, and the bridge cannot be switched on afterwards.
  // "nothing is answering, start the app" is true and unhelpful when the app is
  // visibly on screen; it sends someone looking for a crash that did not happen.
  const out = nativeChecks({
    ...ok,
    bridge: { reachable: false, reason: 'fetch failed' },
    pid: null,
    running: { pid: 50319, command: '/Users/caribou/aigui/build-release/aigui' },
  }, { port: 7788 });
  const said = out.problems.join('\n');
  assert.match(said, /50319/, 'name the process that is already running');
  assert.match(said, /restart|quit/i, 'and that it has to be restarted, not just started');
  assert.match(said, /COFISAMPLE_BRIDGE_PORT=7788 \/Users\/caribou\/aigui\/build-release\/aigui/,
    'with the command that will actually work');
});

test('no bridge and nothing running keeps the simpler message', () => {
  const out = nativeChecks({ ...ok, bridge: { reachable: false }, pid: null, running: null }, { port: 7788 });
  assert.doesNotMatch(out.problems.join(), /restart/i);
});
