// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Running a pipeline stage on behalf of the browser.
 *
 * Split out of server.mjs because this is the one route that starts a process,
 * and what it is allowed to start — and with which arguments — is a security
 * boundary that deserves to be readable on its own rather than buried among the
 * file-serving and JSON routes.
 */

import { TONES } from '../../compute/script/tones.mjs';
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { statusFor } from './server-status.mjs';

const CLI = join(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'), 'cli.mjs');

/**
 * The stages the browser may run, and the argv each becomes.
 *
 * A table rather than a list because two of them are not bare command names:
 * `check` is `present --check`, and both camera-facing entries accept device
 * flags the panel picks. Anything absent here is refused — this route spawns
 * processes, so the set of things it can spawn is stated, not derived.
 */
// The same parser the CLI uses, so a length the UI accepts is one `fit` accepts.
import { parseTarget } from '../../compute/plan/duration.mjs';
import { parseLlmUrl, parseLlmModel } from '../../compute/llm/config.mjs';

export const STAGES = {
  doctor: { argv: ['doctor'] },
  capture: { argv: ['capture'], opts: ['only', 'keep-open', 'repair', 'laps', 'driver'] },
  degap: { argv: ['degap'], opts: ['dry-run'] },
  overlay: { argv: ['overlay'], opts: ['presenter', 'presenter-corner', 'no-presenter'] },
  narrate: {
    argv: ['narrate'],
    opts: ['provider', 'voice', 'rate', 'max-tempo', 'asr', 'asr-model', 'dry-run'],
  },
  render: {
    argv: ['render'],
    opts: ['no-audio', 'offset', 'loop', 'no-av1', 'av1-crf', 'av1-preset'],
  },
  // build runs the stages, so it takes their union — the same rule flags.mjs
  // applies to the CLI, for the same reason: a setting the panel offers for a
  // stage must survive being reached through `build`.
  build: {
    argv: ['build'],
    opts: ['only', 'keep-open', 'repair', 'laps', 'driver', 'presenter', 'presenter-corner', 'no-presenter',
      'provider', 'voice', 'rate', 'max-tempo', 'asr', 'asr-model',
      'no-audio', 'offset', 'loop', 'no-av1', 'av1-crf', 'av1-preset'],
  },
  // The autonomous loop, against the app this profile was toured from. It walks
  // the application several times and writes what it learns to the store. The
  // panel now sends --force --target --writer so a walk replaces the last cut
  // at the length the chips picked, instead of leaving the previous video's
  // length and captions in place. Confirm is on the button; the allowlist has
  // to accept the flags or the UI cannot keep that promise.
  agent: {
    argv: ['agent'],
    opts: ['laps', 'target', 'writer', 'llm', 'llm-url', 'llm-model', 'settle', 'driver', 'build', 'read-help', 'force', 'prefer', 'prefer-attempt', 'llm-path'],
  },
  // Wipe the learned store for this app. Not a flag on `agent` because walking
  // and forgetting are different decisions, and a checkbox next to "walk again"
  // would make it too easy to burn the lessons on the way to a lap.
  unlearn: { argv: ['unlearn'] },
  // Signing in needs a real browser and a real person; the server can only
  // start it. Localhost-only, like everything else this server spawns.
  login: { argv: ['login'] },
  // Re-read the app and rewrite the dialogue, and re-length an existing cut.
  // Both rewrite beats.json (keeping a .bak), which is why neither is part of
  // `build` — see cli.mjs.
  script: { argv: ['script'], opts: ['writer', 'tone', 'llm', 'llm-url', 'llm-model', 'settle', 'dry-run', 'from-take', 'overwrite', 'overwrite-beats'] },
  voiceover: {
    argv: ['voiceover'],
    opts: ['writer', 'llm', 'llm-url', 'llm-model', 'settle', 'dry-run', 'speak', 'save'],
  },
  fit: { argv: ['fit'], opts: ['target', 'dry-run'] },
  // Revoice an existing cut in new provider/voice/rate choices. Wipe and
  // re-narrate without re-capturing or re-rendering. `save` tells the CLI to
  // write the resolved provider/voice into profile.mjs (keeping a .bak) so a
  // clone of the repo speaks the same way — the picker leaves it off a plain
  // Re-voice so trying a voice costs nothing you have to undo; `all` tells
  // render() to also encode the WebM and AV1 cuts, not only hero.mp4 (an
  // mp4-only render is revoice's default — the mp4 is what you judge a voice
  // by, and the other two are for publishing).
  revoice: {
    argv: ['revoice'],
    opts: ['provider', 'voice', 'rate', 'save', 'all'],
  },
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
/** A value that could be read as a flag of its own never reaches argv. */
const plain = (v) => typeof v === 'string' && v.length > 0 && !v.startsWith('-');

/** One of a fixed set, or a message naming the set. */
const oneOf = (name, allowed) => (v) => (allowed.includes(v)
  ? [`--${name}`, v] : `must be one of ${allowed.join(', ')} (got "${v}")`);

/** A whole number in a range, refused rather than clamped. */
const intIn = (name, lo, hi) => (v) => (Number.isInteger(v) && v >= lo && v <= hi
  ? [`--${name}`, String(v)] : `wants a whole number ${lo}–${hi} (got "${v}")`);

/** A number in a range, decimals allowed. */
const numIn = (name, lo, hi) => (v) => (Number.isFinite(v) && v >= lo && v <= hi
  ? [`--${name}`, String(v)] : `wants a number ${lo}–${hi} (got "${v}")`);

/** Present-and-true is the flag; a truthy string is not a boolean. */
const bool = (name) => (v) => (typeof v === 'boolean'
  ? (v ? [`--${name}`] : []) : `must be true or false (got "${v}")`);

/** A filesystem path the CLI will resolve. Never a flag, never empty. */
const path = (name) => (v) => (plain(v) ? [`--${name}`, v] : `wants a file path (got "${v}")`);

// Exported so a test can assert every option a stage declares has a validator —
// an opt with no entry here is one that reaches spawn unchecked.
export const OPTIONS = {
  // ── capture / degap ──────────────────────────────────────────────────────
  // Beat ids, comma separated. Anything else could smuggle argv through.
  // Each id must START with a word character. With `-` inside the class and no
  // such anchor, "--profile" is a valid "beat id" and walks straight into argv.
  only: (v) => (typeof v === 'string' && /^\w[\w-]*(,\w[\w-]*)*$/.test(v)
    ? ['--only', v] : `wants beat ids like "01-open,90-do" (got "${v}")`),
  'keep-open': bool('keep-open'),
  // A driver name, not free text — it becomes argv. oneOf rather than a regex
  // for the same reason `provider` is: the list is short, known, and a value
  // outside it is a bug worth hearing about rather than something to sanitise.
  driver: oneOf('driver', ['cdp', 'imgui', 'auto']),
  repair: bool('repair'),
  // Laps — of recording for `capture`, of touring for `agent`. The ceiling is
  // low on purpose and is the same number for both: each one is a full pass over
  // someone's live application, so ten is not a slower setting, it is twenty
  // minutes. It matches MAX_LAPS in ui/cli/agent-command.mjs, which refuses the
  // same range for the same reason on the CLI side.
  laps: intIn('laps', 1, 5),

  // ── agent ────────────────────────────────────────────────────────────────
  // Whether each lap also captures and renders. A boolean carries no value, so
  // "true" the string is refused rather than read as consent to spend five
  // minutes of ffmpeg per lap.
  build: bool('build'),
  prefer: bool('prefer'),
  'prefer-attempt': (v) => (typeof v === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(v)
    ? ['--prefer-attempt', v] : `wants an attempt id like "a1b2c3d4e5f6" (got "${v}")`),
  'llm-path': bool('llm-path'),
  // Overwrite beats.json (and shed work/ + dist/). A boolean, so a truthy
  // string is refused rather than read as consent to discard hand-edited captions.
  force: bool('force'),
  // Whether the walk also goes and reads the app's Help page. A boolean, so a
  // truthy string is refused rather than read as consent to spend a page load
  // against someone's application before anything is filmed.
  'read-help': bool('read-help'),

  // ── overlay ──────────────────────────────────────────────────────────────
  presenter: path('presenter'),
  'presenter-corner': oneOf('presenter-corner',
    ['top-left', 'top-right', 'bottom-left', 'bottom-right']),
  'no-presenter': bool('no-presenter'),

  // ── narrate ──────────────────────────────────────────────────────────────
  provider: oneOf('provider', ['say', 'local', 'cloud', 'auto']),
  // A voice name belongs to an engine and is otherwise free text. plain() already
  // refuses a leading '-', which is the one that turns a value into a flag. The
  // bound is only so an absurd string cannot reach argv.
  voice: (v) => (plain(v) && v.length <= 64
    ? ['--voice', v] : `wants a voice name of 64 characters or fewer (got "${v}")`),
  rate: intIn('rate', 60, 400),
  'max-tempo': numIn('max-tempo', 1, 2),
  asr: oneOf('asr', ['local', 'cloud', 'auto', 'none']),
  'asr-model': path('asr-model'),

  // ── revoice ──────────────────────────────────────────────────────────────
  // Whether the CLI may write the resolved voice into profile.mjs (see the
  // comment on the `revoice` stage above) — a boolean, so a truthy string is
  // refused rather than read as consent to edit a file the panel never named.
  save: bool('save'),
  speak: bool('speak'),
  // Whether to also encode hero.webm and hero.av1.webm, not only hero.mp4 —
  // see the comment on the `revoice` stage above.
  all: bool('all'),

  // ── script ───────────────────────────────────────────────────────────────
  llm: oneOf('llm', ['compatible', 'anthropic', 'openai', 'auto', 'llama-server', 'ollama', 'matrix-safe']),
  // A base URL cofisample POSTs chat/completions to. http(s) only — this becomes
  // argv, and a javascript: or --profile value must never reach spawn.
  'llm-url': (v) => {
    try { return ['--llm-url', parseLlmUrl(v)]; } catch (err) { return err.message; }
  },
  // llama.cpp lists the .gguf path as the model id, so this must allow a
  // filesystem path, not only a short name like "llama3.1".
  'llm-model': (v) => {
    try { return ['--llm-model', parseLlmModel(v)]; } catch (err) { return err.message; }
  },
  settle: numIn('settle', 0, 60),
  // A named pitch only (compute/script/tones.mjs). Free-text briefs live in the
  // profile, where a person wrote them — never in argv from a browser.
  tone: oneOf('tone', Object.keys(TONES)),
  // The bounds fit itself enforces (compute/plan/fit.mjs:holdCeiling).
  'max-hold': numIn('max-hold', 1.6, 15),
  // Booleans: a truthy string is refused rather than read as consent to
  // rewrite a profile's dialogue.
  'from-take': bool('from-take'),
  overwrite: bool('overwrite'),
  // Beat ids become argv. The first character is outside `-` so a value like
  // "--profile" can never survive, and empty ids ("a,,b") are refused.
  'overwrite-beats': (v) => (typeof v === 'string' && /^[a-z0-9][a-z0-9-]*(,[a-z0-9][a-z0-9-]*)*$/i.test(v)
    ? ['--overwrite-beats', v]
    : `wants beat ids separated by commas (got "${v}")`),

  // ── render ───────────────────────────────────────────────────────────────
  'no-audio': bool('no-audio'),
  loop: bool('loop'),
  'no-av1': bool('no-av1'),
  // Seconds, either direction: a caption can need pulling earlier as well as later.
  offset: numIn('offset', -10, 10),
  'av1-crf': intIn('av1-crf', 0, 63),
  'av1-preset': intIn('av1-preset', 0, 13),

  // A writer name, not free text: this becomes argv.
  writer: (v) => (['auto', 'heuristic', 'cloud'].includes(v)
    ? ['--writer', v] : `must be auto, heuristic or cloud (got "${v}")`),
  // Parsed the same way the CLI parses it, so the UI cannot ask for a length
  // the command would reject.
  target: (v) => {
    try {
      const secs = parseTarget(v);
      return secs && secs > 0 ? ['--target', String(v)] : `not a length (got "${v}")`;
    } catch (err) { return err.message; }
  },
  'dry-run': (v) => (typeof v === 'boolean'
    ? (v ? ['--dry-run'] : []) : `must be true or false (got "${v}")`),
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
/**
 * Vet one option and hand back the VALUE, not the flag pair.
 *
 * `/api/connect` does not spawn: it writes the chosen provider and voice into a
 * profile.mjs. It still has to refuse exactly what argv refuses — a
 * `-`-leading value is a flag wearing a value's clothes, and here it lands in a
 * file the operator then runs — so it borrows this table rather than carrying a
 * second copy of which providers exist.
 *
 * @throws naming the option, the way stageArgs does
 */
export function vetOption(name, value) {
  const check = OPTIONS[name];
  if (!check) throw new Error(`${name} is not an option`);
  const result = check(value);
  if (typeof result === 'string') throw new Error(`${name} ${result}`);
  // Every entry answers ['--flag', value]; a boolean answers ['--flag'] alone,
  // and `true` is then the only value it could have meant.
  return result.length > 1 ? result[1] : true;
}

export function stageArgs(allowed = [], args = {}) {
  const out = [];
  // Refused here as well as in the loop, because the browser is where it is
  // easiest to do by accident — the two live in the same panel. A partial pass
  // skips the beats that established state, so it can reach "0 failed" on a cut
  // that still fails in full.
  if (args.repair && args.only) {
    throw new Error('only cannot be combined with repair: a repair is judged by a '
      + 'full pass, and a partial one can report success it did not reach');
  }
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
  let finished = false;
  const pump = (buf) => {
    tail += buf.toString();
    const lines = tail.split('\n');
    tail = lines.pop();
    for (const line of lines) send('log', line);
  };
  child.stdout.on('data', pump);
  child.stderr.on('data', pump);
  child.on('error', (err) => {
    finished = true;
    send('log', `failed to start: ${err.message}`);
    send('done', { code: -1 });
    res.end();
  });
  child.on('close', (code) => {
    finished = true;
    if (tail) send('log', tail);
    send('done', { code, status: statusFor(dir) });
    res.end();
  });
  // A closed tab should not leave a capture running forever. Killing without
  // saying so looked like the stage had simply finished.
  res.on('close', () => {
    const why = dropReason({ finished, killed: child.killed });
    if (!why) return;
    console.error(`run: ${why}`);
    child.kill('SIGTERM');
  });
  return undefined;
}

/** Why a dropped HTTP stream should SIGTERM the child. null when it should not. */
export function dropReason({ finished, killed }) {
  if (finished || killed) return null;
  return 'browser closed the stream — killing the stage so it does not keep writing work/';
}

