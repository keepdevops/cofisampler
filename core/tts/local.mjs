/**
 * Local neural voices — Kokoro by default, any binary by configuration.
 *
 * The gap this fills: `say` is free but audibly synthetic, and `cloud` is good
 * enough to publish but needs an API key and costs per render. Kokoro-82M is
 * Apache-2.0, runs on CPU, and is close enough to a commercial voice that most
 * listeners do not pick it out — which makes it the right default for a video
 * going somewhere public.
 *
 * Deliberately generic rather than a `kokoro` provider. The engine is a command
 * template, so Piper or llama.cpp's llama-tts are a config line rather than
 * another file:
 *
 *   narration: { provider: 'local' }                         → Kokoro (default)
 *   narration: { provider: 'local', command: 'piper -m {model} -f {out}' }
 *   narration: { provider: 'local',
 *                command: 'llama-tts -m {model} -mv {vocoder} -p {text} -o {out}' }
 *
 * Placeholders: {text} {out} {voice} {rate} {speed} {model} {vocoder}
 *
 * Commands are ALWAYS spawned as an argv array, never through a shell. Caption
 * text is arbitrary author input; interpolating it into a command line would
 * make a stray quote or backtick a code-execution bug.
 */

import { kokoroVoiceInfo } from './voice-info.mjs';
import { zipNames } from './zip-names.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'local';

export const DEFAULT_VOICE = 'af_heart';

/** `say`'s words-per-minute is cofisample's rate unit; Kokoro wants a multiplier. */
const BASE_WPM = 170;

const HERE = dirname(fileURLToPath(import.meta.url));
const HELPER = resolve(HERE, '..', '..', 'tools', 'kokoro_tts.py');
const MODEL_DIR = join(homedir(), '.cofisample', 'models');

/**
 * Expand a leading `~/`. Model files usually live somewhere global rather than
 * beside the profile, so `~/.cofisample/models/…` is the natural way to write them
 * — and it is not the shell doing the expanding when cofisample spawns argv.
 */
export function untilde(p) {
  if (typeof p !== 'string' || !p.startsWith('~/')) return p;
  return join(homedir(), p.slice(2));
}

const python = (config = {}) => {
  if (config.python) return untilde(config.python);
  if (process.env.COFISAMPLE_PYTHON) return process.env.COFISAMPLE_PYTHON;
  const venv = join(homedir(), '.cofisample', 'venv', 'bin', 'python');
  return existsSync(venv) ? venv : 'python3';
};
const modelPath = (c = {}) => untilde(
  c.model || process.env.COFISAMPLE_KOKORO_MODEL || join(MODEL_DIR, 'kokoro-v1.0.onnx'));
const voicesPath = (c = {}) => untilde(
  c.voices || process.env.COFISAMPLE_KOKORO_VOICES || join(MODEL_DIR, 'voices-v1.0.bin'));

/**
 * The voices this setup can actually speak, read out of the voices file itself.
 *
 * Read rather than listed: a hardcoded roster here would be a second copy of
 * something the .bin already knows, and it would go stale the first time a new
 * Kokoro release ships a voice. Empty is an honest answer — for a configured
 * `command` (Piper, llama-tts) cofisample has no way to ask, so the caller should
 * let a name be typed rather than claim the engine has no voices.
 */
export function voices(config = {}) {
  if (config.command) return [];
  const file = voicesPath(config);
  if (!existsSync(file)) return [];
  // The .bin is an .npz — a zip of `<voice>.npy` — so its roster is the
  // archive's entry names, read in Node. Asking Python meant the picker listed
  // nothing whenever the interpreter it found lacked numpy, which is the
  // system python3 on most machines that have not made the venv yet.
  const names = zipNames(file);
  if (!names) {
    // Not fatal: the picker falls back to typing a name. Still worth saying, or
    // a broken voices file looks like an engine with no voices.
    console.error(`tts(local): could not read voice names from ${file}`);
    return [];
  }
  // Through the parser rather than raw: a Kokoro id states its own gender and
  // language (af_heart, zm_yunjian), so the roster can answer both without a
  // list this repo would have to maintain. See core/tts/voice-info.mjs.
  return names
    .filter((n) => n.endsWith('.npy'))
    .map((n) => n.slice(0, -'.npy'.length))
    .sort()
    .map(kokoroVoiceInfo);
}

