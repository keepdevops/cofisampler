// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The good voices: OpenAI TTS or ElevenLabs, over plain `fetch`.
 *
 * Deliberately dependency-free. cofisample has exactly one npm dependency
 * (playwright-core) and adding a vendor SDK for what is one POST returning
 * audio bytes would be a poor trade — so this speaks both HTTP APIs directly.
 *
 * Which vendor is used follows the key that is set, so switching is an env var
 * rather than a config change:
 *
 *   OPENAI_API_KEY      → gpt-4o-mini-tts       (COFISAMPLE_TTS_MODEL to override)
 *   ELEVENLABS_API_KEY  → eleven_multilingual_v2
 *
 * Both are asked for WAV so narrate.mjs gets the same input shape from every
 * provider; ffmpeg then normalises the sample rate.
 */

import { UNKNOWN_VOICE } from './voice-info.mjs';
import { spawnSync } from 'node:child_process';
import { writeFileSync, rmSync, existsSync } from 'node:fs';

export const name = 'cloud';

export const DEFAULT_VOICE = 'alloy';

/** Vendor is decided by which key exists — checked at call time, not import. */
function vendor() {
  if (process.env.ELEVENLABS_API_KEY) return 'elevenlabs';
  if (process.env.OPENAI_API_KEY) return 'openai';
  return null;
}

export function available() {
  return vendor() !== null;
}

export function unavailableReason() {
  return 'the "cloud" provider needs an API key. Set one and re-run:\n' +
    '    export OPENAI_API_KEY=sk-…        (voices: alloy, echo, fable, nova, shimmer)\n' +
    '    export ELEVENLABS_API_KEY=…       (voice: a voice id from your account)';
}

/**
 * The voices this key can actually use.
 *
 * OpenAI publishes a fixed set, so it can be named. ElevenLabs voices are ids
 * belonging to one account, so there is nothing truthful to list without a
 * second API call — an empty list means "type one", not "there are none".
 */
export function voices() {
  // Ten ids and nothing else. OpenAI publishes no gender or locale for them,
  // and inferring either would be exactly the guess voice-info.mjs refuses.
  return vendor() === 'openai'
    ? ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer']
      .map((id) => ({ id, ...UNKNOWN_VOICE }))
    : [];
}

/** POST and return the audio bytes, with the vendor's own error text on failure. */
async function fetchAudio(text, voice) {
  const which = vendor();
  const req = which === 'elevenlabs'
    ? {
      url: `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=pcm_24000`,
      headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY, 'content-type': 'application/json' },
      body: { text, model_id: process.env.COFISAMPLE_TTS_MODEL || 'eleven_multilingual_v2' },
      raw: 'pcm',
    }
    : {
      url: 'https://api.openai.com/v1/audio/speech',
      headers: {
        authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        'content-type': 'application/json',
      },
      body: {
        model: process.env.COFISAMPLE_TTS_MODEL || 'gpt-4o-mini-tts',
        voice,
        input: text,
        response_format: 'wav',
      },
      raw: 'wav',
    };

  let res;
  try {
    res = await fetch(req.url, {
      method: 'POST', headers: req.headers, body: JSON.stringify(req.body),
    });
  } catch (err) {
    // A network failure here is the single most likely reason a narrate run
    // dies, so it names the offline fallback rather than just the socket error.
    throw new Error(
      `tts(${which}): request failed — ${err.message}\n` +
      '  For an offline run: cofisample narrate --provider say');
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`tts(${which}): HTTP ${res.status} ${res.statusText} — ${detail}`);
  }
  return { bytes: Buffer.from(await res.arrayBuffer()), raw: req.raw, which };
}

/**
 * Speak one line to a mono 48kHz WAV.
 *
 * @param opts { text, voice, outPath }
 * @returns outPath
 */
export async function synthesize(opts) {
  const { text, outPath } = opts;
  const voice = opts.voice || DEFAULT_VOICE;
  const { bytes, raw } = await fetchAudio(text, voice);
  if (bytes.length === 0) throw new Error('tts(cloud): the API returned no audio bytes');

  const tmp = `${outPath}.raw`;
  writeFileSync(tmp, bytes);
  // ElevenLabs' pcm_24000 is headerless, so ffmpeg has to be told the format.
  const inArgs = raw === 'pcm'
    ? ['-f', 's16le', '-ar', '24000', '-ac', '1', '-i', tmp]
    : ['-i', tmp];
  const conv = spawnSync('ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-y', ...inArgs,
      '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', outPath],
    { encoding: 'utf8' });
  if (existsSync(tmp)) rmSync(tmp, { force: true });
  if (conv.status !== 0) {
    throw new Error(`tts(cloud): ffmpeg could not decode the response — ${(conv.stderr || '').trim()}`);
  }
  return outPath;
}
