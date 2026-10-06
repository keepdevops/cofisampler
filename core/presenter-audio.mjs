/**
 * When the person in the corner IS the narration.
 *
 * The normal narration path synthesises one clip per caption and fits each to
 * the window the video gives it — the video is the master clock and the speech
 * gives. A recorded human inverts half of that: their delivery cannot be sped up
 * to fit without the pip visibly falling out of sync with their own voice. So
 * this path does not fit anything. It takes the take as recorded, lays it at
 * t=0, and pads or trims against the base.
 *
 * Split from narrate.mjs rather than branching inside it: none of the clip
 * cache, the voice resolution or the tempo fitting over there applies here, and
 * interleaving two routes with nothing in common but a filename made both harder
 * to follow than either is alone.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { probeDuration, assembleTrack } from './audio.mjs';
import { cuesFromTimeline, cuesFromTranscript, chunkCues, toSrt, toVtt } from './subtitles.mjs';
import { freshOutput } from './stamp.mjs';
import { resolveProvider as resolveAsr, noProviderReason } from './asr/index.mjs';

/** Kept beside narrate.mjs's copies: both routes write the same two filenames. */
const NARRATION_AUDIO = 'narration.m4a';
const NARRATION_REPORT = 'narration.json';

/** How far the take may run past the base before it is worth a warning. */
export const OVERRUN_TOLERANCE = 0.1;

/**
 * What to do with a take of this length against a base of that length.
 *
 * Pure, so the decision is testable without a webcam clip. Trimming is the only
 * option that keeps render.sh's ±0.5s staleness guard satisfied, but a trim that
 * cuts a person off mid-sentence is a defect in the finished video, not a
 * detail — so it is reported with the number of seconds lost, the same way an
 * over-long TTS line is.
 *
 * @returns { action: 'pad'|'exact'|'trim', overrun }
 */
export function fitPresenterAudio(clipSeconds, baseSeconds) {
  if (!(clipSeconds > 0)) {
    throw new Error(`presenter-audio: the take has no duration (${clipSeconds}s)`);
  }
  if (!(baseSeconds > 0)) {
    throw new Error(`presenter-audio: the base video has no duration (${baseSeconds}s)`);
  }
  const overrun = Number((clipSeconds - baseSeconds).toFixed(3));
  if (overrun > OVERRUN_TOLERANCE) return { action: 'trim', overrun };
  if (overrun < -OVERRUN_TOLERANCE) return { action: 'pad', overrun };
  return { action: 'exact', overrun };
}

/** Does this file carry an audio stream? Unlike manifest.mjs's, a probe failure throws. */
export function audioStreamOf(file) {
  const r = spawnSync('ffprobe',
    ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_name',
      '-of', 'csv=p=0', file],
    { encoding: 'utf8' });
  if (r.error) throw new Error(`presenter-audio: could not run ffprobe — ${r.error.message}`);
  if (r.status !== 0) {
    throw new Error(`presenter-audio: ffprobe failed on ${file} — ${(r.stderr || '').trim()}`);
  }
  const codec = (r.stdout || '').trim().split('\n')[0] || '';
  return codec || null;
}

/**
 * Pull the voice out of the webcam clip as mono 48kHz PCM.
 *
 * The same format every TTS provider is required to emit, so everything
 * downstream — assembleTrack, the loudnorm pass, the AAC encode — is the code
 * path the synthesised route already exercises, not a parallel one.
 */
export function extractVoice(source, outPath) {
  const r = spawnSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', source,
    '-vn', '-map', '0:a:0',
    '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le',
    outPath,
  ], { encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(
      `presenter-audio: could not extract audio from ${source} — ${(r.stderr || '').trim()}`);
  }
  return outPath;
}

/**
 * Build work/narration.m4a from the presenter's own voice.
 *
 * @param opts { work, source, base, duration, log }
 * @returns { voicePath, clipSeconds, action, overrun, codec }
 */
export function buildPresenterTrack(opts) {
  const { work, source, duration, log } = opts;
  if (!source) throw new Error('presenter-audio: no presenter clip given');
  if (!existsSync(source)) {
    throw new Error(
      `presenter-audio: presenter clip not found: ${source}\n` +
      '  Point "presenter.source" at the webcam recording, or set\n' +
      '  "presenter.audio" back to "none" to narrate with a synthesised voice.');
  }

  const codec = audioStreamOf(source);
  if (!codec) {
    throw new Error(
      `presenter-audio: ${source} has no audio stream, but "presenter.audio" is\n` +
      '  "narration" — there is no voice in this clip to narrate with. Either\n' +
      '  re-record with the microphone armed, or set "presenter.audio" to "none".');
  }

  const dir = join(work, 'presenter');
  mkdirSync(dir, { recursive: true });
  const voicePath = join(dir, 'voice.wav');
  extractVoice(source, voicePath);

  const clipSeconds = probeDuration(voicePath);
  const fit = fitPresenterAudio(clipSeconds, duration);

  log(`▸ voice: the presenter's own (${codec}, ${clipSeconds.toFixed(3)}s), ` +
      `base ${duration.toFixed(3)}s`);
  if (fit.action === 'trim') {
    // Loud, and specific about the cost: the fix is a longer demo, and the
    // person needs to know how much longer.
    log(`  ⚠ the take runs ${fit.overrun.toFixed(2)}s past the end of the video —`);
    log(`      the last ${fit.overrun.toFixed(2)}s of speech will be cut off.`);
    log('      Add hold time to the closing beats in beats.json, or trim the take.');
  } else if (fit.action === 'pad') {
    log(`  the take is ${Math.abs(fit.overrun).toFixed(2)}s short — padded with silence`);
  }

  // One clip at t=0 through the same assembler the synthesised path uses: it
  // already pads with apad and pins the result to exactly `duration` with -t,
  // which is both halves of what this needs.
  assembleTrack({
    clips: [{ path: voicePath, start: 0 }],
    duration,
    outPath: join(work, NARRATION_AUDIO),
  });

  return { voicePath, clipSeconds: Number(clipSeconds.toFixed(3)), codec, ...fit };
}

