// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * `cofisample login` — capture a signed-in session once, reuse it for every record.
 *
 * A recording context is brand new every run: no cookies, no localStorage. For
 * an app behind auth that means cofisample films the login page. Rather than script
 * someone else's login form (fragile, and a place to leak credentials), this
 * opens a real browser, lets a HUMAN sign in, and saves the resulting cookies +
 * localStorage to a file the profile points at.
 *
 * Nothing here reads or stores a password. The output file DOES contain session
 * cookies, so it is written 0600 and belongs in .gitignore.
 */

import { chmodSync, mkdirSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { chromium } from 'playwright-core';
import { resolveExecutable } from './browser.mjs';

/**
 * Open `url`, wait for the operator to finish signing in, then save the session.
 *
 * @param opts { url, out, log, width, height, timeoutMs }
 * @returns the path written
 * @throws if the browser cannot be launched, or the wait is abandoned.
 */
export async function captureLogin(opts = {}) {
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const { url, out } = opts;
  if (!url) throw new Error('login: --url is required');
  if (!out) throw new Error('login: no output path for the session');

  const exe = resolveExecutable();
  const browser = await chromium.launch({
    executablePath: exe.path,
    headless: false,          // the whole point is that a person interacts
    args: ['--disable-extensions', '--force-device-scale-factor=1'],
  });

  try {
    const context = await browser.newContext({
      viewport: { width: opts.width || 1440, height: opts.height || 900 },
      // Reuse an existing session if there is one, so this doubles as "refresh
      // my expired login" instead of always starting from scratch.
      ...(existsSync(out) ? { storageState: out } : {}),
    });
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });

    log('');
    log('  A browser window is open. Sign in there, get to the screen you want');
    log('  filmed, then come back here and press enter.');
    log('');
    log(`  (nothing is typed for you; the session is saved to ${out})`);
    log('');

    await waitForEnter(opts.timeoutMs || 600000);

    mkdirSync(dirname(out), { recursive: true });
    await context.storageState({ path: out });
    // Session cookies are credentials in every meaningful sense.
    try {
      chmodSync(out, 0o600);
    } catch (err) {
      log(`  ⚠ could not restrict permissions on ${out}: ${err.message}`);
    }
    log(`✓ session saved → ${out}`);
    log('  Point the profile at it:  storageState: \'./auth.json\'');
    log('  And keep it out of git — it contains live session cookies.');
    return out;
  } finally {
    await browser.close();
  }
}

/** Resolve on the operator pressing enter, reject if they never do. */
function waitForEnter(timeoutMs) {
  return new Promise((ok, fail) => {
    const timer = setTimeout(() => {
      cleanup();
      fail(new Error(`login: nobody pressed enter within ${Math.round(timeoutMs / 1000)}s — nothing saved`));
    }, timeoutMs);
    const onData = () => { cleanup(); ok(); };
    const cleanup = () => {
      clearTimeout(timer);
      process.stdin.off('data', onData);
      if (process.stdin.isTTY) process.stdin.pause();
    };
    if (process.stdin.isTTY) process.stdin.resume();
    process.stdin.once('data', onData);
  });
}
