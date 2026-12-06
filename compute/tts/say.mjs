// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The offline voice: macOS's built-in `say`.
 *
 * Chosen as the default because it matches cofisample's shape — no API key, no
 * network, no npm dependency, and it is already on every Mac. The voices are
 * synthetic enough that a public-facing cut usually wants the cloud provider
 * instead, but this is what makes `cofisample narrate` work the first time someone
 * types it, with nothing to sign up for.
 *
 * `say` writes AIFF, so ffmpeg normalises to the mono 48kHz WAV that
 * narrate.mjs's assembly graph expects from every provider.
 */

import { sayVoiceLine } from './voice-info.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';

export const name = 'say';

/** Words per minute. `say`'s own default is ~175; slower reads better over UI. */
export const DEFAULT_RATE = 170;
export const DEFAULT_VOICE = 'Samantha';

/**
 * Available only on macOS, and only if `say` is actually on PATH.
 *
 * Resolved with `which` rather than a shell builtin: passing args through
 * `shell: true` concatenates them unescaped, which Node deprecated for exactly
 * the injection reason it sounds like.
 */
export function available() {
  if (process.platform !== 'darwin') return false;
  return spawnSync('which', ['say'], { stdio: 'ignore' }).status === 0;
}

export function unavailableReason() {
  return process.platform !== 'darwin'
    ? `the "say" provider is macOS-only (this is ${process.platform}). ` +
      'Set OPENAI_API_KEY or ELEVENLABS_API_KEY and pass --provider cloud.'
    : '"say" is not on PATH, which is unusual for macOS — check your shell PATH.';
}

/**
 * The installed voices — for a useful error when a profile names a missing one,
 * and for the wizard's voice picker, which must never carry its own copy of a
 * list the provider can answer for itself.
 */
export function voices() {
  const r = spawnSync('say', ['-v', '?'], { encoding: 'utf8' });
  if (r.status !== 0 || !r.stdout) return [];
  // The same two-or-more-spaces split this always used to take the name — the
  // locale is simply its next field. Gender stays 'unknown' for all 184: see
  // voice-info.mjs on why a name is not evidence of one.
  return r.stdout.split('\n').map(sayVoiceLine).filter(Boolean);
}

/**
 * The "not installed" hint for a failed synthesis — pulled out of synthesize()
 * so it can be tested without actually failing `say`. `voices()` returns
 * `{ id, gender, locale }` objects (it used to return plain names), so this
 * must compare and render `.id`, never the object itself — `installed.includes(voice)`
 * is always false against objects and `.join(', ')` on them prints
 * "[object Object]", which is exactly what shipped before this was split out.
 */
export function missingVoiceHint(installed, voice) {
  if (!installed.length || installed.some((v) => v.id === voice)) return '';
  return `\n  "${voice}" is not installed. Available: ` +
    `${installed.slice(0, 12).map((v) => v.id).join(', ')}…` +
    '\n  Add voices in System Settings → Accessibility → Spoken Content.';
}

/**
 * Speak one line to a mono 48kHz WAV.
 *
 * @param opts { text, voice, rate, outPath }
 * @returns outPath
 */
export async function synthesize(opts) {
  const { text, outPath } = opts;
  const voice = opts.voice || DEFAULT_VOICE;
  const rate = Math.round(Number(opts.rate) || DEFAULT_RATE);
  const aiff = `${outPath}.aiff`;

  const said = spawnSync('say', ['-v', voice, '-r', String(rate), '-o', aiff, '--', text],
    { encoding: 'utf8' });
  if (said.error) {
    throw new Error(`tts(say): could not run say — ${said.error.message}`);
  }
  if (said.status !== 0) {
    const hint = missingVoiceHint(voices(), voice);
    throw new Error(
      `tts(say): failed on "${text.slice(0, 40)}…" — ${(said.stderr || '').trim()}${hint}`);
  }

  const conv = spawnSync('ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-y', '-i', aiff,
      '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', outPath],
    { encoding: 'utf8' });
  // The AIFF is scratch either way; clean it up before reporting a failure so a
  // failed run does not leave the work directory full of orphans.
  if (existsSync(aiff)) rmSync(aiff, { force: true });
  if (conv.status !== 0) {
    throw new Error(`tts(say): ffmpeg could not convert ${aiff} — ${(conv.stderr || '').trim()}`);
  }
  return outPath;
}
