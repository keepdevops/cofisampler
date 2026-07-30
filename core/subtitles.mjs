/**
 * Timeline → subtitle sidecars (SRT and WebVTT).
 *
 * herocap burns its captions into the pixels, which is the right call for a
 * feed that autoplays muted — but a burned-in caption is invisible to screen
 * readers, to search indexes, and to the platforms that want a real caption
 * file. LinkedIn accepts an SRT alongside a native video upload; Cloudflare
 * Stream takes WebVTT through its captions API. Both are derivable from data
 * work/timeline.json already holds, so they cost one pure module.
 *
 * Pure by design: no I/O here, so the timecode arithmetic and the text-fallback
 * chain are directly testable without ffmpeg, a browser, or a TTS voice.
 */

/** A cue's text is what is SPOKEN, which is not always what is on screen. */
export const CUE_MIN_SECONDS = 0.2;

/**
 * `hh:mm:ss,mmm` for SRT, `hh:mm:ss.mmm` for VTT — the separator is the only
 * difference between the two formats' timestamps.
 *
 * @param seconds  non-negative; negatives clamp to 0 rather than emitting
 *                 "00:00:-1,000", which players parse as a cue that never shows.
 */
export function timecode(seconds, sep = ',') {
  if (!Number.isFinite(seconds)) {
    throw new Error(`subtitles: timecode needs a finite number, got ${seconds}`);
  }
  const t = Math.max(0, seconds);
  // Round to milliseconds FIRST, then decompose. Decomposing first lets 59.9996
  // round up to "60" in the seconds field and produce 00:00:60,000.
  const totalMs = Math.round(t * 1000);
  const ms = totalMs % 1000;
  const totalSec = (totalMs - ms) / 1000;
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  const p2 = (n) => String(n).padStart(2, '0');
  return `${p2(h)}:${p2(m)}:${p2(s)}${sep}${String(ms).padStart(3, '0')}`;
}

/**
 * The text a beat should speak, or null if it should stay silent.
 *
 * Captions are written to be read at a glance, so they are terse — a beat whose
 * caption is just the product name reads correctly on screen and badly aloud.
 * `narration` is the escape hatch:
 *
 *   narration: 'Meet Ledgerly.'   speak this instead of the caption
 *   narration: false              this beat is silent
 *   (absent)                      fall back to the caption
 */
export function spokenText(beat) {
  if (!beat) return null;
  if (beat.narration === false) return null;
  const raw = beat.narration != null && beat.narration !== true
    ? beat.narration
    : beat.caption;
  if (typeof raw !== 'string') return null;
  // Collapse the whitespace a multi-line JSON caption carries: an SRT cue may
  // wrap, but a TTS engine reading "\n" aloud pauses in the wrong place.
  const text = raw.replace(/\s+/g, ' ').trim();
  return text.length > 0 ? text : null;
}

/**
 * Every beat that has something to say, as `{ id, start, end, text }`.
 *
 * Beats degap collapsed to near-zero length are dropped: their caption is
 * already skipped by overlay.mjs, and a 0.0s cue is a subtitle no one can read
 * and a TTS clip with nowhere to fit.
 */
export function cuesFromTimeline(timeline) {
  const beats = timeline?.beats;
  if (!Array.isArray(beats)) {
    throw new Error('subtitles: timeline has no beats array — run "herocap capture"');
  }
  const cues = [];
  for (const beat of beats) {
    const text = spokenText(beat);
    if (text == null) continue;
    const start = Number(beat.start);
    const end = Number(beat.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (end - start < CUE_MIN_SECONDS) continue;
    cues.push({ id: beat.id, start, end, text });
  }
  return cues;
}

/** SRT is 1-indexed, blank-line delimited, and wants CRLF-tolerant plain text. */
export function toSrt(cues) {
  if (cues.length === 0) return '';
  return `${cues.map((c, i) =>
    `${i + 1}\n${timecode(c.start, ',')} --> ${timecode(c.end, ',')}\n${c.text}`,
  ).join('\n\n')}\n`;
}

/**
 * WebVTT. `&` and `<` are escaped because the format treats `<` as the start of
 * a cue tag — an unescaped one silently swallows the rest of the line.
 */
export function toVtt(cues) {
  const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const body = cues.map((c) =>
    `${c.id ? `${c.id}\n` : ''}${timecode(c.start, '.')} --> ${timecode(c.end, '.')}\n${escape(c.text)}`,
  );
  return `WEBVTT\n\n${body.join('\n\n')}${body.length ? '\n' : ''}`;
}
