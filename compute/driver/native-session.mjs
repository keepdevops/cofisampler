// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The pointer, and the window it is pointing at.
 *
 * Everything macOS-specific about driving a native app lives here: compiling
 * the cursor shim, keeping it alive for the length of a capture, raising the
 * app, and finding the window to film. Kept apart from imgui.mjs so the mapping
 * and the arithmetic stay testable, and so a Linux or Windows driver later
 * replaces this file rather than picking through one.
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, readFileSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir, tmpdir } from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));
const SOURCE = join(HERE, 'native-shim.swift');
const BIN_DIR = join(homedir(), '.cofisample', 'bin');
const BIN = join(BIN_DIR, 'cofisample-cursor');

/** Bring a pid to the front without talking to the pointer session. */
function bringForwardViaSystemEvents(pid) {
  return spawnSync('osascript', ['-e',
    `tell application "System Events" to set frontmost of (first process whose unix id is ${pid}) to true`],
  { encoding: 'utf8' });
}

/**
 * Build the shim if it is missing or older than its source.
 *
 * Cached in ~/.cofisample/bin because swiftc takes a few seconds and a capture
 * would otherwise pay it every run. Compared by mtime so editing the .swift
 * actually takes effect — a stale binary silently driving the old behaviour is
 * the kind of bug that costs a whole afternoon to see.
 */
export function ensureCursor(log = () => {}) {
  if (existsSync(BIN) && statSync(BIN).mtimeMs >= statSync(SOURCE).mtimeMs) return BIN;
  mkdirSync(BIN_DIR, { recursive: true });
  log('  building the cursor shim (once)…');
  const r = spawnSync('swiftc', ['-O', SOURCE, '-o', BIN], { encoding: 'utf8' });
  if (r.error || r.status !== 0) {
    throw new Error(
      `native: could not build the cursor shim — ${r.error?.message || r.stderr?.trim()}\n`
      + '  Xcode command line tools provide swiftc: xcode-select --install');
  }
  return BIN;
}

/**
 * Start the shim and talk to it a line at a time.
 *
 * Every command answers `ok …` or `err …`, and an `err` is thrown rather than
 * logged. A driver that cannot tell a completed move from a dropped one clicks
 * on nothing and reports success — which is precisely what happened while
 * Accessibility permission was missing.
 */
export async function openCursor(log = () => {}, opts = {}) {
  const bin = opts.bin || ensureCursor(log);
  const proc = spawn(bin, opts.args || [], { stdio: ['pipe', 'pipe', 'pipe'] });
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : 15000;
  // Launching is not clicking. A binary that is slow to start (first run
  // after a rebuild, a loaded machine, `node -e` in a test) is not stuck in a
  // mouse event, and holding it to a short click budget fails a healthy shim.
  const readyTimeoutMs = Number.isFinite(opts.readyTimeoutMs)
    ? opts.readyTimeoutMs
    : Math.max(timeoutMs, 10000);

  const waiting = [];
  let buf = '';
  let dead = null;

  const failAll = (err) => {
    dead = err;
    while (waiting.length) {
      const w = waiting.shift();
      clearTimeout(w.timer);
      w.reject(err);
    }
  };

  proc.stdout.on('data', (d) => {
    buf += d.toString();
    let i = buf.indexOf('\n');
    while (i !== -1) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      const next = waiting.shift();
      if (next) {
        clearTimeout(next.timer);
        if (line.startsWith('err')) next.reject(new Error(`native: ${line.slice(4)}`));
        else next.resolve(line.slice(3).trim());
      }
      i = buf.indexOf('\n');
    }
  });
  proc.stderr.on('data', (d) => log(`  cursor: ${d.toString().trim()}`));
  // EPIPE is what a write looks like after the shim has already exited. It is
  // an 'error' event, not a thrown exception, so a try/catch around write
  // does not catch it — and an unhandled one takes the web UI down with the
  // failed tour. Swallow the event and fail any command that is still waiting.
  proc.stdin.on('error', (err) => {
    failAll(new Error(`native: cursor shim pipe closed (${err.code || err.message})`));
  });
  proc.on('exit', (code, signal) => {
    const why = signal ? `signal ${signal}` : `code ${code}`;
    failAll(new Error(`native: cursor shim exited (${why})`));
  });

  const send = (cmd, limitMs = timeoutMs) => new Promise((resolve, reject) => {
    if (dead) {
      reject(dead);
      return;
    }
    const w = { resolve, reject, timer: null };
    w.timer = setTimeout(() => {
      const i = waiting.indexOf(w);
      if (i !== -1) waiting.splice(i, 1);
      if (cmd === null) {
        reject(new Error(
          `native: the cursor shim did not start — no "ok ready" from ${bin} in `
          + `${limitMs / 1000}s. Run it by hand to see why, and confirm Accessibility `
          + 'is granted to this terminal.'));
        return;
      }
      reject(new Error(
        `native: the cursor shim did not answer "${cmd}" in ${limitMs / 1000}s. `
        + 'It is stuck inside that command (a mouse event that never returned). '
        + 'Bring the app forward on this Space, confirm Accessibility is granted to this terminal, '
        + 'and retry — a click that lands in another app\'s mouse-tracking loop hangs the same way.'));
    }, limitMs);
    waiting.push(w);
    if (cmd) {
      try {
        proc.stdin.write(`${cmd}\n`);
      } catch (err) {
        failAll(new Error(`native: cursor shim pipe closed (${err.code || err.message})`));
      }
    }
  });

  // The shim greets with `ok ready`, or refuses with `err not trusted`. Reading
  // it here means a missing permission is reported before a recording starts,
  // not after a minute of filming an untouched app.
  // A failed handshake must kill the shim here: no cursor is returned, so no
  // caller can ever close it, and a live child reading stdin keeps the parent
  // process (the web UI, or `npm test`) from ever exiting.
  try {
    await send(null, readyTimeoutMs);
  } catch (err) {
    console.error(`native: cursor shim never became ready — ${err.message}`);
    proc.kill();
    throw err;
  }

  return {
    raise: async (pid) => {
      const n = Number(pid);
      if (!Number.isInteger(n) || n <= 0) {
        throw new Error(`native: raise needs a process id, not ${pid}`);
      }
      // System Events, never the shim. Swift raise() calls AX on the same
      // thread that reads stdin; a blocked AX call means the click that
      // follows is written into a pipe nobody is reading, and Connect reports
      // `the cursor shim did not answer "click …" in 15s` after the raise
      // timeout is swallowed by this function's old fallback. Measured
      // earlier: the shim's AX + activate also failed mid-session while this
      // same osascript succeeded against the same pid.
      const r = (opts.bringForward || bringForwardViaSystemEvents)(n);
      if (r && r.status !== 0) {
        throw new Error(
          `native: System Events could not bring pid ${n} to the front: ${r.stderr?.trim() || 'no reason given'}\n`
          + '  cofisample films what is on screen — click the app once and run again.');
      }
      return 'ok raised';
    },
    // System Events rather than the shim's own CGEvent: a synthetic key posted
    // to the HID tap did not reach the app, while this did — proven in the T1
    // spike, where it closed the menu every time.
    dismiss: () => {
      const r = spawnSync('osascript', ['-e', 'tell application "System Events" to key code 53'],
        { encoding: 'utf8' });
      if (r.status !== 0) log(`  ⚠ could not send Escape: ${r.stderr?.trim()}`);
    },
    // Newlines would end the shim's line protocol mid-word, and a tab moves
    // focus off the box being filmed. Both become spaces rather than being
    // rejected: a caption's text is written by a human or an LLM, and failing
    // a whole capture over a stray newline is the wrong trade.
    type: (text) => send(`type ${String(text).replace(/[\r\n\t]+/g, ' ')}`),
    enter: () => send('enter'),
    move: (x, y) => send(`move ${Math.round(x)} ${Math.round(y)}`),
    click: (x, y) => send(`click ${Math.round(x)} ${Math.round(y)}`),
    // Ticks, not pixels: a scroll event goes to whatever is under the POINTER,
    // so the shim moves there first. Negative scrolls back up.
    scroll: (x, y, ticks) => send(`scroll ${Math.round(x)} ${Math.round(y)} ${Math.round(ticks)}`),
    position: () => send('pos'),
    close: () => {
      dead = dead || new Error('native: cursor shim closed');
      try { if (proc.exitCode == null && proc.signalCode == null) proc.stdin.write('quit\n'); } catch { /* already gone */ }
      proc.kill();
    },
  };
}

