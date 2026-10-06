/**
 * Stage 2.5 of the pipeline: speak the captions.
 *
 *   cofisample narrate [--work work] [--dist dist] [--provider say] [--voice V]
 *
 * Consumes  work/timeline.json  and produces:
 *
 *   work/narration.m4a   AAC, exactly as long as the base video
 *   work/narration.json  the fit report — per-cue tempo, overruns, provenance
 *   dist/hero.srt        for LinkedIn's native caption upload
 *   dist/hero.vtt        for Cloudflare Stream and the player's <track>
 *
 * Runs AFTER degap, never before: degap re-times every beat onto the shortened
 * cut, so narration generated first would be laid against times that no longer
 * exist. The staleness guard below refuses that case rather than producing a
 * video whose voice drifts a few seconds off its captions.
 *
 * The burned-in caption cards are untouched. They are what carries the message
 * where video autoplays muted, which is most places these files end up.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { cuesFromTimeline, sidecarCues, toSrt, toVtt } from './subtitles.mjs';
import { freshOutput } from './stamp.mjs';
import { probeDuration, fitTempo, applyTempo, assembleTrack, TAIL_GAP } from './audio.mjs';
import { resolveProvider } from './tts/index.mjs';
import { runPresenterNarration } from './presenter-audio.mjs';
import { resolveCast, planSpeakers, collapseCast, castSummary } from './cast.mjs';
import { collapsesCast } from './voice.mjs';
import { synthesizeAll } from './narrate-synth.mjs';
import { isLevellingRun, levelClip, reportUnderLevel } from './narrate-level.mjs';

export const NARRATION_AUDIO = 'narration.m4a';
export const NARRATION_REPORT = 'narration.json';

/** Defaults a profile's `narration` block overrides. */
export const DEFAULTS = { provider: 'auto', voice: null, rate: 170, maxTempo: 1.35 };

/**
 * The base video render.sh will use, picked by the same rule it applies, so the
 * track we build is exactly as long as the picture it gets muxed into.
 */
const DEGAPPED = 'base.degapped.mp4';
const RAW = 'base.webm';

/**
 * The files that can BE the cut, in the order render.sh prefers them.
 *
 * Exported because `revoice` has to ask the same question before it starts, and
 * asking it with its own copy of these two names is how the two answers drifted
 * apart: revoice required the degapped cut outright, while degap writes one only
 * when there was dead air to remove. On a tight capture there is none — "no
 * dead-air gaps recorded" is a success — so Re-voice was refused for every
 * gapless take, including the bundled demo profile, and the refusal named
 * `cofisample build`, which can never produce that file.
 */
export const CUT_NAMES = [DEGAPPED, RAW];

/** Is there anything here to re-voice at all? Asked before any stage runs. */
export function hasCut(work) {
  return CUT_NAMES.some((f) => existsSync(join(work, f)));
}

function baseVideo(work, timeline) {
  const cut = join(work, DEGAPPED);
  if (existsSync(cut)) {
    if (timeline.degapped !== true) {
      throw new Error(
        `${cut} exists but ${join(work, 'timeline.json')} is not marked degapped — it is\n` +
        '  left over from an earlier run and its frames do not match these beats.\n' +
        '  Either run "cofisample degap" for this take, or delete the stale cut:\n' +
        `      rm ${cut}`);
    }
    return cut;
  }
  const raw = join(work, RAW);
  if (!existsSync(raw)) throw new Error(`missing ${raw} — run: cofisample capture`);
  return raw;
}

/**
 * How long each line may run: up to the next spoken line, less a tail gap.
 *
 * Not `end - start`. A beat is often followed by one that says nothing, and
 * borrowing that silence is what lets a line breathe instead of being sped up
 * to fit a window it never actually contended for.
 */
function windows(cues, duration) {
  return cues.map((c, i) => {
    const limit = i + 1 < cues.length ? cues[i + 1].start : duration;
    return Math.max(0, limit - c.start - TAIL_GAP);
  });
}

