// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Pick a probe by what the URL answers with, not by guessing from the host.
 *
 * A Dear ImGui bridge listens on localhost like any web app, and serving its
 * `/widgets` JSON to Chromium films that dump as if it were the UI — a real
 * video of the wrong thing, reported as a success. `walkKindFor` refuses to
 * infer from the URL for that reason and wants `--driver imgui`. Connect has
 * no such flag: Look at it is the moment the payload is in hand, so this is
 * where the same decision is made.
 *
 * Explicit `driver: 'cdp'` still opens Chromium against a bridge URL. That is
 * how you debug the JSON itself, and second-guessing it would make that
 * impossible — same rule as tour-command.test.mjs.
 */

import { basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { probeUrl } from '../explore/probe.mjs';
import { probe as probeImguiLive, probeFromBridge } from './imgui.mjs';
import { findPid } from './imgui-preflight.mjs';
import { executableOf } from './native-preflight.mjs';
import { captureRect } from './native-session.mjs';

/** True when a JSON body is the ImGui bridge contract, not a web page. */
export function isBridgePayload(payload) {
  const w = payload?.window;
  return !!(w
    && Number.isFinite(w.w) && Number.isFinite(w.h)
    && Array.isArray(payload.items));
}

/** Which kind of probe a peeked body calls for. */
export function probeKindFromPeek(payload) {
  return isBridgePayload(payload) ? 'imgui' : 'browser';
}

/**
 * Cheap GET: JSON `{window, items}` means imgui, anything else means Chromium.
 *
 * Failures are silent on purpose — a down port still has to go through the
 * browser probe so the error the UI already shows (`cannot reach … Is the app
 * running?`) stays the one people know.
 */
export async function peekBridge(url, opts = {}) {
  const fetchFn = opts.fetchFn || fetch;
  try {
    const res = await fetchFn(url, { signal: AbortSignal.timeout(opts.timeoutMs || 2000) });
    if (!res.ok) return null;
    const payload = await res.json();
    return isBridgePayload(payload) ? payload : null;
  } catch {
    return null;
  }
}

/**
 * Which driver Connect should tour and scaffold with.
 *
 * A named `body.driver` wins, so `--driver cdp` against a bridge still works.
 * Otherwise Look at it's verdict on the probe is the one the tour must honour:
 * walking Chromium after imgui selectors were planned is the JSON-dump video.
 */
export function driverFromConnect(body = {}) {
  const named = body.driver && body.driver !== 'auto' ? String(body.driver) : null;
  if (named) return named;
  if (body.probe?.driver && body.probe.driver !== 'cdp') return body.probe.driver;
  return undefined;
}

/**
 * The `driver` block a scaffolded profile should carry, so capture later
 * picks the same one Look at it used. `undefined` means the browser default
 * (no block). Port is taken from the URL the bridge was answering on.
 */
export function scaffoldDriver(name, url) {
  if (!name || name === 'cdp' || name === 'auto' || name === 'browser') return undefined;
  if (name === 'imgui') {
    const port = portOf(url);
    return { name: 'imgui', ...(port ? { port } : {}) };
  }
  return { name };
}

/**
 * Probe a URL the way Connect's "Look at it" does.
 *
 * `probeImgui` / `probeBrowser` / `fetchFn` are seams for the tests. Production
 * leaves them unset and talks to a live app.
 */
export async function probeTarget(url, opts = {}) {
  const want = opts.driver && opts.driver !== 'auto' ? String(opts.driver) : null;
  const probeImgui = opts.probeImgui || defaultProbeImgui;
  const probeBrowser = opts.probeBrowser || defaultProbeBrowser;

  if (want === 'cdp' || want === 'browser') {
    return asBrowser(await probeBrowser(url, opts));
  }
  if (want === 'imgui') {
    return asImgui(await probeImgui(url, opts));
  }

  const peeked = await peekBridge(url, opts);
  if (peeked) return asImgui(await probeImgui(url, { ...opts, payload: peeked }));
  return asBrowser(await probeBrowser(url, opts));
}

const asImgui = (found) => ({ ...found, driver: 'imgui' });
const asBrowser = (found) => ({ ...found, driver: found.driver || 'cdp' });

async function defaultProbeBrowser(url, opts) {
  return probeUrl(url, opts);
}

async function defaultProbeImgui(url, opts) {
  const found = opts.payload
    ? probeFromBridge(opts.payload, { ...opts, url })
    : await probeImguiLive(url, opts);
  const port = portOf(url);
  const pid = port ? findPid(port) : null;
  const suggestedName = pid ? nameOf(pid) : null;
  let shot = null;
  if (opts.withShot && found.window) {
    shot = shotOf(pid, found.window);
  }
  return {
    ...found,
    title: found.copy?.title || suggestedName || found.url,
    suggestedName,
    ...(shot ? { shot } : {}),
  };
}

function portOf(url) {
  try {
    const n = Number(new URL(url).port);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function nameOf(pid) {
  const exe = executableOf(pid);
  return exe ? basename(exe) : null;
}

/**
 * JPEG of the native window, aligned to the bridge's `window` rect so Connect's
 * hotspots sit on the same pixels the selectors name.
 *
 * Best-effort: a missing permission or a covered window must not fail Look at
 * it — the control list is still the truth, and the screenshot is the picture
 * of it. Raising first is what makes the picture the app rather than whatever
 * was in front of it.
 */
function shotOf(pid, rect) {
  if (pid) {
    spawnSync('osascript', ['-e',
      `tell application "System Events" to set frontmost of (first process whose unix id is ${pid}) to true`],
    { encoding: 'utf8' });
    // osascript returning is not the window being in front — captureRect
    // would otherwise still see whatever was covering it.
    spawnSync('sleep', ['0.15']);
  }
  const buf = captureRect(rect);
  return buf ? `data:image/jpeg;base64,${buf.toString('base64')}` : null;
}
