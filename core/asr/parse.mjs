// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Transcript formats → the one segment shape the rest of cofisample speaks.
 *
 * Every ASR engine emits something different, and none of them emit what
 * subtitles.mjs wants. Rather than let each provider hand back its own shape and
 * make the caller branch on which engine ran, each provider parses into
 * `[{ start, end, text }]` here.
 *
 * Pure by design, and split out from the providers for the usual reason: a
 * timestamp parser is exactly the kind of code that is wrong in one edge case
 * and right everywhere else, and testing it must not require a 1.5GB model.
 */

/** Seconds from an SRT/VTT timestamp. Accepts `,` or `.` as the ms separator. */
export function seconds(timecode) {
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/.exec(String(timecode).trim());
  if (!m) throw new Error(`asr: cannot parse timestamp "${timecode}"`);
  const [, h, mm, ss, ms] = m;
  return Number(h || 0) * 3600 + Number(mm) * 60 + Number(ss)
    + Number(ms.padEnd(3, '0')) / 1000;
}

/**
 * Collapse the whitespace a transcript carries.
 *
 * Whisper prefixes almost every segment with a space, and wraps long ones across
 * lines. Both are display artifacts of the engine, not part of what was said.
 */
function clean(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

/** Segments that survive: non-empty text, finite times, and end after start. */
function usable(segments) {
  return segments.filter((s) =>
    s.text
    && Number.isFinite(s.start) && Number.isFinite(s.end)
    && s.end > s.start);
}

/**
 * whisper.cpp's `--output-json`.
 *
 * Times come as `offsets` in MILLISECONDS. The sibling `timestamps` field holds
 * the same instants as strings; the integers are used because they need no
 * parsing and cannot disagree about the separator.
 */
export function parseWhisperJson(raw) {
  let doc;
  try {
    doc = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch (err) {
    throw new Error(`asr: whisper JSON output could not be parsed — ${err.message}`);
  }
  const list = doc?.transcription;
  if (!Array.isArray(list)) {
    throw new Error(
      'asr: whisper JSON has no "transcription" array — the engine wrote a format\n' +
      '  cofisample does not recognise. Check that the command passes --output-json.');
  }
  return usable(list.map((s) => ({
    start: Number(s.offsets?.from) / 1000,
    end: Number(s.offsets?.to) / 1000,
    text: clean(s.text),
  })));
}

/**
 * OpenAI's `verbose_json`, which is also faster-whisper's and whisperX's shape.
 * Times are already seconds here.
 */
export function parseVerboseJson(raw) {
  let doc;
  try {
    doc = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch (err) {
    throw new Error(`asr: verbose_json output could not be parsed — ${err.message}`);
  }
  const list = doc?.segments;
  if (!Array.isArray(list)) {
    // A plain-text response is the usual cause: the caller asked for the wrong
    // response_format and got a transcript with no timings at all.
    throw new Error(
      'asr: the transcription response carries no "segments" — it was returned\n' +
      '  without timings. Request response_format=verbose_json.');
  }
  return usable(list.map((s) => ({
    start: Number(s.start),
    end: Number(s.end),
    text: clean(s.text),
  })));
}

/**
 * SRT, which is the one output format every ASR tool can emit.
 *
 * This is what makes `asr.command` worth having: any engine that can write an
 * SRT is usable without a cofisample provider being written for it.
 */
export function parseSrt(raw) {
  const blocks = String(raw).replace(/\r\n/g, '\n').trim().split(/\n{2,}/);
  const out = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    // The index line is optional in practice — some tools omit it — so the
    // arrow line is found rather than assumed to be second.
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at === -1) continue;
    const [from, to] = lines[at].split('-->');
    if (!from || !to) continue;
    out.push({
      start: seconds(from),
      end: seconds(to),
      text: clean(lines.slice(at + 1).join(' ')),
    });
  }
  if (out.length === 0) {
    throw new Error(
      'asr: the transcript held no cues. Does the command write an SRT to {out}?');
  }
  return usable(out);
}