/** rate (wpm) → Kokoro speed multiplier, bounded to what stays intelligible. */
export function speedFor(rate) {
  const r = Number(rate);
  if (!Number.isFinite(r) || r <= 0) return 1;
  return Math.min(2, Math.max(0.5, Number((r / BASE_WPM).toFixed(3))));
}

/**
 * Split a command template into argv tokens, honouring quotes.
 *
 * Tokenised BEFORE placeholders are substituted, so a {text} holding spaces
 * stays a single argument instead of splitting into several.
 */
export function tokenize(template) {
  const tokens = [];
  let cur = '';
  let quote = null;
  let started = false;
  for (const ch of String(template)) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; started = true; continue; }
    if (/\s/.test(ch)) {
      if (started || cur) tokens.push(cur);
      cur = '';
      started = false;
      continue;
    }
    cur += ch;
    started = true;
  }
  if (quote) throw new Error(`tts(local): unbalanced ${quote} in command template`);
  if (started || cur) tokens.push(cur);
  if (tokens.length === 0) throw new Error('tts(local): the command template is empty');
  return tokens;
}

/** Substitute {placeholders} within already-split tokens. */
export function expand(tokens, vars) {
  return tokens.map((t) =>
    t.replace(/\{(\w+)\}/g, (m, key) => (key in vars ? String(vars[key]) : m)));
}

function onPath(bin) {
  if (!bin) return false;
  if (bin.startsWith('/') || bin.startsWith('.')) return existsSync(bin);
  return spawnSync('which', [bin], { stdio: 'ignore' }).status === 0;
}

/** find_spec rather than import: onnxruntime takes seconds to actually load. */
function hasKokoroPackage(config = {}) {
  const r = spawnSync(python(config),
    ['-c', 'import importlib.util as u,sys; sys.exit(0 if u.find_spec("kokoro_onnx") else 1)'],
    { stdio: 'ignore' });
  return r.status === 0;
}

export function available(config = {}) {
  if (config.command) {
    try {
      return onPath(tokenize(config.command)[0]);
    } catch {
      return false;   // an unparseable template is reported by unavailableReason
    }
  }
  return onPath(python(config))
    && existsSync(modelPath(config))
    && existsSync(voicesPath(config))
    && hasKokoroPackage(config);
}

export function unavailableReason(config = {}) {
  if (config.command) {
    let bin;
    try {
      bin = tokenize(config.command)[0];
    } catch (err) {
      return err.message;
    }
    return `"${bin}" is not on PATH. Install it, or give an absolute path in ` +
      'the profile\'s narration.command.';
  }
  if (!onPath(python(config))) {
    return `${python(config)} is not on PATH. Install Python 3.10-3.13, or set ` +
      'COFISAMPLE_PYTHON to an interpreter (a virtualenv works).';
  }
  const candidates = [
    [modelPath(config), 'kokoro-v1.0.onnx'],
    [voicesPath(config), 'voices-v1.0.bin'],
  ];
  console.error('TTS DEBUG model  =', candidates[0][0], '→', existsSync(candidates[0][0]));
  console.error('TTS DEBUG voices =', candidates[1][0], '→', existsSync(candidates[1][0]));
  const missing = candidates.filter(([p]) => !existsSync(p));
  if (missing.length > 0) {
    return `missing ${missing.map(([, n]) => n).join(' and ')}. Download from\n` +
      ' https://github.com/thewh1teagle/kokoro-onnx/releases\n' +
      ` and put them in ${MODEL_DIR} (or set COFISAMPLE_KOKORO_MODEL / ` +
      'COFISAMPLE_KOKORO_VOICES).';
      '    https://github.com/thewh1teagle/kokoro-onnx/releases\n' +
      `    and put them in ${MODEL_DIR} (or set COFISAMPLE_KOKORO_MODEL / ` +
      'COFISAMPLE_KOKORO_VOICES).';
  }
  return `kokoro-onnx is not installed for ${python(config)}. Run:\n` +
    '    pip install kokoro-onnx soundfile';
}