/**
 * Which voice to use, and whether the profile's was dropped on the way.
 *
 * Voice names belong to an engine: "Samantha" is a macOS `say` voice and means
 * nothing to Kokoro, which refuses it outright. So `--provider` overriding the
 * profile's own also drops the profile's voice, rather than handing a name to
 * an engine that never heard of it.
 *
 * The drop is reported, not silent — a quietly substituted voice on a public
 * render is exactly the kind of thing this module refuses elsewhere.
 *
 * @returns { voice, dropped }  dropped is the ignored name, or null
 */
export function resolveVoice(opts = {}, config = {}, provider = {}) {
  const overridden = Boolean(
    opts.provider && opts.provider !== 'auto'
    && config.provider && opts.provider !== config.provider);
  const voice = opts.voice
    || (overridden ? null : config.voice)
    || provider.DEFAULT_VOICE
    || null;
  return {
    voice,
    dropped: overridden && config.voice && !opts.voice ? config.voice : null,
  };
}

/**
 * Cache key: re-synthesising an unchanged line is a needless API call.
 *
 * Keyed on the SPEAKER, not on the run's single voice — with a cast, moving a
 * line from the narrator to the customer must re-synthesise it rather than
 * silently reuse the narrator's audio.
 */
export function clipName(cue, speaker, rate) {
  const h = createHash('sha1')
    .update(`${cue.text}\0${speaker.voice ?? ''}\0${rate}\0${speaker.provider ?? ''}`)
    .digest('hex').slice(0, 10);
  return `${cue.id}-${h}.wav`;
}

/** Drop clips from earlier runs so the cache cannot grow without bound. */
function sweep(dir, keep) {
  for (const f of readdirSync(dir)) {
    if (!keep.has(f)) rmSync(join(dir, f), { force: true });
  }
}

/**
 * Speak the timeline.
 *
 * @param opts { work, dist, provider, voice, rate, maxTempo, presenter, asr, dryRun, log }
 * @returns the report also written to work/narration.json
 */
