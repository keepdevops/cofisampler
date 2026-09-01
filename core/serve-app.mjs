/**
 * Bring the application under test up, wait until it answers, and stop it again.
 *
 * A profile's `startup` is prose for a human — "cd ~/app && npm run dev" — which
 * doctor prints and nothing executes. That is fine for an app already on a URL
 * and wrong for every Python UI: a Flask, NiceGUI, Panel, Gradio or Streamlit
 * app IS a script you run, so filming one meant two terminals and a race, and CI
 * could not do it at all.
 *
 *   serve: {
 *     command: 'python app.py',        // or ['python', 'app.py'] — never a shell
 *     url: 'http://127.0.0.1:5050',    // defaults to the video's own url
 *     cwd: '.',                        // profile-relative
 *     timeoutMs: 40000,
 *     reuse: true,                     // already answering → attach, don't spawn
 *   }
 *
 * `startup` stays as it is; a profile may have either or both.
 *
 * The command is spawned as argv with no shell. That is not paranoia about the
 * profile — importing profile.mjs already runs its code — it is so a path with a
 * space behaves, and so this can never be reached from the web UI, whose values
 * become spawn argv through the allowlist in core/server-run.mjs.
 */

import { spawn } from 'node:child_process';
import { tokenize } from './argv.mjs';

/** Long enough for a cold Python import; short enough not to look like a hang. */
export const DEFAULT_TIMEOUT_MS = 40000;

/** How often to knock while waiting. */
const POLL_MS = 200;

/** How long a reuse check may take before deciding nothing is there. */
const REUSE_PROBE_MS = 600;

/** Output kept for the error message when the app dies or never answers. */
const TAIL_CHARS = 2000;

function toArgv(command) {
  if (typeof command === 'string') {
    if (!command.trim()) throw new Error('cofisample: serve.command is empty');
    return tokenize(command, 'serve.command');
  }
  if (Array.isArray(command)) {
    if (command.length === 0) throw new Error('cofisample: serve.command is empty');
    if (!command.every((a) => typeof a === 'string' && a.length > 0)) {
      throw new Error('cofisample: serve.command as an array must hold non-empty strings');
    }
    return [...command];
  }
  throw new Error(
    'cofisample: serve.command must be a string or an argv array — '
    + 'e.g. "python app.py" or ["python", "app.py"]');
}

/**
 * Validate a profile's serve block and fill in what it left out.
 *
 * Separate from starting anything so a bad block fails at profile load, naming
 * the field, rather than 40 seconds into a run.
 *
 * @returns null when the profile has no serve block — the common case
 */
export function normalizeServe(serve, spec = {}) {
  if (serve == null) return null;
  if (typeof serve !== 'object' || Array.isArray(serve)) {
    throw new Error('cofisample: "serve" must be an object — { command, url, timeoutMs }');
  }
  const argv = toArgv(serve.command);

  // Falling back to the video's url is what makes the common case one line: the
  // app is served where the recording already points.
  const url = serve.url ?? spec?.video?.url;
  if (typeof url !== 'string' || !url.trim()) {
    throw new Error(
      'cofisample: serve.url is missing, and this profile\'s video has no url to '
      + 'fall back to — there would be nothing to wait for.');
  }

  const timeoutMs = serve.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error(`cofisample: serve.timeoutMs must be a positive number (got ${serve.timeoutMs})`);
  }
  if (serve.cwd !== undefined && typeof serve.cwd !== 'string') {
    throw new Error('cofisample: serve.cwd must be a path string');
  }

  return { argv, url, timeoutMs, reuse: serve.reuse !== false, cwd: serve.cwd ?? null };
}

/**
 * Knock until something answers, or the deadline passes.
 *
 * ANY response counts, including a 404 or a 500: the question is whether a
 * server is listening, not whether the route exists. Waiting for a 200 rejects
 * an app whose front page is a redirect to a login it has not started serving.
 */
export async function waitForUrl(url, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const ctl = AbortSignal.timeout(Math.max(50, Math.min(2000, deadline - Date.now())));
      await fetch(url, { signal: ctl, redirect: 'manual' });
      return true;
    } catch {
      // Refused, reset, still booting — all the same answer: not yet.
      if (Date.now() + POLL_MS >= deadline) return false;
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }
}

/** The last of what the app printed, for an error message that names the fix. */
function tail(text) {
  const t = text.trim();
  return t.length > TAIL_CHARS ? `…${t.slice(-TAIL_CHARS)}` : t;
}

/**
 * Start the app if it is not already up.
 *
 * @param serve  a normalizeServe() result, or null for "nothing to do"
 * @param opts   { log }
 * @returns { reused, url, stop } — stop() is always safe to call, and never
 *          kills a server this did not start
 */
export async function startApp(serve, opts = {}) {
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const noop = { reused: true, url: serve?.url ?? null, stop: async () => {} };
  if (!serve) return noop;

  if (serve.reuse && await waitForUrl(serve.url, { timeoutMs: REUSE_PROBE_MS })) {
    log(`▸ ${serve.url} is already answering — using it, and leaving it running`);
    return noop;
  }

  const shown = serve.argv.join(' ');
  log(`▸ starting: ${shown}`);
  // Its own process group, so stop() takes the whole tree down. A dev server
  // that spawns a reloader or a bundler leaves orphans holding the port
  // otherwise, and the next run reuses something it cannot stop.
  const child = spawn(serve.argv[0], serve.argv.slice(1), {
    cwd: serve.cwd || undefined,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let output = '';
  const keep = (buf) => { output = `${output}${buf}`.slice(-TAIL_CHARS * 2); };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);

  let exit = null;
  const ended = new Promise((resolve) => {
    child.on('exit', (code, signal) => { exit = { code, signal }; resolve(exit); });
    child.on('error', (err) => { exit = { code: null, signal: null, err }; resolve(exit); });
  });

  const stop = async () => {
    if (exit) return;
    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
    const dead = await Promise.race([ended, new Promise((r) => setTimeout(() => r(null), 2000))]);
    if (!dead) {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
      await ended;
    }
  };

  const deadline = Date.now() + serve.timeoutMs;
  while (Date.now() < deadline) {
    if (exit) {
      // Died before it ever listened. Its own last words are the fix — a missing
      // module, a port already taken, a Flask reloader that forked and left.
      const how = exit.err ? exit.err.message : `exit ${exit.code ?? exit.signal}`;
      throw new Error(
        `cofisample: serve: "${shown}" ${how} before it answered ${serve.url}\n`
        + (output.trim() ? `  it printed:\n    ${tail(output).replace(/\n/g, '\n    ')}\n` : '')
        + '  A Flask app must run with use_reloader=False — the reloader forks and the\n'
        + '  parent exits, which looks exactly like this.');
    }
    if (await waitForUrl(serve.url, { timeoutMs: Math.min(1000, deadline - Date.now()) })) {
      log(`▸ ${serve.url} answered`);
      return { reused: false, url: serve.url, stop };
    }
  }

  await stop();
  throw new Error(
    `cofisample: serve: "${shown}" never answered ${serve.url} within `
    + `${Math.round(serve.timeoutMs / 1000)}s\n`
    + (output.trim() ? `  it printed:\n    ${tail(output).replace(/\n/g, '\n    ')}\n` : '')
    + '  Check the port matches serve.url, and that the UI is served over HTTP —\n'
    + '  NiceGUI\'s native=True opens a desktop window with nothing to record.');
}
