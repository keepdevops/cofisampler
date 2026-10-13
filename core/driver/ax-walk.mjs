// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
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

/**
 * A `reveal` for a driver session — ask an element to scroll itself into view.
 *
 * Opportunistic by measurement, not by temperament: `AXScrollToVisible` is
 * advertised by none of the 660 nodes across the three recorded fixtures, and
 * performing it anyway succeeded on 1 of 12 elements inside real scroll areas.
 * So this returns false far more often than true, and native-act.mjs is written
 * to treat that as the ordinary case and say something useful about it.
 *
 * Identified by the node index from the same walk `tree` produced, NOT by the
 * role-ordinal path: resolving a path inside the shim would mean writing
 * ax-map.mjs's path logic a second time in Swift and keeping the two in step
 * for ever.
 */
export function revealFor(pid, log = () => {}) {
  return async (control) => {
    if (!Number.isInteger(control?.node)) return false;
    const bin = ensureCursor(log);
    const r = spawnSync(bin, ['scrollto', String(pid), String(control.node)], { encoding: 'utf8' });
    if (r.status === 0) return true;
    // Logged rather than thrown: a control that will not scroll is a beat-level
    // failure with a much better message, raised by native-act.mjs. Silence
    // here would leave that message with no cause behind it.
    log(`  · "${control.text}" would not scroll into view: `
      + `${(r.stdout || r.stderr || '').trim().replace(/^err\s+/, '') || 'no reason given'}`);
    return false;
  };
}