export async function runNarrate(opts = {}) {
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const work = opts.work;
  if (!work) throw new Error('narrate: no work directory given');
  const dist = opts.dist || null;

  const tlPath = join(work, 'timeline.json');
  if (!existsSync(tlPath)) throw new Error(`missing ${tlPath} — run: cofisample capture`);
  const timeline = JSON.parse(readFileSync(tlPath, 'utf8'));

  const base = baseVideo(work, timeline);
  const duration = probeDuration(base);

  // ── The presenter speaks for themselves ─────────────────────────────────────
  // A recorded human replaces the synthesised voice entirely: no clip cache, no
  // voice resolution, no tempo fitting — none of it has a meaning when the
  // delivery is already on tape. Handled before the TTS path is even set up so a
  // missing clip fails having synthesised nothing.
  const presenter = opts.presenter || null;
  if (presenter?.enabled && presenter.audio === 'narration') {
    return runPresenterNarration({
      work, dist, base, duration, timeline, presenter, log,
      dryRun: opts.dryRun, asr: opts.asr,
    });
  }

  const cues = cuesFromTimeline(timeline);
  if (cues.length === 0) {
    throw new Error(
      'narrate: no beat has anything to say. Give a beat a "caption", or a\n' +
      '  "narration" string in beats.json if its caption is too terse to speak.');
  }

  const maxTempo = Number(opts.maxTempo ?? DEFAULTS.maxTempo);
  const rate = Number(opts.rate ?? DEFAULTS.rate);
  const room = windows(cues, duration);

  // Resolved BEFORE anything is written: a run that is going to fail on a
  // missing API key should fail having produced nothing, rather than leaving
  // half its outputs behind for the next stage to pick up as if they were whole.
  // The config goes in because a provider's usability can depend on it — the
  // local engine reads its command and model paths from there.
  const config = opts.config || {};
  const provider = resolveProvider(opts.provider ?? DEFAULTS.provider, config);

  const picked = resolveVoice(opts, config, provider);
  if (picked.dropped) {
    log(`  ▸ ignoring the profile's "${picked.dropped}" — that is a ${config.provider} voice, ` +
        `and this run is ${provider.name}`);
  }

  // The cast, or a cast of zero — a profile with no `cast` resolves to exactly
  // the single speaker it produces today.
  let cast = resolveCast({ ...config, provider: provider.name, voice: picked.voice });

  // An explicit --voice/--provider means "give me the single-voice version".
  // Said out loud: silently flattening a conversation is the failure this
  // whole module refuses elsewhere. See core/voice.mjs collapsesCast.
  if (cast.size > 0 && collapsesCast(opts, config)) {
    cast = collapseCast(cast, { provider: provider.name, voice: picked.voice });
    log(`  ▸ cast of ${cast.size} overridden — every line in ` +
        `${provider.name}/${picked.voice ?? 'default'}`);
  }

  const planned0 = planSpeakers(cues, cast);

  // Every engine the cast needs, resolved BEFORE anything is written — a run
  // that is going to fail on a missing API key must fail having synthesised
  // nothing, rather than leaving half its outputs for the next stage to pick
  // up as if they were whole.
  const providers = new Map([[provider.name, provider]]);
  for (const { speaker } of planned0) {
    const name = speaker.provider ?? provider.name;
    if (!providers.has(name)) providers.set(name, resolveProvider(name, config));
  }

  const voice = picked.voice;
  log(`▸ voice: ${castSummary(cast)} at ${rate} wpm, base ${duration.toFixed(3)}s`);

  if (opts.dryRun) {
    for (const [i, { cue, speaker }] of planned0.entries()) {
      log(`  ${String(cue.id).padEnd(12)} ${cue.start.toFixed(2)}s  ${room[i].toFixed(2)}s room  ` +
          `${speaker.provider ?? provider.name}/${speaker.voice ?? 'default'}  ` +
          `"${cue.text.slice(0, 52)}"`);
    }
    log('▸ --dry-run: nothing synthesised, nothing written');
    return { dryRun: true, cues: cues.length };
  }

  // ── Synthesise, then fit each line to its window ────────────────────────────
  const clipDir = join(work, 'narration');
  mkdirSync(clipDir, { recursive: true });
  const keep = new Set();
  const clips = [];
  const report = [];
  const tight = [];

  // Every clip path is resolved up front so the ones that are actually missing
  // can go through the engine in a single pass. The cache is what makes that
  // worth doing: re-running after a caption edit re-synthesises one line.
  const planned = planned0.map(({ cue, speaker }) => {
    const resolved = { provider: speaker.provider ?? provider.name, voice: speaker.voice };
    const rawName = clipName(cue, resolved, rate);
    keep.add(rawName);
    return { cue, speaker: resolved, rawPath: join(clipDir, rawName) };
  });

  const missing = planned.filter((p) => !existsSync(p.rawPath));
  const cached = planned.length - missing.length;
  if (missing.length > 0) {
    log(`  synthesising ${missing.length} line(s)` + (cached ? `, ${cached} cached` : ''));
    await synthesizeAll(providers, missing, { rate, config, log });
  } else {
    // Said out loud: an unchanged run that prints nothing between "voice:" and
    // the finished track looks like it skipped the engine by accident.
    log(`  all ${planned.length} line(s) unchanged — reusing cached audio`);
  }

  // Levelled only when the run actually mixes voices — see narrate-level.mjs
  // for why loudnorm on the finished mix cannot do this job. A single-voice
  // run skips it entirely and keeps exactly today's audio (applyTempo's
  // gainDb=0 leaves its ffmpeg argv unchanged).
  const mixed = isLevellingRun(planned.map((p) => p.speaker));
  if (mixed) log('  ▸ levelling each line to -16 LUFS — this cut mixes voices');

  const underLevel = [];

  for (const [i, { cue, speaker, rawPath }] of planned.entries()) {
    const spoken = probeDuration(rawPath);
    const fit = fitTempo(spoken, room[i], maxTempo);

    const { gain, clamped, measured } = levelClip(rawPath, mixed);

    // The fitted clip is keyed on the tempo (and, once mixed, the gain) too,
    // so changing --max-tempo — or levelling for the first time — does not
    // silently reuse a clip squeezed or leveled under a previous setting.
    const fitName = `${basename(rawPath).replace(/\.wav$/, '')}@${fit.factor}` +
      `${gain ? `g${gain}` : ''}.wav`;
    const fitPath = join(clipDir, fitName);
    keep.add(fitName);
    if (!existsSync(fitPath)) applyTempo(rawPath, fitPath, fit.factor, gain);

    clips.push({ path: fitPath, start: cue.start });
    report.push({
      id: cue.id, start: cue.start, text: cue.text,
      // Who spoke it. The report is how a mixed cast is audited without
      // listening to the whole cut.
      provider: speaker.provider, voice: speaker.voice,
      spoken: Number(spoken.toFixed(3)), room: Number(room[i].toFixed(3)),
      tempo: fit.factor, overrun: fit.overrun,
      // gain is only meaningful once a run is mixing voices, so a
      // single-voice narration.json keeps exactly the shape it had before
      // levelling existed. gainClamped is present only when it fired, so a
      // normal run's report does not grow a field of falses.
      ...(mixed ? { gain } : {}),
      ...(clamped ? { gainClamped: true } : {}),
    });
    if (!fit.fits) tight.push(report.at(-1));
    if (clamped) underLevel.push({ id: cue.id, measured });
  }
  sweep(clipDir, keep);

  // ── Subtitles: written here, AFTER the fit, because that is the first moment
  // the real length of each line is known. Written earlier they carried the
  // beat's timing, which left a two-second line captioned across an eight-second
  // hold and cut an overrunning line's caption off mid-sentence. Free of every
  // ffmpeg concern either way — the arithmetic lives in subtitles.mjs.
  if (dist) {
    const sidecar = sidecarCues(cues, report, duration);
    mkdirSync(dist, { recursive: true });
    // Not through last run's symlink — see freshOutput in stamp.mjs.
    for (const n of ['hero.srt', 'hero.vtt']) freshOutput(join(dist, n));
    writeFileSync(join(dist, 'hero.srt'), toSrt(sidecar));
    writeFileSync(join(dist, 'hero.vtt'), toVtt(sidecar));
    log(`✓ dist/hero.srt + dist/hero.vtt — ${sidecar.length} cue(s)`);
  }

  // A line that could not be made to fit will run over the next one. That is a
  // real defect in the finished video, and the only fix is a shorter line — so
  // it is reported per beat with the number of words to cut, not summarised.
  for (const r of tight) {
    const words = r.text.split(/\s+/).length;
    const cut = Math.max(1, Math.ceil(words * (r.overrun / (r.spoken / r.tempo))));
    log(`  ⚠ ${String(r.id).padEnd(12)} runs ${r.overrun.toFixed(2)}s past its window even at ` +
        `${r.tempo}× speed`);
    log(`      cut about ${cut} of its ${words} words, or set "narration" on this beat ` +
        'in beats.json');
  }

  reportUnderLevel(underLevel, log);

  const audioPath = join(work, NARRATION_AUDIO);
  assembleTrack({ clips, duration, outPath: audioPath });

  const out = {
    provider: provider.name,
    ...(config.command ? { command: config.command } : {}),
    voice,
    rate,
    maxTempo,
    // render.sh compares these against the base it is about to encode, and
    // refuses the mux if they disagree — the same protection the degapped cut
    // already has, for the same reason.
    base,
    duration: Number(duration.toFixed(3)),
    cues: report,
    overruns: tight.map((r) => r.id),
  };
  writeFileSync(join(work, NARRATION_REPORT), `${JSON.stringify(out, null, 2)}\n`);

  log(`✓ work/${NARRATION_AUDIO} — ${clips.length} line(s), ${duration.toFixed(3)}s` +
      (tight.length ? `, ${tight.length} over-long` : ''));
  log('  next:  cofisample render');
  return out;
}
