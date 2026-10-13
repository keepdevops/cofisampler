// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The macOS accessibility driver — cofisample looking at a native app that never
 * agreed to be filmed.
 *
 * The ImGui driver needs the application to vendor cofisample_bridge.cpp. This one
 * needs nothing from the app at all, because macOS already publishes a widget
 * tree for every process. What it gives up in exchange is precision: AX reports
 * the whole tree including things that are not on screen, so ax-map.mjs filters
 * hard and proves every selector unique.
 *
 * Measured before it was written: a Dear ImGui window exposes NO widgets to AX
 * (143 nodes for aigui, of which 0 are operable controls — the rest are stock
 * menu items and title-bar chrome). This driver cannot replace the bridge; it
 * reaches the applications the bridge cannot.
 */

import { probeFromTree } from './ax-map.mjs';
import { treeOf, pidsFor, revealFor } from './ax-walk.mjs';
import { recordNative } from './native-capture.mjs';
import { nativeAct } from './native-act.mjs';

export const name = 'ax';
export const kind = 'native';

/**
 * How this driver is toured.
 *
 * A thunk rather than a static import, so `fit` — which must keep working with
 * no app running and no swiftc — never pulls in the shim just by loading the
 * registry. Owned by the driver so tour-command.mjs never names one; the
 * alternative was a `=== 'ax'` comparison, which the registry test forbids for
 * the same reason the refusal list lives in one module.
 */
export const surface = () => import('./ax-surface.mjs');

export function available(config = {}) {
  // Only "is a target named". Whether the app is running is a question probe()
  // answers with a real error — see the comment on imgui's available().
  return !!(config.bundleId || config.pid || process.env.COFISAMPLE_APP_PID);
}

export function unavailableReason() {
  return 'no application named. Set driver.bundleId (e.g. com.apple.TextEdit) '
    + 'in the profile, or driver.pid / COFISAMPLE_APP_PID for an app with no bundle';
}

/**
 * Is a pid alive?
 *
 * `process.kill(pid, 0)` sends no signal at all — it only asks the kernel
 * whether the pid exists — so this is cheap and needs no dependency. ESRCH
 * means gone; EPERM means it exists but is owned by someone else, which still
 * answers "exists". Anything else is a genuinely unexpected error and is
 * rethrown rather than folded into "dead": swallowing it would report the same
 * wrong diagnosis this function exists to prevent, just from a different cause.
 */
function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if (err.code === 'ESRCH') return false;
    if (err.code === 'EPERM') return true;
    throw err;
  }
}

/**
 * Which process to film.
 *
 * A pid changes every launch and a stale one silently films whatever process has
 * since inherited that number — the reasoning that made findPid derive the pid
 * from the bridge port rather than ask for one. So bundleId is the normal case
 * and pid is the override, and which was used is reported.
 *
 * An explicit pid is checked for liveness HERE, before anything else touches
 * it. Left unchecked, a dead pid reaches treeOf(), which gets back one
 * nearly-empty node from AX and used to be diagnosed as "opaque to
 * accessibility" — every word of that wrong for a process that was simply not
 * running. Checking here also catches the worse case: a stale pid RECYCLED by
 * an unrelated process, which liveness alone cannot distinguish from the
 * original app but at least means something is there to probe rather than a
 * false "opaque" verdict.
 *
 * The bundleId → pid lookup goes through pidsFor() in ax-walk.mjs, which asks
 * the shim's `pidfor` one-shot rather than shelling out to `osascript … System
 * Events` — see ax-walk.mjs's comment for why (no Automation prompt, no ~200ms
 * subprocess, measured).
 */
export function resolveTarget(config = {}) {
  const explicit = config.pid != null && config.pid !== '';
  const pid = Number(config.pid || process.env.COFISAMPLE_APP_PID) || null;
  if (pid) {
    if (!isAlive(pid)) {
      // Named explicitly, because a stale COFISAMPLE_APP_PID left in a shell
      // profile is invisible until something points at it — the wrong pid
      // looks exactly like the right one until it is used.
      const source = explicit ? 'driver.pid' : 'COFISAMPLE_APP_PID';
      throw new Error(
        `ax: pid ${pid} (from ${source}) is not running, so there is nothing to probe. `
        + 'A pid changes every launch — start the app and pass its current pid, '
        + 'or use driver.bundleId so it is found automatically.');
    }
    return { pid, from: 'pid' };
  }
  if (!config.bundleId) return { pid: null, from: 'none' };

  const pids = pidsFor(config.bundleId, config);
  if (pids.length > 1) {
    // Refused, not guessed. Filming the wrong one of two is silent and total —
    // the same refusal pidFromLsof makes about two listeners on a port.
    throw new Error(
      `ax: ${pids.length} processes are running ${config.bundleId} (${pids.join(', ')}). `
      + 'Pick one with driver.pid or COFISAMPLE_APP_PID');
  }
  return { pid: pids[0] || null, from: 'bundleId' };
}

