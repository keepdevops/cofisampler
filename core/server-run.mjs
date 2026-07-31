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
  //
  // They accept different options on purpose: a countdown or a retry budget
  // means nothing to a check that never asks anyone to perform, and accepting a
  // flag that does nothing is how a panel comes to promise a setting it does not
  // have.
  check: { argv: ['present', '--check'], opts: ['camera', 'mic', 'camera-size'] },
  present: {
    argv: ['present'],
    opts: ['camera', 'mic', 'camera-size', 'countdown', 'takes', 'no-check', 'no-prompter'],
  },
};

/**
 * How each option is validated on the way to argv.
 *
 * An allowlist with a validator apiece, rather than a pass-through: these become
 * argv for a spawned process, and "whatever the client sent" is not a thing to
 * put there. Every one refuses rather than clamping or dropping — a camera
 * silently ignored is a take recorded on the wrong one, and a countdown quietly
 * reset to 3 is a presenter still finding their mark when the video starts.
 */
const OPTIONS = {
  // Device indices or name fragments. Anything that could read as a flag of its
  // own is refused outright.
  camera: (v) => (typeof v === 'string' && !v.startsWith('-')
    ? ['--camera', v] : `must be a device index or name (got "${v}")`),
  mic: (v) => (typeof v === 'string' && !v.startsWith('-')
    ? ['--mic', v] : `must be a device index or name (got "${v}")`),
  'camera-size': (v) => (typeof v === 'string' && /^\d{3,4}x\d{3,4}$/.test(v)
    ? ['--camera-size', v] : `wants WxH, e.g. 1280x720 (got "${v}")`),
  // Bounded, not because a longer countdown would break anything, but because
  // the value is spent waiting in front of a camera and a typo costs a take.
  countdown: (v) => (Number.isInteger(v) && v >= 0 && v <= 30
    ? ['--countdown', String(v)] : `wants a whole number of seconds, 0–30 (got "${v}")`),
  takes: (v) => (Number.isInteger(v) && v >= 1 && v <= 10
    ? ['--takes', String(v)] : `wants a whole number of runs, 1–10 (got "${v}")`),
  // Booleans carry no value: present-and-true is the flag, anything else is not
  // a truthy string to be coerced.
  'no-check': (v) => (typeof v === 'boolean'
    ? (v ? ['--no-check'] : []) : `must be true or false (got "${v}")`),
  'no-prompter': (v) => (typeof v === 'boolean'
    ? (v ? ['--no-prompter'] : []) : `must be true or false (got "${v}")`),
};

/**
 * Turn the panel's choices into argv for one stage.
 *
 * Unknown keys are refused rather than ignored: a UI sending an option this
 * server does not implement has a bug worth hearing about, and silence would let
 * it ship looking like it worked.
 */
export function stageArgs(allowed = [], args = {}) {
  const out = [];
  for (const [name, value] of Object.entries(args)) {
    if (value == null || value === '') continue;
    if (!allowed.includes(name)) {
      throw new Error(`${name} is not an option for this stage`);
    }
    const result = OPTIONS[name](value);
    if (typeof result === 'string') throw new Error(`${name} ${result}`);
    out.push(...result);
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
    argv = [...spec.argv, '--profile', dir, ...stageArgs(spec.opts, args)];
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

