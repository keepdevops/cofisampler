// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The ImGui bridge half of native preflight — everything `native-preflight.mjs`
 * does NOT know: finding a pid by the port a bridge listens on, fetching
 * `/widgets` to see whether it is answering, and the diagnostics that mention
 * `COFISAMPLE_BRIDGE_PORT` by name.
 *
 * This is genuinely ImGui's: a driver with no bridge (ax, Task 6 onward) has
 * no port to probe and no `/widgets` to fetch, so telling it to set
 * `COFISAMPLE_BRIDGE_PORT` would be telling it to fix a problem it does not have.
 * `nativeChecks` here composes this module's bridge checks with
 * `native-preflight.mjs`'s machine checks so the combined report doctor
 * prints for an ImGui profile is exactly what it printed before the split.
 */

import { spawnSync } from 'node:child_process';
import { executableOf, observeMachine, machineReport } from './native-preflight.mjs';

/**
 * Which process is serving the bridge port.
 *
 * Removes COFISAMPLE_APP_PID from the common case. Requiring it meant looking a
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
      + 'COFISAMPLE_APP_PID or driver.pid');
  }
  return [...pids][0];
}

/** Ask the OS which process holds a port. */
export function findPid(port) {
  const r = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' });
  if (r.status !== 0) return null;   // lsof exits 1 when nothing matches
  return pidFromLsof(r.stdout);
}

/**
 * Actually look at the machine AND the bridge.
 *
 * Every probe here is cheap and non-destructive — no window is moved, no click
 * is sent, nothing is kept. That is the deal doctor makes: it costs a second
 * and records nothing.
 */
export async function observe(config = {}) {
  const port = config.port || process.env.COFISAMPLE_BRIDGE_PORT;
  const seen = { port, bridge: { reachable: false }, discovered: false };

  // No port means there is no bridge to ask and no pid to discover from it.
  // Fetching `http://127.0.0.1:undefined/widgets`, pgrep -f of a short profile
  // name, and ffmpeg avfoundation (whose spawnSync timeout does not actually
  // kill the capture) are how `doctor --driver imgui` on a fixture hung the
  // test suite. Doctor is supposed to cost a second; skip the machine until
  // there is something to film. checks() reports the missing port instead.
  if (!port) {
    seen.bridge = { reachable: false, reason: 'no port configured' };
    seen.probed = false;
    return seen;
  }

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

  let pid = Number(config.pid || process.env.COFISAMPLE_APP_PID) || null;
  if (!pid && port) {
    try {
      pid = findPid(port);
      seen.discovered = !!pid;
    } catch (err) {
      // Two processes on one port. Reported as its own problem rather than
      // swallowed — picking between them silently is the failure this guards.
      seen.pidProblem = err.message;
    }
  }

  // Machine-level facts (window, trust, screen recording, swiftc) are the same
  // question for any native driver, so they are asked once, over there.
  const machine = await observeMachine({ ...config, pid });
  Object.assign(seen, machine);

  return seen;
}

/**
 * Turn observations into problems, warnings and the lines doctor prints.
 *
 * The bridge half lives here; the machine half is `machineReport` in
 * `native-preflight.mjs`. Composing them — bridge lines first, machine lines
 * after — reproduces the single combined report doctor has always printed,
 * because that was already the order the two halves appeared in before the
 * split.
 */
export function nativeChecks(seen = {}, opts = {}) {
  const problems = [];
  const warnings = [];
  const lines = [];

  const port = opts.port ?? seen.port;
  if (seen.probed === false) {
    lines.push('bridge       no port configured');
    problems.push(
      'no ImGui bridge port is set. Put driver.port in the profile or pass --bridge-port');
    return { problems, warnings, lines };
  }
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
        + `         COFISAMPLE_BRIDGE_PORT=${port} ${seen.running.command}`);
    } else {
      problems.push(
        `nothing is answering the ImGui bridge on :${port} (${seen.bridge?.reason || 'no reason given'}). `
        + `Start the app with COFISAMPLE_BRIDGE_PORT=${port}`);
    }
  }

  const machine = machineReport(seen, opts);
  problems.push(...machine.problems);
  warnings.push(...machine.warnings);
  lines.push(...machine.lines);

  return { problems, warnings, lines };
}
