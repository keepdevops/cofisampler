/**
 * The macOS accessibility driver — herocap looking at a native app that never
 * agreed to be filmed.
 *
 * The ImGui driver needs the application to vendor herocap_bridge.cpp. This one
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
import { treeOf, pidsFor } from './ax-walk.mjs';
import { nativeAct } from './native-act.mjs';

export const name = 'ax';
export const kind = 'native';

export function available(config = {}) {
  // Only "is a target named". Whether the app is running is a question probe()
  // answers with a real error — see the comment on imgui's available().
  return !!(config.bundleId || config.pid || process.env.HEROCAP_APP_PID);
}

export function unavailableReason() {
  return 'no application named. Set driver.bundleId (e.g. com.apple.TextEdit) '
    + 'in the profile, or driver.pid / HEROCAP_APP_PID for an app with no bundle';
}

/**
 * Which process to film.
 *
 * A pid changes every launch and a stale one silently films whatever process has
 * since inherited that number — the reasoning that made findPid derive the pid
 * from the bridge port rather than ask for one. So bundleId is the normal case
 * and pid is the override, and which was used is reported.
 *
 * The bundleId → pid lookup goes through pidsFor() in ax-walk.mjs, which asks
 * the shim's `pidfor` one-shot rather than shelling out to `osascript … System
 * Events` — see ax-walk.mjs's comment for why (no Automation prompt, no ~200ms
 * subprocess, measured).
 */
export function resolveTarget(config = {}) {
  const pid = Number(config.pid || process.env.HEROCAP_APP_PID) || null;
  if (pid) return { pid, from: 'pid' };
  if (!config.bundleId) return { pid: null, from: 'none' };

  const pids = pidsFor(config.bundleId, config);
  if (pids.length > 1) {
    // Refused, not guessed. Filming the wrong one of two is silent and total —
    // the same refusal pidFromLsof makes about two listeners on a port.
    throw new Error(
      `ax: ${pids.length} processes are running ${config.bundleId} (${pids.join(', ')}). `
      + 'Pick one with driver.pid or HEROCAP_APP_PID');
  }
  return { pid: pids[0] || null, from: 'bundleId' };
}

export async function probe(target, opts = {}) {
  const config = opts.config || {};
  const { pid, from } = resolveTarget({ ...config, pid: config.pid ?? target });
  if (!pid) {
    throw new Error(
      `ax: ${config.bundleId || 'that application'} is not running, so there is nothing to `
      + 'probe. herocap films a live UI — start it and leave its window on screen.');
  }

  const payload = treeOf(pid, opts);
  const found = probeFromTree(payload, opts);

  // The aigui result, turned into a message. A tour that simply found nothing
  // would blame the application.
  const controls = ['buttons', 'checkboxes', 'tabs', 'inputs', 'radios', 'selects']
    .reduce((n, k) => n + found[k].length, 0);
  if (controls === 0) {
    throw new Error(
      `ax: ${payload.app} publishes ${payload.nodes.length} accessibility elements and not one `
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

/** Filming a whole beat list — Task 10. Loud, not omitted: a driver silently
 *  missing `record` fails at the most expensive possible moment, after
 *  exploring, planning, fitting and writing an entire video. */
export async function record() {
  throw new Error('ax: record() is not implemented yet — Task 10. '
    + 'probe() and act() are available today.');
}

export const scaffold = {
  startupSteps: (driver = {}, name) => [
    `start ${name}${driver.bundleId ? ` (${driver.bundleId})` : ''}`,
    'leave its window on screen, focused and not minimised — herocap films what is visible',
    'grant Accessibility and Screen Recording to your terminal, or every click is dropped silently',
  ],
  block: (driver = {}) => ({
    name: 'ax',
    ...(driver.bundleId ? { bundleId: driver.bundleId } : {}),
    ...(driver.pid ? { pid: Number(driver.pid) } : {}),
  }),
};