/**
 * The presenter narrates: their recorded voice becomes the track, and the
 * sidecars become a transcript of it.
 *
 * The burned-in caption cards are deliberately NOT touched. They stay the
 * authored beat text, because they are terse, designed, and are what carries a
 * video autoplaying muted — which is most of where these files end up. The
 * sidecars are the accessibility and indexing artifact and must match the actual
 * words. The two diverging is the point, not an oversight.
 *
 * @param opts { work, dist, base, duration, timeline, presenter, asr, dryRun, log }
 */
export async function runPresenterNarration(opts) {
  const { work, dist, base, duration, timeline, presenter, log } = opts;

  // Resolved before anything is written, for the same reason the TTS path
  // resolves its provider up front: a run that will fail on a missing model
  // should fail having produced nothing.
  const asrConfig = presenter.asr || {};
  const asr = resolveAsr(opts.asr ?? asrConfig.provider ?? 'auto', asrConfig);
  if (!asr && (opts.asr ?? asrConfig.provider) !== 'none') {
    log('  ⚠ no transcriber available — the sidecars will fall back to the beat text,');
    log('      which is what was WRITTEN, not what the presenter actually said:');
    log(noProviderReason(asrConfig).split('\n').map((l) => `    ${l}`).join('\n'));
  }

  if (opts.dryRun) {
    log(`▸ presenter: ${presenter.source}`);
    log(`▸ transcriber: ${asr ? asr.describe(asrConfig) : 'none — falling back to beat text'}`);
    log(`▸ base ${duration.toFixed(3)}s`);
    log('▸ --dry-run: nothing extracted, nothing written');
    return { dryRun: true, source: 'presenter' };
  }

  const track = buildPresenterTrack({
    work, source: presenter.source, base, duration, log,
  });

  // ── Sidecars ────────────────────────────────────────────────────────────────
  let cues;
  let transcript = null;
  if (asr) {
    log(`  transcribing with ${asr.name} (${asr.describe(asrConfig)})…`);
    const segments = await asr.transcribe({
      audioPath: track.voicePath,
      language: asrConfig.language,
      config: asrConfig,
    });
    cues = chunkCues(cuesFromTranscript(segments), asrConfig);
    transcript = { provider: asr.name, engine: asr.describe(asrConfig), segments: segments.length };
    log(`  ${segments.length} segment(s) → ${cues.length} cue(s)`);
  } else {
    cues = cuesFromTimeline(timeline);
  }

  if (dist) {
    mkdirSync(dist, { recursive: true });
    // Not through last run's symlink — see freshOutput in stamp.mjs.
    for (const n of ['hero.srt', 'hero.vtt']) freshOutput(join(dist, n));
    writeFileSync(join(dist, 'hero.srt'), toSrt(cues));
    writeFileSync(join(dist, 'hero.vtt'), toVtt(cues));
    log(`✓ dist/hero.srt + dist/hero.vtt — ${cues.length} cue(s)` +
        (transcript ? ' from the transcript' : ' from the beat text'));
  }

  const out = {
    source: 'presenter',
    clip: presenter.source,
    codec: track.codec,
    take: track.clipSeconds,
    fit: track.action,
    ...(track.action === 'trim' ? { truncated: track.overrun } : {}),
    ...(transcript ? { transcript } : {}),
    // render.sh compares these against the base it is about to encode and
    // refuses the mux if they disagree. Stamped identically to the TTS path so
    // that guard does not have to know which route produced the track.
    base,
    duration: Number(duration.toFixed(3)),
    cues: cues.map((c) => ({ id: c.id, start: c.start, end: c.end, text: c.text })),
    // A trimmed take is a real defect in the finished video, so it surfaces
    // through the same channel render.sh already prints overruns from.
    overruns: track.action === 'trim' ? ['presenter-take'] : [],
  };
  writeFileSync(join(work, NARRATION_REPORT), `${JSON.stringify(out, null, 2)}\n`);

  log(`✓ work/${NARRATION_AUDIO} — the presenter's voice, ${duration.toFixed(3)}s`);
  log('  next:  cofisample render');
  return out;
}
