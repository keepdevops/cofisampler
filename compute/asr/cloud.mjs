// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Hosted transcription: OpenAI's Whisper endpoint, over plain `fetch`.
 *
 * Dependency-free for the same reason compute/tts/cloud.mjs is — this is one
 * multipart POST returning JSON, and a vendor SDK would be cofisample's second npm
 * dependency for it.
 *
 * `verbose_json` rather than the default: the plain response is a wall of text
 * with no timings, which is useless for a subtitle file. Segment timings are the
 * whole reason this stage exists.
 *
 * Note what this sends: the presenter's voice, to a third party. The local
 * provider is tried first by the registry precisely so that is a choice someone
 * makes rather than a default they discover afterwards.
 */

import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseVerboseJson } from './parse.mjs';

export const name = 'cloud';

const DEFAULT_MODEL = 'whisper-1';

export function available() {
  return Boolean(process.env.OPENAI_API_KEY);
}

export function unavailableReason() {
  return 'the "cloud" transcriber needs an API key. Set one and re-run:\n' +
    '    export OPENAI_API_KEY=sk-…\n' +
    '  Note this uploads the presenter\'s audio to OpenAI. For a local\n' +
    '  transcript instead:  brew install whisper-cpp';
}

/**
 * Transcribe one audio file.
 *
 * @param opts { audioPath, language, config }
 * @returns [{ start, end, text }]
 */
export async function transcribe(opts = {}) {
  const config = opts.config || {};
  const model = config.model || process.env.COFISAMPLE_ASR_MODEL || DEFAULT_MODEL;

  const form = new FormData();
  // Blob rather than the stream: FormData needs a known size, and a narration
  // track is small enough that holding it in memory is not worth a chunked
  // upload's complexity.
  form.append('file', new Blob([readFileSync(opts.audioPath)]), basename(opts.audioPath));
  form.append('model', model);
  form.append('response_format', 'verbose_json');
  if (opts.language || config.language) {
    form.append('language', opts.language || config.language);
  }

  let res;
  try {
    res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: form,
    });
  } catch (err) {
    throw new Error(
      `asr(cloud): request failed — ${err.message}\n` +
      '  For an offline transcript: cofisample narrate --asr local');
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`asr(cloud): HTTP ${res.status} ${res.statusText} — ${detail}`);
  }
  return parseVerboseJson(await res.text());
}

/** What actually ran, for the provenance stamped into narration.json. */
export const describe = (config = {}) =>
  `openai ${config.model || process.env.COFISAMPLE_ASR_MODEL || DEFAULT_MODEL}`;
