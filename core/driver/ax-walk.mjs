/**
 * The shim, as JSON.
 *
 * Thin on purpose: everything that decides anything is in ax-map.mjs, which is
 * pure and testable from a recorded tree. This file is the part that cannot be
 * tested without a window server, so there is as little of it as possible.
 */

import { spawnSync } from 'node:child_process';
import { ensureCursor } from './native-session.mjs';

/** Big enough for a real app, small enough that a runaway tree cannot hang a run. */
const MAX_NODES = 6000;

function shim(args, log) {
  const bin = ensureCursor(log);
  const r = spawnSync(bin, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const out = (r.stdout || '').trim();
  if (r.status !== 0 || !out.startsWith('{')) {
    const detail = (out || r.stderr?.trim() || 'no answer from the shim').replace(/^err\s+/, '');
    throw new Error(`ax: ${args[0]} failed — ${detail}`);
  }
  try {
    return JSON.parse(out);
  } catch (err) {
    // Never swallowed: a truncated tree parses as nothing and the caller would
    // otherwise see "no controls" and blame the application.
    throw new Error(`ax: the shim's ${args[0]} output is not valid JSON — ${err.message}`);
  }
}

/** The AX tree of one process. */
export function treeOf(pid, opts = {}) {
  return shim(['tree', String(pid), String(opts.maxNodes || MAX_NODES)], opts.log);
}

/** Whoever is frontmost right now, whatever process owns it. */
export function focusedApp(opts = {}) {
  return shim(['focus'], opts.log);
}

/**
 * Every pid currently running this bundle identifier.
 *
 * Through `NSRunningApplication.runningApplications(withBundleIdentifier:)` in
 * the shim, not `osascript … System Events`: that round trip measured ~200ms
 * per call and needs the Automation permission granted separately from
 * Accessibility, while this needs neither — it links AppKit already and
 * answers in milliseconds. An array, not a single pid, because the caller has
 * to be able to REFUSE two running instances rather than guess which one to
 * film; a comma-joined string would make that a parsing exercise instead of a
 * length check.
 */
export function pidsFor(bundleId, opts = {}) {
  const payload = shim(['pidfor', bundleId], opts.log);
  if (!Array.isArray(payload.pids)) {
    throw new Error(`ax: the shim's pidfor output has no pids array — got ${JSON.stringify(payload)}`);
  }
  return payload.pids;
}
