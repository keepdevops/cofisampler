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
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));
const SOURCE = join(HERE, 'native-shim.swift');
const BIN_DIR = join(homedir(), '.cofisample', 'bin');
const BIN = join(BIN_DIR, 'cofisample-cursor');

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
export async function openCursor(log = () => {}) {
  const bin = ensureCursor(log);
  const proc = spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'] });

  const waiting = [];
  let buf = '';
  proc.stdout.on('data', (d) => {
    buf += d.toString();
    let i = buf.indexOf('\n');
    while (i !== -1) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      const next = waiting.shift();
      if (next) next(line);
      i = buf.indexOf('\n');
    }
  });
  proc.stderr.on('data', (d) => log(`  cursor: ${d.toString().trim()}`));

  const send = (cmd) => new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`native: the cursor shim did not answer "${cmd}" in 15s`)), 15000);
    waiting.push((line) => {
      clearTimeout(timer);
      if (line.startsWith('err')) reject(new Error(`native: ${line.slice(4)}`));
      else resolve(line.slice(3).trim());
    });
    if (cmd) proc.stdin.write(`${cmd}\n`);
  });

  // The shim greets with `ok ready`, or refuses with `err not trusted`. Reading
  // it here means a missing permission is reported before a recording starts,
  // not after a minute of filming an untouched app.
  await send(null);

  return {
    raise: async (pid) => {
      try {
        return await send(`raise ${pid}`);
      } catch (err) {
        // Same fallback, same reason as `dismiss` below: the shim's own AX +
        // NSRunningApplication.activate stopped bringing aigui forward
        // mid-session while System Events kept working. `activate(options:)`
        // is at the mercy of macOS focus-stealing prevention; System Events is
        // not. Measured, not guessed — the shim failed and this succeeded
        // against the same pid, seconds apart.
        const r = spawnSync('osascript', ['-e',
          `tell application "System Events" to set frontmost of (first process whose unix id is ${pid}) to true`],
        { encoding: 'utf8' });
        if (r.status !== 0) {
          throw new Error(
            `${err.message}\n  System Events could not raise it either: ${r.stderr?.trim() || 'no reason given'}\n`
            + '  cofisample films what is on screen — click the app once and run again.');
        }
        log(`  raised pid ${pid} via System Events (the shim could not)`);
        return 'ok raised';
      }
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
    close: () => { try { proc.stdin.write('quit\n'); } catch { /* already gone */ } proc.kill(); },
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
