/**
 * Timeline → subtitle sidecars (SRT and WebVTT).
 *
 * cofisample burns its captions into the pixels, which is the right call for a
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
    throw new Error('subtitles: timeline has no beats array — run "cofisample capture"');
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

/**
 * Transcript segments → cues.
 *
 * The shape is already almost right — an ASR provider hands back
 * `{ start, end, text }` — so this only supplies the ids. Ids are positional
 * (`t01`, `t02`) rather than beat ids because a transcript's segments have no
 * relationship to the beats: the person talking crosses beat boundaries mid
 * sentence, which is the entire reason the sidecars stopped being derived from
 * the beat text.
 */
export function cuesFromTranscript(segments) {
  if (!Array.isArray(segments)) {
    throw new Error('subtitles: transcript is not an array of segments');
  }
  const cues = [];
  for (const s of segments) {
    const start = Number(s?.start);
    const end = Number(s?.end);
    const text = typeof s?.text === 'string' ? s.text.replace(/\s+/g, ' ').trim() : '';
    if (!text || !Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (end - start < CUE_MIN_SECONDS) continue;
    cues.push({ id: `t${String(cues.length + 1).padStart(2, '0')}`, start, end, text });
  }
  return cues;
}

/**
 * Split cues that are too long to read, and drop the ones too short to see.
 *
 * Whisper emits whatever length its segmenter decided on, which is regularly a
 * 20-second sentence. A caption box shows two or three lines; anything past that
 * is either clipped by the player or scrolls past faster than it can be read.
 *
 * Split points are chosen at sentence ends first, then at word boundaries, and
 * the time is apportioned by character count. That last part is an approximation
 * — nobody speaks at a uniform rate — but it is within a fraction of a second on
 * pieces this short, and the alternative is word-level timings that not every
 * provider returns.
 */
export function chunkCues(cues, opts = {}) {
  const maxChars = opts.maxChars ?? 84;
  const maxSeconds = opts.maxSeconds ?? 6;
  const out = [];

  for (const cue of cues) {
    const pieces = splitText(cue.text, maxChars);
    const span = cue.end - cue.start;
    const total = pieces.reduce((n, p) => n + p.length, 0) || 1;

    // Over-long in TIME but not in text still splits: a short line held for
    // fifteen seconds reads as a stuck caption.
    const parts = pieces.length === 1 && span > maxSeconds
      ? splitText(cue.text, Math.max(1, Math.ceil(cue.text.length / Math.ceil(span / maxSeconds))))
      : pieces;
    const chars = parts.reduce((n, p) => n + p.length, 0) || total;

    let at = cue.start;
    for (const part of parts) {
      const end = Math.min(cue.end, at + (span * part.length) / chars);
      if (end - at >= CUE_MIN_SECONDS || parts.length === 1) {
        out.push({ id: `t${String(out.length + 1).padStart(2, '0')}`, start: at, end, text: part });
      }
      at = end;
    }
  }
  return out;
}

/** A piece this far under the limit is not worth its own cue. */
const RUNT_RATIO = 0.35;

/**
 * Wrap into balanced pieces, preferring sentence ends.
 *
 * Balanced, NOT greedy. Filling each piece to the limit and starting a new one
 * when it overflows leaves the remainder as the last piece, which is regularly a
 * single word — and since chunkCues apportions time by character count, a
 * one-word piece becomes a caption held for a quarter of a second. Real output
 * from a real transcript, before this was balanced:
 *
 *   2  00:00:04,644 --> 00:00:04,920  entry
 *
 * Choosing the piece COUNT first and dividing evenly avoids that by
 * construction; the merge pass at the end catches what the sentence-break
 * preference can still leave behind.
 */
function splitText(text, maxChars) {
  if (text.length <= maxChars) return [text];
  const words = text.split(/\s+/).filter(Boolean);
  const pieces = Math.ceil(text.length / maxChars);
  const target = Math.ceil(text.length / pieces);

  const out = [];
  let cur = '';
  for (const word of words) {
    const next = cur ? `${cur} ${word}` : word;
    const onLast = out.length === pieces - 1;
    // The last piece takes whatever is left, up to the hard limit — breaking it
    // to hit the target is what manufactures a runt.
    if (cur && next.length > (onLast ? maxChars : target)) {
      out.push(cur);
      cur = word;
      continue;
    }
    cur = next;
    // A full stop is the least disruptive place to break — a caption that ends
    // on one reads as complete — but only once the piece has earned it.
    if (!onLast && /[.!?]["')\]]?$/.test(word) && cur.length >= target * 0.6) {
      out.push(cur);
      cur = '';
    }
  }
  if (cur) out.push(cur);

  // Backwards, so a merge can cascade: fold any remaining runt into its
  // predecessor whenever the result still fits.
  for (let i = out.length - 1; i > 0; i--) {
    if (out[i].length < maxChars * RUNT_RATIO
        && out[i - 1].length + out[i].length + 1 <= maxChars) {
      out[i - 1] = `${out[i - 1]} ${out[i]}`;
      out.splice(i, 1);
    }
  }
  return out;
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
