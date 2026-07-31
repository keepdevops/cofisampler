/**
 * Running a pipeline stage on behalf of the browser.
 *
 * Split out of server.mjs because this is the one route that starts a process,
 * and what it is allowed to start — and with which arguments — is a security
 * boundary that deserves to be readable on its own rather than buried among the
 * file-serving and JSON routes.
 */

import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { statusFor } from './server-status.mjs';

const CLI = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'cli.mjs');

/**
 * The stages the browser may run, and the argv each becomes.
 *
 * A table rather than a list because two of them are not bare command names:
 * `check` is `present --check`, and both camera-facing entries accept device
 * flags the panel picks. Anything absent here is refused — this route spawns
 * processes, so the set of things it can spawn is stated, not derived.
 */
export const STAGES = {
  doctor: { argv: ['doctor'] },
  capture: { argv: ['capture'] },
  degap: { argv: ['degap'] },
  overlay: { argv: ['overlay'] },
  narrate: { argv: ['narrate'] },
  render: { argv: ['render'] },
  build: { argv: ['build'] },
  // The camera-facing pair. `present` takes over the screen with a fullscreen
  // browser, which is why it is not part of `build` and gets its own button.
  check: { argv: ['present', '--check'], devices: true },
  present: { argv: ['present'], devices: true },
};

/**
 * The device flags a stage may be given from the browser.
 *
 * An allowlist rather than a pass-through: these become argv for a spawned
 * process, and "whatever the client sent" is not a thing to put there. Values
 * are device indices or name fragments, so anything that could read as a flag is
 * refused outright instead of being quietly dropped — a camera silently ignored
 * is a take recorded on the wrong one.
 */
function deviceArgs(args = {}) {
  const out = [];
  for (const name of ['camera', 'mic']) {
    const v = args[name];
    if (v == null || v === '') continue;
    if (typeof v !== 'string' || v.startsWith('-')) {
      throw new Error(`${name} must be a device index or name (got "${v}")`);
    }
    out.push(`--${name}`, v);
  }
  return out;
}

/**
 * Run a pipeline stage, streaming stdout/stderr to the browser as SSE.
 *
 * @param json  the caller's JSON responder — a refusal here is a 400, and the
 *        stream has not been opened yet at that point.
 */
export function runStage(res, dir, stage, args, json) {
  const spec = STAGES[stage];
  if (!spec) return json(res, 400, { error: `unknown stage "${stage}"` });
  let argv;
  try {
    argv = [...spec.argv, '--profile', dir, ...(spec.devices ? deviceArgs(args) : [])];
  } catch (err) {
    return json(res, 400, { error: err.message });
  }
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  const child = spawn(process.execPath, [CLI, ...argv], { cwd: dir });
  let tail = '';
  const pump = (buf) => {
    tail += buf.toString();
    const lines = tail.split('\n');
    tail = lines.pop();
    for (const line of lines) send('log', line);
  };
  child.stdout.on('data', pump);
  child.stderr.on('data', pump);
  child.on('error', (err) => { send('log', `failed to start: ${err.message}`); send('done', { code: -1 }); res.end(); });
  child.on('close', (code) => {
    if (tail) send('log', tail);
    send('done', { code, status: statusFor(dir) });
    res.end();
  });
  // A closed tab should not leave a capture running forever.
  res.on('close', () => { if (!child.killed) child.kill('SIGTERM'); });
  return undefined;
}

