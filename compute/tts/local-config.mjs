// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What the local TTS provider is configured to run, and whether it can.
 *
 * Split from local.mjs, which does the synthesis: everything here answers a
 * question about the setup — which interpreter, which model files, how a
 * command template splits — without producing audio. compute/asr/local.mjs reuses
 * the template parsing, which is why it lives apart from the TTS run itself.
 *
 * Commands are ALWAYS spawned as an argv array, never through a shell; see
 * tokenize() for why the split happens before substitution.
 */

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const MODEL_DIR = join(homedir(), '.cofisample', 'models');
const REQUIREMENTS = resolve(HERE, '..', '..', 'requirements.txt');

/**
 * Expand a leading `~/`. Model files usually live somewhere global rather than
 * beside the profile, so `~/.cofisample/models/…` is the natural way to write them
 * — and it is not the shell doing the expanding when cofisample spawns argv.
 */
export function untilde(p) {
  if (typeof p !== 'string' || !p.startsWith('~/')) return p;
  return join(homedir(), p.slice(2));
}

export const python = (config = {}) => {
  if (config.python) return untilde(config.python);
  if (process.env.COFISAMPLE_PYTHON) return process.env.COFISAMPLE_PYTHON;
  const venv = join(homedir(), '.cofisample', 'venv', 'bin', 'python');
  return existsSync(venv) ? venv : 'python3';
};
export const modelPath = (c = {}) => untilde(
  c.model || process.env.COFISAMPLE_KOKORO_MODEL || join(MODEL_DIR, 'kokoro-v1.0.onnx'));
export const voicesPath = (c = {}) => untilde(
  c.voices || process.env.COFISAMPLE_KOKORO_VOICES || join(MODEL_DIR, 'voices-v1.0.bin'));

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

/**
 * [major, minor], or null when the interpreter will not say. Null falls
 * through to the install command rather than refusing: an unreadable version
 * is not evidence of an old one, and pip will name the real problem.
 */
function pythonVersion(config = {}) {
  const r = spawnSync(python(config),
    ['-c', 'import sys; print("%d.%d" % sys.version_info[:2])'],
    { encoding: 'utf8' });
  const m = r.status === 0 && /^(\d+)\.(\d+)\s*$/.exec(r.stdout || '');
  if (!m) {
    console.error(`tts(local): could not read the version of ${python(config)}` +
      (r.error ? ` — ${r.error.message}` : ''));
    return null;
  }
  return [Number(m[1]), Number(m[2])];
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
    // 3.12 is the floor requirements.txt implies (numpy 2.5); 3.14 is what a
    // working venv runs, so no ceiling is claimed that nobody has tested.
    return `${python(config)} is not on PATH. Install Python 3.12 or newer, or set ` +
      'COFISAMPLE_PYTHON to an interpreter (a virtualenv works).';
  }
  const candidates = [
    [modelPath(config), 'kokoro-v1.0.onnx'],
    [voicesPath(config), 'voices-v1.0.bin'],
  ];
  const missing = candidates.filter(([p]) => !existsSync(p));
  if (missing.length > 0) {
    return `missing ${missing.map(([, n]) => n).join(' and ')}. Download from\n` +
      '    https://github.com/thewh1teagle/kokoro-onnx/releases\n' +
      `    and put them in ${MODEL_DIR} (or set COFISAMPLE_KOKORO_MODEL / ` +
      'COFISAMPLE_KOKORO_VOICES).';
  }
  // Checked here, not before the model files: an old interpreter that already
  // has a working kokoro-onnx is fine, and only the install below needs 3.12.
  // Sending a 3.9 (macOS's /usr/bin/python3) to `pip install -r` ends in
  // "no matching distribution for soundfile~=0.14", which never says why.
  const version = pythonVersion(config);
  if (version && (version[0] < 3 || (version[0] === 3 && version[1] < 12))) {
    return `${python(config)} is Python ${version.join('.')}; the pinned Kokoro ` +
      'packages need 3.12 or newer. Install one, or set COFISAMPLE_PYTHON to ' +
      'a newer interpreter (a virtualenv works).';
  }
  // `<python> -m pip`, not bare `pip`: this message exists because one
  // interpreter lacks the package, and the `pip` on PATH often belongs to
  // another. The pinned file keeps the Mac and Linux installs on one version.
  return `kokoro-onnx is not installed for ${python(config)}. Run:\n` +
    `    ${python(config)} -m pip install -r ${REQUIREMENTS}`;
}
