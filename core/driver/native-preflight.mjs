/**
 * Is this machine able to film a native application right now?
 *
 * doctor exists so a typo costs a second instead of a whole recording. The
 * native path needs it more than the browser path does, because its failures
 * are silent rather than loud: without the Accessibility grant every CGEvent
 * post is DROPPED and nothing says so, so the recorder runs happily for a
 * minute, the log reads "clicked View", and the video shows an app nobody
 * touched. Two takes were lost to that before it was understood.
 *
 * The probing is spawns; the judgement is here, over a plain object, so what
 * counts as a problem is testable without a window, a permission or a camera.
 */

import { spawnSync } from 'node:child_process';
import { ensureCursor, windowFrame } from './native-session.mjs';

/**
 * Which process is serving the bridge port.
 *
 * Removes HEROCAP_APP_PID from the common case. Requiring it meant looking a
 * pid up by hand before every run, and a stale one silently films whatever
 * process has since inherited that number — the port is already in the profile,
 * and whoever is listening on it IS the application.
 */
export function pidFromLsof(stdout) {
  const pids = new Set();
  for (const line of String(stdout || '').split('\n')) {
    // lsof -F would be tidier, but the plain format is what a person runs at a
    // prompt when checking this by hand, and matching it keeps the two the same.
    const m = line.match(/^\S+\s+(\d+)\s/);
    if (m) pids.add(Number(m[1]));
  }
  if (pids.size === 0) return null;
  if (pids.size > 1) {
    throw new Error(
      `imgui: ${pids.size} processes are listening on that port (${[...pids].join(', ')}). `
      + 'Filming the wrong one of two is silent and total, so pick one with '
      + 'HEROCAP_APP_PID or driver.pid');
  }
  return [...pids][0];
}

/**
 * The executable behind a pid, so the startup hint can be RUN.
 *
 * The first version of that hint said `HEROCAP_BRIDGE_PORT=7788 aigui`, and
 * `aigui` is on nobody's PATH — the one instruction doctor gives could not be
 * followed. Scaffolding has a live process in front of it, so the honest thing
 * is to ask that process what it is.
 */
export function commandFromPs(stdout) {
  const line = String(stdout || '').trim();
  return line || null;
}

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

/** Ask the OS which process holds a port. */
export function findPid(port) {
  const r = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' });
  if (r.status !== 0) return null;   // lsof exits 1 when nothing matches
  return pidFromLsof(r.stdout);
}

/**
 * Turn observations into problems, warnings and the lines doctor prints.
 *
 * A problem stops the run; a warning is said and carried on with. The split
 * matters: refusing a window that hangs off the edge of a display would be
 * herocap deciding how someone arranges their desktop, but saying nothing means
 * a silently cropped recording.
 */
export function nativeChecks(seen = {}, opts = {}) {
  const problems = [];
  const warnings = [];
  const lines = [];

  const port = opts.port ?? seen.port;
  if (seen.bridge?.reachable) {
    lines.push(`bridge       :${port ?? '?'} answering — ${seen.bridge.items} control(s)`);
    if (!seen.bridge.items) {
      problems.push(
        `the bridge on :${port} answered with no controls. An ImGui app submits no `
        + 'items while its window is minimised — bring it back on screen');
    }
  } else {
    lines.push(`bridge       :${port ?? '?'} NOT answering`);
    if (seen.running) {
      // The app is on screen and the bridge is still silent, which means it was
      // started without the variable. Saying "start the app" here sends someone
      // hunting for a crash that did not happen — and the bridge cannot be
      // switched on afterwards, so the fix is specifically a RESTART.
      problems.push(
        `${seen.running.command} is already running (pid ${seen.running.pid}) but nothing is `
        + `answering the bridge on :${port}. The bridge is inert unless the variable was set `
        + 'at startup, and it cannot be enabled on a running process. Quit it and restart:\n'
        + `         HEROCAP_BRIDGE_PORT=${port} ${seen.running.command}`);
    } else {
      problems.push(
        `nothing is answering the ImGui bridge on :${port} (${seen.bridge?.reason || 'no reason given'}). `
        + `Start the app with HEROCAP_BRIDGE_PORT=${port}`);
    }
  }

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
      + 'herocap films what is on screen — an unhidden, un-minimised window on '
      + 'the Space you are looking at is what it needs');
  }

  // The silent one, first among equals.
  lines.push(`cursor       ${seen.trusted ? 'Accessibility granted' : 'NOT trusted'}`);
  if (!seen.trusted) {
    problems.push(
      'this terminal is not trusted for Accessibility, so every synthetic click is '
      + 'dropped WITHOUT ERROR — the capture would film an app nobody touched. Grant it '
      + 'in System Settings > Privacy & Security > Accessibility');
  }

  lines.push(`screen       ${seen.screenRecording ? 'recording permitted' : 'NOT permitted'}`);
  if (!seen.screenRecording) {
    problems.push(
      'Screen Recording is not permitted for this terminal, so avfoundation delivers no '
      + 'frames and the capture hangs. Grant it in System Settings > Privacy & Security '
      + '> Screen Recording');
  }

  if (!seen.swiftc) {
    problems.push(
      'swiftc is not installed, so the cursor shim cannot be built: xcode-select --install');
  }

  return { problems, warnings, lines };
}

