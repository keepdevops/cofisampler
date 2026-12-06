// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Local transcription — whisper.cpp by default, any binary by configuration.
 *
 * The same bargain compute/tts/local.mjs makes, for the same reason: the offline
 * engine should be the default so a draft costs nothing and no audio leaves the
 * machine, with a command template as the escape hatch so faster-whisper or
 * whisperX are a config line rather than another provider file.
 *
 *   narration: { asr: {} }                          → whisper.cpp (default)
 *   narration: { asr: { command:
 *     'whisperx {in} --output_format srt --output_dir {dir}' } }
 *
 * Placeholders: {in} {out} {dir} {model} {language}
 *
 * A configured command must write an SRT to {out} — that is the one format every
 * ASR tool can emit, so the contract costs the user nothing to satisfy.
 *
 * Commands are ALWAYS spawned as argv, never through a shell. The input path is
 * cofisample's own, but the model and language come from a profile, and a profile
 * is not a trust boundary worth betting a shell on.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { tokenize, expand, untilde } from '../tts/local.mjs';
import { parseWhisperJson, parseSrt } from './parse.mjs';

export const name = 'local';

const MODEL_DIR = join(homedir(), '.cofisample', 'models');

/** whisper.cpp renamed its binary; both spellings are still in the wild. */
const BINARIES = ['whisper-cli', 'main', 'whisper'];

const modelPath = (c = {}) => untilde(
  c.model || process.env.COFISAMPLE_WHISPER_MODEL || join(MODEL_DIR, 'ggml-base.en.bin'));

function onPath(bin) {
  return spawnSync('which', [bin], { stdio: 'ignore' }).status === 0;
}

/** The first whisper.cpp binary on PATH, or null. */
export function whisperBinary(config = {}) {
  const named = config.binary && untilde(config.binary);
  if (named) return existsSync(named) || onPath(named) ? named : null;
  return BINARIES.find(onPath) || null;
}

export function available(config = {}) {
  if (config.command) {
    try {
      return onPath(tokenize(config.command)[0]);
    } catch {
      return false;   // an unparseable template is reported by unavailableReason
    }
  }
  return Boolean(whisperBinary(config)) && existsSync(modelPath(config));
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
      "the profile's narration.asr.command.";
  }
  if (!whisperBinary(config)) {
    return `no whisper.cpp binary on PATH (looked for ${BINARIES.join(', ')}). Run:\n` +
      '    brew install whisper-cpp\n' +
      "    or set the profile's narration.asr.binary to an absolute path.";
  }
  // Names ggml-small.en.bin rather than the default base.en: measured on product
  // narration, base gets the words right but capitalises them wrongly, and those
  // stray capitals go straight into a published caption file.
  return `missing the model ${modelPath(config)}. Download one with\n` +
    `    curl -L -o ${MODEL_DIR}/ggml-small.en.bin \\\n` +
    '      https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en.bin\n' +
    '    then point narration.asr.model at it (or set COFISAMPLE_WHISPER_MODEL).\n' +
    '    ggml-base.en.bin is smaller and works; avoid tiny, which drops product names.';
}

/** A configured command template, which must write an SRT to {out}. */
function runCommand(audioPath, config, language) {
  const dir = mkdtempSync(join(tmpdir(), 'cofisample-asr-'));
  const out = join(dir, 'transcript.srt');
  try {
    const argv = expand(tokenize(config.command), {
      in: audioPath,
      out,
      dir,
      model: untilde(config.model || ''),
      language: language || '',
    });
    const r = spawnSync(argv[0], argv.slice(1), { encoding: 'utf8' });
    if (r.error) throw new Error(`asr(local): could not run ${argv[0]} — ${r.error.message}`);
    if (r.status !== 0) {
      throw new Error(`asr(local): ${argv[0]} exited ${r.status} — ${(r.stderr || '').trim()}`);
    }
    // Some tools honour {out}; others only take {dir} and name the file after
    // the input. Both are accepted rather than made the user's problem.
    const guess = join(dir, `${basename(audioPath).replace(/\.[^.]+$/, '')}.srt`);
    const found = [out, guess].find(existsSync);
    if (!found) {
      throw new Error(
        `asr(local): ${argv[0]} reported success but wrote no transcript to ${out}. ` +
        "Does the template pass {out} to the tool's output flag?");
    }
    return parseSrt(readFileSync(found, 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Transcribe one audio file.
 *
 * whisper.cpp wants 16kHz mono PCM specifically — it resamples internally but
 * refuses some containers outright — so the caller's 48kHz WAV is converted
 * first rather than left to chance.
 *
 * @param opts { audioPath, language, config }
 * @returns [{ start, end, text }]
 */
export async function transcribe(opts = {}) {
  const config = opts.config || {};
  const language = opts.language || config.language || 'en';
  if (config.command) return runCommand(opts.audioPath, config, language);

  const bin = whisperBinary(config);
  if (!bin) throw new Error(`asr(local): ${unavailableReason(config)}`);

  const dir = mkdtempSync(join(tmpdir(), 'cofisample-asr-'));
  const wav = join(dir, 'in.wav');
  const prefix = join(dir, 'out');
  try {
    const conv = spawnSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', opts.audioPath,
      '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav,
    ], { encoding: 'utf8' });
    if (conv.status !== 0) {
      throw new Error(
        `asr(local): could not resample ${opts.audioPath} to 16kHz — ${(conv.stderr || '').trim()}`);
    }

    const r = spawnSync(bin, [
      '-m', modelPath(config),
      '-f', wav,
      '-l', language,
      '--output-json',
      '--output-file', prefix,
      '--no-prints',
    ], { encoding: 'utf8' });
    if (r.error) throw new Error(`asr(local): could not run ${bin} — ${r.error.message}`);
    if (r.status !== 0) {
      throw new Error(`asr(local): ${bin} exited ${r.status} — ${(r.stderr || '').trim()}`);
    }

    const jsonPath = `${prefix}.json`;
    if (!existsSync(jsonPath)) {
      throw new Error(
        `asr(local): ${bin} reported success but wrote no ${jsonPath}. ` +
        'This build may not support --output-json; try a newer whisper.cpp.');
    }
    return parseWhisperJson(readFileSync(jsonPath, 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** What actually ran, for the provenance stamped into narration.json. */
export const describe = (config = {}) => (config.command
  ? tokenize(config.command)[0]
  : `${whisperBinary(config)} ${basename(modelPath(config))}`);