/**
 * The on-screen frame of a process's window, from the window server.
 *
 * The bridge reports this too, and the two agree — but the bridge reports the
 * ImGui viewport while ffmpeg has to crop the OS window, which includes the
 * title bar. Filming the viewport alone cuts the title bar off, and the title
 * bar is the calibration marker.
 */
export function windowFrame(pid, log = () => {}) {
  const bin = ensureCursor(log);
  const r = spawnSync(bin, ['frame', String(pid)], { encoding: 'utf8' });
  const out = (r.stdout || '').trim();
  if (r.status !== 0 || !out.startsWith('{')) {
    // `detail` is the shim's own complaint, kept separate from the sentence
    // wrapped around it so a caller that has its own sentence — doctor — can
    // quote the cause instead of guessing one. Losing it left doctor telling the
    // same "it must be minimised" story for a denied AX call and a failed build.
    // `err ` is the shim's protocol token and the pid is already in every
    // sentence that quotes this, so both are stripped: a caller embedding the
    // detail should not have to print "pid 58959 … : err pid 58959 …".
    const detail = (out || r.stderr?.trim() || 'no answer from the cursor shim')
      .replace(/^err\s+/, '').replace(new RegExp(`^pid ${pid}\\s+has\\s+`), '');
    const err = new Error(
      `native: pid ${pid} has no on-screen window (${detail}). `
      + 'Is the app running, and not minimised?');
    err.detail = detail;
    throw err;
  }
  return JSON.parse(out);
}

/**
 * A still of a screen rectangle, as a JPEG buffer.
 *
 * Connect draws hotspots over this, so the rect must be the same coordinate
 * space the probe's items use — for ImGui that is the bridge's `window`, in
 * points. `screencapture -R` is also in points. A PNG would be several
 * megabytes across the HTTP boundary the web UI sits on, the same reason the
 * browser probe uses JPEG.
 *
 * Returns null rather than throwing: Look at it still has the control list if
 * Screen Recording is denied, and a missing picture is a worse outcome than a
 * failed connect.
 */
export function captureRect(rect) {
  if (!rect || !Number.isFinite(rect.w) || rect.w < 1
    || !Number.isFinite(rect.h) || rect.h < 1
    || !Number.isFinite(rect.x) || !Number.isFinite(rect.y)) {
    return null;
  }
  const dest = join(tmpdir(), `cofisample-shot-${process.pid}.jpg`);
  const r = spawnSync('screencapture', [
    '-x', '-t', 'jpg',
    '-R', `${Math.round(rect.x)},${Math.round(rect.y)},${Math.round(rect.w)},${Math.round(rect.h)}`,
    dest,
  ], { encoding: 'utf8' });
  if (r.status !== 0 || !existsSync(dest)) return null;
  try {
    return readFileSync(dest);
  } finally {
    try { unlinkSync(dest); } catch { /* leftover jpeg in tmp is harmless */ }
  }
}
