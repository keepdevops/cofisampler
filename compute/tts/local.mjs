// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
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
import { untilde, python, modelPath, voicesPath, tokenize, expand } from './local-config.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The provider surface the registry reads (available, unavailableReason) and
// the helpers compute/asr/local.mjs borrows live in local-config.mjs; re-exported
// so this module is still the one place a caller imports the provider from.
export { untilde, tokenize, expand, available, unavailableReason } from './local-config.mjs';

export const name = 'local';

export const DEFAULT_VOICE = 'af_heart';

/** `say`'s words-per-minute is cofisample's rate unit; Kokoro wants a multiplier. */
const BASE_WPM = 170;

const HERE = dirname(fileURLToPath(import.meta.url));
const HELPER = resolve(HERE, '..', '..', 'tools', 'kokoro_tts.py');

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
  const r = spawnSync(python(config),
    ['-c', 'import json,sys,numpy; sys.stdout.write(json.dumps(sorted(numpy.load(sys.argv[1]).files)))',
      file],
    { encoding: 'utf8' });
  if (r.status !== 0 || !r.stdout) return [];
  try {
    const names = JSON.parse(r.stdout);
    // Through the parser rather than raw: a Kokoro id states its own gender and
    // language (af_heart, zm_yunjian), so the roster can answer both without a
    // list this repo would have to maintain. See compute/tts/voice-info.mjs.
    return Array.isArray(names)
      ? names.filter((n) => typeof n === 'string').map(kokoroVoiceInfo)
      : [];
  } catch {
    // Not fatal: the picker falls back to typing a name. Still worth saying, or
    // a broken voices file looks like an engine with no voices.
    console.error(`tts(local): could not read voice names from ${file}`);
    return [];
  }
}

/** rate (wpm) → Kokoro speed multiplier, bounded to what stays intelligible. */
export function speedFor(rate) {
  const r = Number(rate);
  if (!Number.isFinite(r) || r <= 0) return 1;
  return Math.min(2, Math.max(0.5, Number((r / BASE_WPM).toFixed(3))));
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