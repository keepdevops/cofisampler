/**
 * Everything that has to be true before a native capture is worth starting.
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
import { pidFromLsof, nativeChecks, commandFromPs, commandFromLsof } from './native-preflight.mjs';

/* ── Finding the app without being told ───────────────────────────────────── */

test('the process to film is discovered from the port it is already serving', () => {
  // Requiring HEROCAP_APP_PID meant looking up a pid by hand before every run,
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

/* ── What doctor must refuse ──────────────────────────────────────────────── */

const ok = {
  trusted: true, screenRecording: true, swiftc: true,
  bridge: { reachable: true, items: 20 }, pid: 39310, window: { x: 0, y: 0, w: 1400, h: 900 },
};

test('a machine that cannot move the cursor is a problem, not a warning', () => {
  // The silent one. Without this the run "succeeds" and films an untouched app.
  const out = nativeChecks({ ...ok, trusted: false });
  assert.equal(out.problems.length, 1);
  assert.match(out.problems[0], /Accessibility/);
  assert.match(out.problems[0], /System Settings/, 'the message has to name the fix');
});

test('a machine that cannot record the screen is a problem too', () => {
  const out = nativeChecks({ ...ok, screenRecording: false });
  assert.match(out.problems.join(), /Screen Recording/);
});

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

test('an app with no window on screen cannot be filmed', () => {
  const out = nativeChecks({ ...ok, window: null });
  assert.match(out.problems.join(), /window/i);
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
  // refusing would be herocap deciding how someone arranges their desktop. But
  // it silently crops the recording, so it has to be said.
  const out = nativeChecks({ ...ok, window: { x: -505, y: 149, w: 1672, h: 1052 } }, { screen: { w: 1728, h: 1117 } });
  assert.equal(out.problems.length, 0);
  assert.match(out.warnings.join(), /off ?-?screen|cropped|edge/i);
});

test('no swiftc means the cursor cannot be built, and says how to get it', () => {
  const out = nativeChecks({ ...ok, swiftc: false });
  assert.match(out.problems.join(), /xcode-select --install/);
});

test('a healthy machine reports no problems at all', () => {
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

test('the startup hint names the binary that was ACTUALLY running', () => {
  // The first version said `HEROCAP_BRIDGE_PORT=7788 aigui`, and `aigui` is not
  // on anyone's PATH — so the one instruction doctor gives could not be run.
  // The path is knowable: scaffolding probed a live process, so ask that process
  // what it is.
  assert.equal(commandFromPs('/Users/caribou/aigui/build/aigui\n'), '/Users/caribou/aigui/build/aigui');
});

test('a process that will not say what it is falls back to the profile name', () => {
  assert.equal(commandFromPs(''), null);
  assert.equal(commandFromPs('   \n'), null);
});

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
  assert.match(said, /HEROCAP_BRIDGE_PORT=7788 \/Users\/caribou\/aigui\/build-release\/aigui/,
    'with the command that will actually work');
});

test('no bridge and nothing running keeps the simpler message', () => {
  const out = nativeChecks({ ...ok, bridge: { reachable: false }, pid: null, running: null }, { port: 7788 });
  assert.doesNotMatch(out.problems.join(), /restart/i);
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
