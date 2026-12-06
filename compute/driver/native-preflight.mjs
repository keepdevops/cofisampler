// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Is this machine able to film a native application right now — the parts
 * true for ANY native driver, bridge or not.
 *
 * doctor exists so a typo costs a second instead of a whole recording. The
 * native path needs it more than the browser path does, because its failures
 * are silent rather than loud: without the Accessibility grant every CGEvent
 * post is DROPPED and nothing says so, so the recorder runs happily for a
 * minute, the log reads "clicked View", and the video shows an app nobody
 * touched. Two takes were lost to that before it was understood.
 *
 * Everything here is machine-level: does the process have an on-screen
 * window, is this terminal trusted for Accessibility and Screen Recording, is
 * the cursor shim buildable. None of it knows what a "bridge" is — that is
 * ImGui's own way of finding a pid and reading its controls, and it lives in
 * `imgui-preflight.mjs`, which imports the pieces below and composes them
 * with its bridge-specific checks so `nativeChecks` there prints the same
 * combined report doctor always has.
 *
 * The probing is spawns; the judgement is here, over a plain object, so what
 * counts as a problem is testable without a window, a permission or a camera.
 */

import { spawnSync } from 'node:child_process';
import { ensureCursor, windowFrame } from './native-session.mjs';

/**
 * The ABSOLUTE path of a pid's binary, from lsof's text-segment entry.
 *
 * `ps -o comm=` reports argv[0] as it was invoked, so an app started as
 * `build-release/aigui` is reported that way and the instruction only works
 * from one directory — which is no better than the bare name it replaced.
 */
export function commandFromLsof(stdout) {
  for (const line of String(stdout || '').split('\n')) {
    if (line.startsWith('n/')) return line.slice(1);
  }
  return null;
}

/**
 * The startup command as reported by `ps`, so the startup hint can be RUN.
 *
 * The first version of that hint said `COFISAMPLE_BRIDGE_PORT=7788 aigui`, and
 * `aigui` is on nobody's PATH — the one instruction doctor gives could not be
 * followed. Scaffolding has a live process in front of it, so the honest thing
 * is to ask that process what it is.
 */
export function commandFromPs(stdout) {
  const line = String(stdout || '').trim();
  return line || null;
}

/** What binary a pid is running, absolute where possible. */
export function executableOf(pid) {
  const byLsof = spawnSync('lsof', ['-p', String(pid), '-a', '-d', 'txt', '-Fn'], { encoding: 'utf8' });
  const abs = byLsof.status === 0 ? commandFromLsof(byLsof.stdout) : null;
  if (abs) return abs;
  // Fall back rather than fail: a relative command is still more useful than
  // the bare profile name this replaced.
  const r = spawnSync('ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8' });
  return r.status === 0 ? commandFromPs(r.stdout) : null;
}

/** Finder osascript with no timeout is how doctor / Check setup froze. */
export const SCREEN_SIZE_MS = 2500;

/** One-frame avfoundation probe. A hang here used to look like a TCC denial. */
export const SCREEN_PROBE_MS = 20000;

/**
 * Who macOS TCC actually keys Screen Recording / Accessibility against —
 * this Node binary, and the .app bundle it lives in when Cursor (or similar)
 * spawned the doctor, not "this terminal".
 */
