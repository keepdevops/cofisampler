// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Browser resolution + launch.
 *
 * This machine has Playwright's *browsers* cached (~/Library/Caches/ms-playwright)
 * but the npm package is resolved from cofisample/node_modules (or a profile's). `playwright-core`
 * ships no browser of its own, so we resolve the cached Chromium build
 * explicitly rather than trusting the package's expected revision to match.
 */

import { chromium } from 'playwright-core';
import { readdirSync, existsSync, statSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, platform } from 'node:os';

// Per-OS location of the Playwright browser cache and the binary inside a build.
const CACHE_DIRS = {
  darwin: [join(homedir(), 'Library', 'Caches', 'ms-playwright')],
  linux: [join(homedir(), '.cache', 'ms-playwright')],
  win32: [join(homedir(), 'AppData', 'Local', 'ms-playwright')],
};

// Playwright has shipped this app under two names: recent chromium-* builds hold
// "Google Chrome for Testing.app", older ones "Chromium.app". Both are checked.
const BINARY_PATHS = [
  join('chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
  join('chrome-mac', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
  join('chrome-mac-arm64', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
  join('chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
  join('chrome-linux', 'chrome'),
  join('chrome-linux64', 'chrome'),
  join('chrome-win', 'chrome.exe'),
  join('chrome-win64', 'chrome.exe'),
];

// Fallback: a real Chrome install. Chromium from the cache is preferred (stable
// revision, no user profile/extensions to pollute the frame).
const SYSTEM_CHROME = {
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  linux: '/usr/bin/google-chrome',
  win32: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
};

const buildNumber = (name) => {
  const m = /^chromium(?:_headless_shell)?-(\d+)$/.exec(name);
  return m ? Number(m[1]) : -1;
};

/**
 * Find a usable Chromium/Chrome executable. Throws with actionable remediation
 * rather than letting Playwright fail with its own "install browsers" message,
 * which would be misleading here (the browsers ARE installed).
 */
/**
 * Where a usable browser is, without deciding which one to use.
 *
 * Split from the choosing so the choice is a pure function with a test, and so
 * discovery — which needs a filesystem — happens exactly once per resolve.
 *
 * @returns { cached: string|null, system: string|null } and the cache's build
 *          label, for the log line.
 */
function findExecutables() {
  for (const cache of CACHE_DIRS[platform()] || []) {
    if (!existsSync(cache)) continue;
    // Prefer full chromium-<rev> over headless_shell (the shell cannot record
    // video with a real compositor), newest revision first.
    const builds = readdirSync(cache)
      .filter((d) => d.startsWith('chromium-'))
      .sort((a, b) => buildNumber(b) - buildNumber(a));
    for (const build of builds) {
      for (const rel of BINARY_PATHS) {
        const bin = join(cache, build, rel);
        if (existsSync(bin) && statSync(bin).isFile()) {
          const sysFound = SYSTEM_CHROME[platform()];
          return {
            cached: bin,
            cachedLabel: `playwright cache (${build})`,
            system: sysFound && existsSync(sysFound) ? sysFound : null,
          };
        }
      }
    }
  }
  const sys = SYSTEM_CHROME[platform()];
  return { cached: null, cachedLabel: null, system: sys && existsSync(sys) ? sys : null };
}

/**
 * Which of the browsers found should film.
 *
 * Own-app prefers the cached Chromium: a pinned revision with no user profile
 * and no extensions to pollute the frame. Third-party inverts that on purpose —
 * a real Chrome install carries a real brand and a real user agent, and looking
 * like the browser a person would use IS the access strategy for a site we do
 * not own. Nothing here spoofs anything; it stops volunteering that this is a
 * test build.
 *
 * Pure, and returns null rather than throwing when nothing was found:
 * `resolveExecutable` owns the remediation message, and a second error raised
 * from underneath it would be the less useful one.
 *
 * @returns { path, source } | null
 */
export function chooseExecutable(found = {}, { preferSystem = false } = {}) {
  const cached = found.cached
    ? { path: found.cached, source: found.cachedLabel || 'playwright cache' } : null;
  const system = found.system ? { path: found.system, source: 'system Chrome' } : null;
  const order = preferSystem ? [system, cached] : [cached, system];
  return order.find(Boolean) || null;
}

export function resolveExecutable(explicit = process.env.HERO_CHROME, opts = {}) {
  if (explicit) {
    if (!existsSync(explicit)) {
      throw new Error(`HERO_CHROME points at a missing file: ${explicit}`);
    }
    return { path: explicit, source: 'HERO_CHROME' };
  }

  const picked = chooseExecutable(findExecutables(), opts);
  if (picked) return picked;

  throw new Error(
    'No Chromium found. Expected a chromium-* build under ' +
    `${(CACHE_DIRS[platform()] || ['<unknown>'])[0]} or Chrome installed. ` +
    'Set HERO_CHROME=/path/to/chromium to override.');
}

/**
 * Launch a recording context sized to the beats.json video block.
 * Returns { browser, context, page, startedAt } — startedAt is the wall clock at
 * context creation, i.e. t=0 of the recorded video.
 *
 * `storageState` is a path to cookies/localStorage saved by `cofisample login`. It
 * is how an app behind a login gets filmed logged-in: a recording context is
 * otherwise brand new every run, with no session and no stored preferences.
 */
export async function launchRecorder(
  { width, height, theme }, outDir, log = console.log, opts = {},
) {
  // A site we do not own is filmed with a real Chrome where one exists — see
  // chooseExecutable. Own-app keeps the pinned cache build it always used.
  const thirdParty = opts.kind === 'third-party';
  const exe = resolveExecutable(undefined, { preferSystem: thirdParty });
  log(`▸ chromium: ${exe.path}  [${exe.source}]`);

  const launchOpts = {
    executablePath: exe.path,
    headless: false, // a real compositor: CSS animations + the deploy bar render
    args: [
      `--window-size=${width},${height + 90}`,
      '--hide-scrollbars',
      '--disable-extensions',
      '--force-device-scale-factor=1',
      '--autoplay-policy=no-user-gesture-required',
      '--disable-features=TranslateUI,MediaRouter',
      // A recording window is never focused — it is driven, not used. Without
      // these, the OS/browser throttles or suspends it as a background tab and
      // in-flight requests die with ERR_NETWORK_IO_SUSPENDED, which killed two
      // takes mid-answer (the app rendered "Failed to fetch" as its reply).
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--disable-ipc-flooding-protection',
    ],
  };

  const contextOpts = {
    viewport: { width, height },
    deviceScaleFactor: 1,
    colorScheme: theme === 'light' ? 'light' : 'dark',
    reducedMotion: 'no-preference', // keep the app's own transitions
    recordVideo: { dir: outDir, size: { width, height } },
  };
  if (opts.storageState) {
    if (!existsSync(opts.storageState)) {
      // Loud: silently recording a logged-OUT app would waste the whole run.
      throw new Error(
        `browser: storageState ${opts.storageState} does not exist. ` +
        'Create it with:  cofisample login --profile <dir>');
    }
    contextOpts.storageState = opts.storageState;
    log(`▸ session restored from ${opts.storageState}`);
  }
  // Third-party runs keep a browser profile between runs, in the app's own
  // profile directory. A recording context is otherwise brand new every time —
  // no cookies, no consent decision, no history — so every visit to a site we
  // do not own looks like a first visit from a machine that has never existed.
  // Persisting is the single largest thing that stops that, and it costs
  // nothing on a site we do own, which is why it is not the default: a pinned,
  // empty profile is the more reproducible way to film your own app.
  //
  // launchPersistentContext takes the launch options and the context options in
  // ONE object, unlike launch + newContext. recordVideo is a context option and
  // works on this path; if video comes out missing, that merge is where to look.
  let browser;
  let context;
  if (thirdParty && opts.userDataDir) {
    mkdirSync(opts.userDataDir, { recursive: true });
    context = await chromium.launchPersistentContext(opts.userDataDir,
      { ...launchOpts, ...contextOpts });
    // Same shape as the other path, so every caller's teardown is unchanged.
    browser = context.browser();
    log(`▸ browser profile kept in ${opts.userDataDir}`);
  } else {
    browser = await chromium.launch(launchOpts);
    context = await browser.newContext(contextOpts);
  }

  const startedAt = Date.now();
  const page = await context.newPage();

  // Surface page-level failures in the capture log — a blank hero video caused
  // by a React crash must never look like a successful run.
  page.on('pageerror', (err) => log(`  ⚠ page error: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') log(`  ⚠ console.error: ${msg.text().slice(0, 200)}`);
  });
  page.on('requestfailed', (req) => {
    if (/\/api\//.test(req.url())) log(`  ⚠ api request failed: ${req.url()}`);
  });

  return { browser, context, page, startedAt };
}