/** Every provider hands narrate.mjs mono 48kHz PCM; Kokoro emits 24kHz. */
function normalise(from, to) {
  const r = spawnSync('ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-y', '-i', from,
      '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', to],
    { encoding: 'utf8' });
  if (existsSync(from)) rmSync(from, { force: true });
  if (r.status !== 0) {
    throw new Error(`tts(local): ffmpeg could not convert ${from} — ${(r.stderr || '').trim()}`);
  }
  return to;
}

/** One line through a configured command template. */
function runCommand(job, opts) {
  const config = opts.config || {};
  const raw = `${job.outPath}.raw.wav`;
  const argv = expand(tokenize(config.command), {
    text: job.text,
    out: raw,
    voice: job.voice || opts.voice || '',
    rate: String(opts.rate ?? ''),
    speed: String(speedFor(opts.rate)),
    model: untilde(config.model || ''),
    vocoder: untilde(config.vocoder || ''),
  });
  const r = spawnSync(argv[0], argv.slice(1), { encoding: 'utf8' });
  if (r.error) throw new Error(`tts(local): could not run ${argv[0]} — ${r.error.message}`);
  if (r.status !== 0) {
    throw new Error(`tts(local): ${argv[0]} exited ${r.status} — ${(r.stderr || '').trim()}`);
  }
  if (!existsSync(raw)) {
    throw new Error(
      `tts(local): ${argv[0]} reported success but wrote no audio to ${raw}. ` +
      'Does the template pass {out} to the tool\'s output flag?');
  }
  return normalise(raw, job.outPath);
}

/**
 * Every line in ONE process.
 *
 * This is why the batch hook exists: Kokoro builds a ~300MB ONNX graph at
 * construction, so a process per caption would pay that cost per caption.
 *
 * @param jobs [{ text, voice, outPath }]
 */
export async function synthesizeBatch(jobs, opts = {}) {
  const config = opts.config || {};
  if (config.command) return jobs.map((j) => runCommand(j, opts));

  const staged = jobs.map((j) => ({ ...j, raw: `${j.outPath}.raw.wav` }));
  const request = {
    model: modelPath(config),
    voices: voicesPath(config),
    voice: opts.voice || DEFAULT_VOICE,
    speed: speedFor(opts.rate),
    lang: config.lang || 'en-us',
    jobs: staged.map((j) => ({ text: j.text, out: j.raw, voice: j.voice || undefined })),
  };

  const r = spawnSync(python(config), [HELPER], { input: JSON.stringify(request), encoding: 'utf8' });
  if (r.error) throw new Error(`tts(local): could not run ${python(config)} — ${r.error.message}`);

  // The helper reports structured failures on stdout; prefer them to a raw
  // stderr dump, because they carry the fix.
  let report = null;
  try {
    report = JSON.parse((r.stdout || '').trim().split('\n').pop() || '');
  } catch {
    report = null;
  }
  if (r.status !== 0 || !report?.ok) {
    const why = report?.error || (r.stderr || '').trim() || `exited ${r.status}`;
    const fix = report?.fix ? `\n  ${report.fix}` : '';
    throw new Error(`tts(local): ${why}${fix}`);
  }
  return staged.map((j) => normalise(j.raw, j.outPath));
}

/** Single-line path, for callers that do not batch. */
export async function synthesize(opts) {
  const [out] = await synthesizeBatch(
    [{ text: opts.text, voice: opts.voice, outPath: opts.outPath }], opts);
  return out;
}