export function recordingGrantee(execPath = process.execPath) {
  const bin = String(execPath);
  const m = bin.match(/\/([^/]+\.app)\//);
  return m ? `${bin} (${m[1]})` : bin;
}

/**
 * A killed/hung ffmpeg probe is `status !== 0` the same way a TCC denial is.
 * Doctor must not tell someone to grant Screen Recording when they already did
 * and the probe just never returned.
 */
export function interpretScreenProbe(shot = {}) {
  if (shot.status === 0) return { screenRecording: true, screenProbe: 'ok' };
  const timedOut = shot.error?.code === 'ETIMEDOUT' || shot.signal === 'SIGKILL';
  if (timedOut) return { screenRecording: false, screenProbe: 'timeout' };
  return { screenRecording: false, screenProbe: 'denied' };
}

/** The display size, so a window hanging off the edge can be noticed. */
export function screenSize({ spawn = spawnSync } = {}) {
  // The cursor shim reads NSScreen. Finder's osascript activates Finder, and
  // Stage Manager then puts the app being filmed in the sidebar — the same
  // failure as clicking the cofisample tab at :4180.
  if (spawn === spawnSync) {
    try {
      const bin = ensureCursor(() => {});
      const r = spawnSync(bin, ['screensize'], {
        encoding: 'utf8', timeout: SCREEN_SIZE_MS, killSignal: 'SIGKILL',
      });
      const j = JSON.parse(String(r.stdout || '').trim());
      if (Number.isFinite(j.w) && Number.isFinite(j.h) && j.w > 0) {
        return { w: j.w, h: j.h };
      }
    } catch { /* osascript fallback below */ }
  }
  const r = spawn('osascript', ['-e',
    'tell application "Finder" to get bounds of window of desktop'],
  { encoding: 'utf8', timeout: SCREEN_SIZE_MS, killSignal: 'SIGKILL' });
  const nums = (r.stdout || '').split(',').map((n) => Number(n.trim()));
  return nums.length === 4 && nums.every(Number.isFinite)
    ? { w: nums[2], h: nums[3] } : null;
}

/**
 * Actually look at the machine — no bridge, no port, just the OS-level facts
 * any native driver needs: a pid, whether it has an on-screen window, and
 * whether this terminal is allowed to move a cursor and record a screen.
 *
 * `config.pid` is a given, not discovered here — resolving one from a bridge
 * port is `imgui-preflight.mjs`'s job, and a future ax driver will have its
 * own way of finding a pid too (Task 6). Falling back to COFISAMPLE_APP_PID
 * stays here because that variable is generic: it removes the same "look the
 * pid up by hand" step for any native driver, not only one with a bridge.
 *
 * Every probe here is cheap and non-destructive — no window is moved, no click
 * is sent, nothing is kept. That is the deal doctor makes: it costs a second
 * and records nothing.
 */
export async function observeMachine(config = {}) {
  const seen = {
    trusted: false, screenRecording: false, swiftc: false, pid: null, window: null,
  };

  seen.swiftc = spawnSync('swiftc', ['--version'], { encoding: 'utf8' }).status === 0;

  seen.pid = Number(config.pid || process.env.COFISAMPLE_APP_PID) || null;

  if (seen.swiftc && seen.pid) {
    try {
      seen.window = windowFrame(seen.pid);
    } catch (err) {
      // Keep WHY. machineReport knows the pid, but only the shim knows whether
      // the frame was unreadable because the window is minimised, because the
      // AX call was denied, or because the shim never answered — and those have
      // three different fixes.
      seen.window = null;
      seen.windowReason = err.detail || err.message;
    }
  }

  // `trusted` needs no grant to ASK, which matters: a machine missing the grant
  // should still be told everything else that is wrong, not stop at the first.
  if (seen.swiftc) {
    try {
      const out = spawnSync(ensureCursor(() => {}), ['trusted'], { encoding: 'utf8' });
      seen.trusted = out.stdout.trim() === 'yes';
    } catch (err) {
      // Not silent: a failed trust probe still has to leave `trusted: false`
      // so doctor reports it, but swallowing the reason would hide why the
      // probe itself couldn't run (a build failure looks different from a
      // denied AX call, and both end up here).
      console.error('native-preflight: could not query Accessibility trust', err.message || err);
      seen.trusted = false;
    }
  }

  // Does avfoundation hand over a frame? One frame to a null muxer — the
  // cheapest question that distinguishes "permitted" from "will hang for 20s
  // in the middle of a capture".
  const shot = spawnSync('ffmpeg', ['-hide_banner', '-v', 'error', '-f', 'avfoundation',
    '-framerate', '30', '-i', String(config.display ?? 1), '-frames:v', '1', '-f', 'null', '-'],
  { encoding: 'utf8', timeout: SCREEN_PROBE_MS, killSignal: 'SIGKILL' });
  Object.assign(seen, interpretScreenProbe(shot));

  return seen;
}

/**
 * Turn a machine-level observation into problems, warnings and the lines
 * doctor prints — the part of `nativeChecks` that has nothing to do with a
 * bridge. `imgui-preflight.mjs`'s `nativeChecks` prepends its own bridge
 * lines/problems and appends this report, so the combined output doctor
 * prints for an ImGui profile is unchanged by the split.
 *
 * A problem stops the run; a warning is said and carried on with. The split
 * matters: refusing a window that hangs off the edge of a display would be
 * cofisample deciding how someone arranges their desktop, but saying nothing means
 * a silently cropped recording.
 */
export function machineReport(seen = {}, opts = {}) {
  const problems = [];
  const warnings = [];
  const lines = [];

  lines.push(seen.pid
    ? `process      pid ${seen.pid}${seen.discovered ? ' (found by port)' : ''}`
    : 'process      NOT found');

  if (seen.window) {
    const { x, y, w, h } = seen.window;
    lines.push(`window       ${w}x${h} at ${x},${y}`);
    const screen = opts.screen;
    if (screen && (x < 0 || y < 0 || x + w > screen.w || y + h > screen.h)) {
      warnings.push(
        `the window hangs off the edge of the display (${w}x${h} at ${x},${y}, screen `
        + `${screen.w}x${screen.h}) — the recording will be cropped to what is on screen`);
    }
  } else if (seen.pid) {
    lines.push(`window       NONE readable${seen.windowReason ? ` — ${seen.windowReason}` : ''}`);
    // Only the shim can see WHERE the window is, so only the shim gets to say.
    //
    // Doctor used to infer it from the bridge: an ImGui app that is minimised
    // was assumed to submit no items, so items arriving "proved" the window was
    // on screen. Measured against a real GLFW/ImGui app, that is false — the
    // render loop runs while iconified AND while hidden, and the bridge is
    // served from it, so all 36 controls kept arriving in both states. Doctor
    // therefore printed "the app is submitting controls, so it is NOT
    // minimised" over an app that was exactly that, and the reader went looking
    // for a broken frame call instead of pressing ⌘M's opposite.
    //
    // A confident wrong answer costs more than no answer: it is read as a
    // finding and it closes off the right search. So the reason is repeated and
    // nothing is added to it.
    problems.push(
      `could not read a window frame for pid ${seen.pid}`
      + (seen.windowReason ? `: ${seen.windowReason}. ` : '. ')
      + 'cofisample films what is on screen — an unhidden, un-minimised window on '
      + 'the Space you are looking at is what it needs');
  }

  // The silent one, first among equals.
  const who = recordingGrantee();
  lines.push(`cursor       ${seen.trusted ? 'Accessibility granted' : 'NOT trusted'}`);
  if (!seen.trusted) {
    problems.push(
      `${who} is not trusted for Accessibility, so every synthetic click is `
      + 'dropped WITHOUT ERROR — the capture would film an app nobody touched. Grant it '
      + 'in System Settings > Privacy & Security > Accessibility');
  }

  lines.push(`screen       ${
    seen.screenRecording ? 'recording permitted'
      : seen.screenProbe === 'timeout' ? 'probe TIMED OUT'
        : 'NOT permitted'
  }`);
  if (!seen.screenRecording) {
    if (seen.screenProbe === 'timeout') {
      problems.push(
        `ffmpeg's 1-frame avfoundation probe timed out after ${SCREEN_PROBE_MS / 1000}s `
        + '(killed — not a Screen Recording denial). Re-run Check setup; if it keeps hanging, '
        + 'ffmpeg is stuck on the capture device');
    } else {
      problems.push(
        `Screen Recording is not permitted for ${who}, so avfoundation delivers no `
        + 'frames and the capture hangs. Grant it in System Settings > Privacy & Security '
        + '> Screen Recording (the host app that launched this node, not only Terminal)');
    }
  }

  if (!seen.swiftc) {
    problems.push(
      'swiftc is not installed, so the cursor shim cannot be built: xcode-select --install');
  }

  return { problems, warnings, lines };
}

/**
 * Just the problems, for a driver or a test that only needs to know what
 * stops the run — not the lines doctor prints alongside them.
 */
export function machineChecks(seen = {}, opts = {}) {
  return machineReport(seen, opts).problems;
}
