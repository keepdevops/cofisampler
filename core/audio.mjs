/**
 * The ffmpeg half of narration: measuring clips, fitting them to their window,
 * and laying them onto one track.
 *
 * Split from narrate.mjs so the fitting arithmetic — the part with a real
 * decision in it — is testable without spawning a TTS engine.
 */

import { spawnSync } from 'node:child_process';

/** Silence held after a line before the next may start, so speech does not collide. */
export const TAIL_GAP = 0.15;

/** ffmpeg's single-pass atempo range. Beyond 2.0 needs chained filters. */
const ATEMPO_MAX = 2.0;

/**
 * Normalise the finished track to a fixed loudness.
 *
 * Engines disagree about level by a lot — measured on the same seven lines,
 * Kokoro came out 5.7 dB quieter than macOS `say`. Without this, how loud a
 * published video is depends on which voice was configured, which is not a
 * thing the person choosing a voice is deciding.
 *
 * -16 LUFS with 1.5 dB of true-peak headroom is the usual target for spoken web
 * audio, and sits under what the platforms normalise to, so nothing turns it
 * down again on the way in. Single-pass: a second analysis pass would be more
 * exact, and the difference is inaudible on speech this short.
 */
const LOUDNORM = 'loudnorm=I=-16:TP=-1.5:LRA=11';

/** Duration in seconds of any media file, via ffprobe. */
export function probeDuration(path) {
  const r = spawnSync('ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path],
    { encoding: 'utf8' });
  if (r.error) throw new Error(`audio: could not run ffprobe — ${r.error.message}`);
  if (r.status !== 0) {
    throw new Error(`audio: ffprobe failed on ${path} — ${(r.stderr || '').trim()}`);
  }
  const d = Number.parseFloat((r.stdout || '').trim());
  if (!Number.isFinite(d)) throw new Error(`audio: ffprobe reported no duration for ${path}`);
  return d;
}

/**
 * How much to speed a clip up so it lands inside its window.
 *
 * The video timeline is never re-timed to accommodate narration — the overlay
 * filter graph, the degapped cut, the chapters and the poster all depend on
 * those timings, and render.sh already carries a guard for what happens when
 * they disagree. So when a line is too long, the SPEECH gives, not the video.
 *
 * The give is bounded: past ~1.35× a voice stops sounding brisk and starts
 * sounding panicked. A line that cannot fit inside the clamp is reported as an
 * overrun for the caller to warn about, never silently squeezed or truncated.
 *
 * @returns { factor, fits, overrun }  overrun is seconds still over, after the
 *          clamped speed-up; 0 when the line fits.
 */
export function fitTempo(clipSeconds, windowSeconds, maxTempo = 1.35) {
  if (!(clipSeconds > 0)) return { factor: 1, fits: true, overrun: 0 };
  if (!(windowSeconds > 0)) {
    return { factor: 1, fits: false, overrun: clipSeconds };
  }
  if (clipSeconds <= windowSeconds) return { factor: 1, fits: true, overrun: 0 };

  const needed = clipSeconds / windowSeconds;
  const cap = Math.min(Math.max(1, maxTempo), ATEMPO_MAX);
  const factor = Math.min(needed, cap);
  const after = clipSeconds / factor;
  const overrun = Math.max(0, after - windowSeconds);
  return {
    factor: Number(factor.toFixed(4)),
    fits: overrun < 0.01,
    overrun: Number(overrun.toFixed(3)),
  };
}

/** Re-time one clip in place-ish (in → out). A factor of 1 is a no-op copy. */
export function applyTempo(inPath, outPath, factor) {
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', inPath];
  if (factor !== 1) args.push('-filter:a', `atempo=${factor}`);
  args.push('-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', outPath);
  const r = spawnSync('ffmpeg', args, { encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`audio: atempo=${factor} failed on ${inPath} — ${(r.stderr || '').trim()}`);
  }
  return outPath;
}

/**
 * The filter graph that lays every clip at its own start time onto one track.
 *
 * adelay pads the front of each clip with silence, amix sums them, and apad +
 * -t pin the result to exactly the video's length. That last part matters: a
 * track even slightly longer than the video makes some players report a
 * duration the video cannot seek to, and one shorter makes ffmpeg's -shortest
 * truncate the picture.
 *
 * normalize=0 because amix's default divides every input by the input count —
 * with 8 beats that is an 8× attenuation of speech that is never overlapping
 * in the first place.
 */
export function mixGraph(clips) {
  const delayed = clips.map((c, i) =>
    `[${i}:a]adelay=${Math.max(0, Math.round(c.start * 1000))}:all=1[d${i}]`);
  const chain = clips.map((_, i) => `[d${i}]`).join('');
  return `${delayed.join(';')};${chain}amix=inputs=${clips.length}:normalize=0:` +
    `dropout_transition=0[mixed];[mixed]${LOUDNORM},apad[aout]`;
}

/**
 * Mix the fitted clips into one AAC track of exactly `duration` seconds.
 *
 * @param opts { clips: [{ path, start }], duration, outPath }
 */
export function assembleTrack(opts) {
  const { clips, duration, outPath } = opts;
  if (!Array.isArray(clips) || clips.length === 0) {
    throw new Error('audio: assembleTrack got no clips');
  }
  if (!(duration > 0)) throw new Error(`audio: assembleTrack got a bad duration (${duration})`);

  const args = ['-hide_banner', '-loglevel', 'error', '-y'];
  for (const c of clips) args.push('-i', c.path);
  args.push(
    '-filter_complex', mixGraph(clips),
    '-map', '[aout]', '-t', duration.toFixed(3),
    '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '1',
    outPath,
  );
  const r = spawnSync('ffmpeg', args, { encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`audio: could not assemble ${outPath} — ${(r.stderr || '').trim()}`);
  }
  return outPath;
}