/**
 * Actually look at the machine.
 *
 * Every probe here is cheap and non-destructive — no window is moved, no click
 * is sent, nothing is kept. That is the deal doctor makes: it costs a second
 * and records nothing.
 */
export async function observe(config = {}) {
  const port = config.port || process.env.HEROCAP_BRIDGE_PORT;
  const seen = {
    port, trusted: false, screenRecording: false, swiftc: false,
    bridge: { reachable: false }, pid: null, window: null, discovered: false,
  };

  seen.swiftc = spawnSync('swiftc', ['--version'], { encoding: 'utf8' }).status === 0;

  try {
    const res = await fetch(`http://127.0.0.1:${port}/widgets`, { signal: AbortSignal.timeout(3000) });
    const payload = await res.json();
    seen.bridge = { reachable: true, items: (payload.items || []).length };
  } catch (err) {
    seen.bridge = { reachable: false, reason: err.message };
  }

  // Is the application on screen even though the bridge is silent? That is a
  // different problem with a different fix, and it is the common one.
  if (!seen.bridge.reachable && config.name) {
    const found = spawnSync('pgrep', ['-f', config.name], { encoding: 'utf8' });
    const first = (found.stdout || '').trim().split('\n').map(Number).filter(Boolean)[0];
    if (first) seen.running = { pid: first, command: executableOf(first) || config.name };
  }

  seen.pid = Number(config.pid || process.env.HEROCAP_APP_PID) || null;
  if (!seen.pid && port) {
    try {
      seen.pid = findPid(port);
      seen.discovered = !!seen.pid;
    } catch (err) {
      // Two processes on one port. Reported as its own problem rather than
      // swallowed — picking between them silently is the failure this guards.
      seen.pidProblem = err.message;
    }
  }

  if (seen.swiftc && seen.pid) {
    try {
      seen.window = windowFrame(seen.pid);
    } catch (err) {
      // Keep WHY. nativeChecks knows the pid, but only the shim knows whether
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
    } catch {
      seen.trusted = false;
    }
  }

  // Does avfoundation hand over a frame? One frame to a null muxer — the
  // cheapest question that distinguishes "permitted" from "will hang for 20s
  // in the middle of a capture".
  const shot = spawnSync('ffmpeg', ['-hide_banner', '-v', 'error', '-f', 'avfoundation',
    '-framerate', '30', '-i', String(config.display ?? 1), '-frames:v', '1', '-f', 'null', '-'],
  { encoding: 'utf8', timeout: 20000 });
  seen.screenRecording = shot.status === 0;

  return seen;
}

/** The display size, so a window hanging off the edge can be noticed. */
export function screenSize() {
  const r = spawnSync('osascript', ['-e',
    'tell application "Finder" to get bounds of window of desktop'], { encoding: 'utf8' });
  const nums = (r.stdout || '').split(',').map((n) => Number(n.trim()));
  return nums.length === 4 && nums.every(Number.isFinite)
    ? { w: nums[2], h: nums[3] } : null;
}