export async function probe(target, opts = {}) {
  const config = opts.config || {};
  const { pid, from } = resolveTarget({ ...config, pid: config.pid ?? target });
  if (!pid) {
    throw new Error(
      `ax: ${config.bundleId || 'that application'} is not running, so there is nothing to `
      + 'probe. cofisample films a live UI — start it and leave its window on screen.');
  }

  const payload = treeOf(pid, opts);
  const found = probeFromTree(payload, opts);

  // The aigui result, turned into a message. A tour that simply found nothing
  // would blame the application.
  const controls = ['buttons', 'checkboxes', 'tabs', 'inputs', 'radios', 'selects']
    .reduce((n, k) => n + found[k].length, 0);
  if (controls === 0) {
    // payload.app can be empty — NSRunningApplication reports no name for some
    // processes — and an interpolated empty string left "ax:  publishes" with
    // a hole in the sentence where the target's identity should be.
    const appName = payload.app || config.bundleId || `pid ${pid}`;
    throw new Error(
      `ax: ${appName} publishes ${payload.nodes.length} accessibility elements and not one `
      + 'operable control.\n'
      + '  An app that draws its own widgets (Dear ImGui, a game engine, a canvas) is opaque to '
      + 'accessibility — use --driver imgui with a bridge.\n'
      + '  An Electron app hides its tree until AXManualAccessibility is set.');
  }

  (opts.log || (() => {}))(
    `  probed ${payload.app} (pid ${pid}, by ${from}) — ${found.buttons.length} buttons, `
    + `${found.radios.length} radios, ${found.selects.length} selects, ${found.tabs.length} tabs`);
  return found;
}

/**
 * Drive one beat.
 *
 * Delegated, same as imgui.mjs: the logic (re-probe, aim, raise, click, type,
 * verify by diff) is driver-blind — see native-act.mjs.
 */
export const act = nativeAct;

/**
 * Film the whole beat list.
 *
 * Delegated, same as act(): the calibration marker, the popup sweep, the
 * per-beat loop and the failure contract are identical for any native driver
 * and subtle enough that a second copy would drift. Only the three things this
 * driver alone can answer are passed in — see native-capture.mjs.
 */
export function record(profile, opts = {}) {
  return recordNative(profile, opts, {
    name: 'ax',
    resolvePid: (config) => {
      const { pid, from } = resolveTarget(config);
      if (!pid) {
        throw new Error(
          `ax: ${config.bundleId || 'that application'} is not running, so there is no process `
          + 'to film. Start it and leave its window on screen, or name it with driver.pid.');
      }
      // resolveTarget already refused a dead pid and refused two instances of
      // one bundle id, so by here this is a process that exists.
      return pid;
    },
    probeFor: (config) => () => probe(null, { config }),
    // Offered, and expected to fail more often than not — see revealFor. The
    // ImGui driver passes none, because its payload only ever contained what
    // was drawn, so nothing in it can be off screen.
    revealFor,
  });
}

export const scaffold = {
  startupSteps: (driver = {}, name) => [
    `start ${name}${driver.bundleId ? ` (${driver.bundleId})` : ''}`,
    'leave its window on screen, focused and not minimised — cofisample films what is visible',
    'grant Accessibility and Screen Recording to your terminal, or every click is dropped silently',
  ],
  block: (driver = {}) => ({
    name: 'ax',
    ...(driver.bundleId ? { bundleId: driver.bundleId } : {}),
    ...(driver.pid ? { pid: Number(driver.pid) } : {}),
  }),
};

/**
 * What this machine can and cannot do for THIS application, right now.
 *
 * Reported per layer rather than as one pass/fail, because the layers fail
 * independently and "the native driver is not ready" sends people to the wrong
 * one. Accessibility missing is the dangerous case: without it every synthetic
 * click is dropped with NO error, so a capture runs its full length and films
 * an app nobody touched.
 */
export async function observe(config = {}) {
  const { observeMachine } = await import('./native-preflight.mjs');

  // Resolved BEFORE observeMachine, not after. observeMachine reads the window
  // frame only for a pid it already has, and it knows nothing about bundle ids
  // — so setting seen.pid afterwards left every ax profile reporting "window
  // NONE readable" for an application sitting plainly on screen, with the shim
  // able to read that very frame when asked directly.
  //
  // Tolerant of failure, because doctor exists to REPORT problems: a target it
  // cannot resolve is a finding, not an exception that stops the remaining
  // checks from running at all.
  let target = { pid: null, from: 'none' };
  let targetProblem = null;
  try {
    target = resolveTarget(config);
  } catch (err) {
    targetProblem = err.message.replace(/^ax:\s*/, '');
  }

  const seen = await observeMachine({ ...config, pid: target.pid });
  seen.foundBy = target.from;
  if (targetProblem) seen.targetProblem = targetProblem;

  if (seen.pid) {
    try {
      const payload = treeOf(seen.pid, { maxNodes: 2000 });
      const probed = probeFromTree(payload);
      seen.app = payload.app;
      seen.nodes = payload.nodes.length;
      seen.controls = ['buttons', 'checkboxes', 'tabs', 'inputs', 'radios', 'selects']
        .reduce((n, k) => n + probed[k].length, 0);
    } catch (err) {
      // Never swallowed: a tree that will not read is the whole reason this
      // driver would fail later, and doctor is where it should surface.
      seen.treeProblem = err.message.replace(/^ax:\s*/, '');
    }
  }
  return seen;
}

/** Judge what observe() saw. Pure over a plain object, so it is testable. */
export function checks(seen = {}, opts = {}) {
  const { machineReport } = opts;
  const report = machineReport(seen, opts);

  if (seen.targetProblem) report.problems.push(seen.targetProblem);
  if (seen.treeProblem) report.problems.push(seen.treeProblem);

  if (seen.pid && seen.controls != null) {
    report.lines.push(`tree         ${seen.app}: ${seen.nodes} element(s), ${seen.controls} operable`);
    if (seen.controls === 0) {
      // The aigui measurement turned into a check. A tour that simply found
      // nothing would blame the application; this names the actual cause and
      // the driver that CAN film it.
      report.problems.push(
        `${seen.app} publishes ${seen.nodes} accessibility elements and not one operable control. `
        + 'An app that draws its own widgets (Dear ImGui, a game engine, a canvas) is opaque to '
        + 'accessibility — film it with --driver imgui and a bridge instead. '
        + 'An Electron app hides its tree until AXManualAccessibility is set.');
    }
  }
  return report;
}
