#!/usr/bin/env node
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Stage 2 of the cofisample pipeline: render the overlay layer.
 *
 *   cofisample overlay [--work work]
 *
 * Reads work/timeline.json (from capture.mjs) and writes:
 *   work/overlays/<id>.png  — one transparent 1600x900 layer per beat
 *   work/inputs.txt         — ffmpeg input args, one per line
 *   work/filters.txt        — the filter_complex script that times the fades
 *   work/chapters.json      — chapter list + title/tagline (legacy players)
 *   work/manifest.json      — the identity half of the viewer manifest
 *
 * Captions and narration are the copy capture froze into timeline.json — this
 * stage never reads beats.json. After a take, `script --from-take` writes both
 * files; then overlay + narrate + render, no recapture. Recapture only if
 * actions, highlight selectors, or video.width/height changed.
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { chromium } from 'playwright-core';
import { resolveExecutable } from './browser.mjs';
import { loadTheme } from './theme.mjs';
import { identityManifest } from '../../data/manifest.mjs';
import { overlayHtml } from './template.mjs';
import { presenterGraph } from '../present/presenter.mjs';

/** Round to 3dp — ffmpeg expressions get unwieldy with float noise. */
const t3 = (n) => Number(n.toFixed(3));

/** Caption/ring fade, in seconds. A negative or NaN authored value is ignored. */
export function fadeSeconds(value, fallback = 0.35) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** `#rrggbb` → ffmpeg's `0xrrggbb` color spec; anything else falls back to black. */
function ffmpegColor(hex, fallback = '#000000') {
  const v = /^#[0-9a-f]{6}$/i.test(hex) ? hex : fallback;
  return `0x${v.slice(1)}`;
}

/**
 * Build the ffmpeg plumbing that fades each still layer in and out at the right
 * moment on the base timeline.
 *
 * The trick: a PNG input has no useful timestamps, so each layer is looped for
 * exactly its visible window and then `setpts` shifts it onto the base video's
 * clock. Once shifted, `fade=...:alpha=1` can use absolute times, and `overlay`
 * only has to be enabled over the same window.
 *
 * The presenter clip, when there is one, is appended after every PNG — last
 * input and last node. See compute/present/presenter.mjs for why both matter.
 *
 * @param opts { beats, fade, outDir, presenter, video, duration, theme, log }
 */
function buildFfmpeg(opts) {
  const { beats, fade, outDir, video, duration, theme } = opts;
  const log = opts.log;
  const presenter = opts.presenter;
  const inputs = [];
  const filters = [];

  // Letterbox the base video: every caption PNG is now `video.height +
  // captionBand` tall (see template.mjs), so the base needs the same extra
  // room at the bottom before any caption is overlaid onto it, or the band
  // would just be transparent — showing whatever the player paints behind
  // the video instead of a deliberate strip.
  const band = theme.captionBand;
  filters.push(
    `[0:v]pad=${video.width}:${video.height + band}:0:0:color=${ffmpegColor(theme['color-bg-base'])}[padded]`);
  let prev = '[padded]';

  // The last caption layer only claims [vout] when nothing composites after it.
  const captionsEndAt = presenter ? null : '[vout]';

  beats.forEach((b, i) => {
    const idx = i + 1;                                  // input 0 is the base video
    const inAt = t3(Math.max(0, b.start - fade));
    const outAt = t3(b.end);
    const dur = t3(outAt + fade - inAt);
    if (dur <= 0) {
      log(`  ⚠ ${b.id}: zero-length window (${b.start}→${b.end}) — layer skipped`);
      return;
    }

    inputs.push('-loop', '1', '-t', String(dur), '-i', join(outDir, `${b.id}.png`));

    const label = `ov${idx}`;
    filters.push(
      `[${idx}:v]format=rgba,` +
      `setpts=PTS-STARTPTS+${inAt}/TB,` +
      `fade=t=in:st=${inAt}:d=${fade}:alpha=1,` +
      `fade=t=out:st=${outAt}:d=${fade}:alpha=1[${label}]`);

    const next = idx === beats.length ? captionsEndAt || `[bg${idx}]` : `[bg${idx}]`;
    filters.push(
      `${prev}[${label}]overlay=0:0:eof_action=pass:shortest=0` +
      `:enable='between(t,${inAt},${t3(outAt + fade)})'${next}`);
    prev = next;
  });

  if (presenter) {
    // Input index: 0 is the base, 1..N are the caption PNGs, so the presenter is
    // whatever `-i` count we have emitted so far, plus the base. Counted rather
    // than assumed, because a zero-length beat above skips its input entirely.
    const index = inputs.filter((a) => a === '-i').length + 1;
    const graph = presenterGraph({
      index,
      prev,
      next: '[vout]',
      cfg: presenter.cfg,
      source: presenter.source,
      video,
      beats,
      duration,
    });
    inputs.push(...graph.inputs);
    filters.push(...graph.filters);
    log(`✓ presenter ${graph.pipW}×${graph.pipH} from ${basename(presenter.source)}` +
        `, ${graph.moves.length} corner change(s)`);
    return { inputs, filterScript: filters.join(';\n') };
  }

  // If every layer was skipped, still hand render.sh a valid [vout] — the
  // padded base is always at least one node deep now, so this only ever
  // needs the single branch.
  if (prev !== '[vout]') filters.push(`${prev}null[vout]`);

  return { inputs, filterScript: filters.join(';\n') };
}

/**
 * Render the overlay layer for one work directory.
 *
 * @param opts { work, themeTokens, log }
 */
export async function runOverlay(opts = {}) {
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const args = { work: opts.work };
  if (!args.work) throw new Error('overlay: no work directory given');
  const tlPath = join(args.work, 'timeline.json');

  let timeline;
  try {
    timeline = JSON.parse(readFileSync(tlPath, 'utf8'));
  } catch (err) {
    throw new Error(
      `cannot read ${tlPath} — ${err.message}. Run "cofisample capture" first.`);
  }
  if (!Array.isArray(timeline.beats) || timeline.beats.length === 0) {
    throw new Error(`${tlPath} contains no beats — the capture run produced nothing.`);
  }
  if ((timeline.failures || []).length > 0) {
    log(`⚠ capture reported ${timeline.failures.length} failed beat(s): ` +
        `${timeline.failures.map((f) => f.id).join(', ')}`);
    log('  their overlays still render, but the footage underneath is wrong.');
  }

  const theme = loadTheme(opts.themeTokens || null);
  // Pacing is authored in beats.json; overlay must not need a recapture to
  // pick up a fade change. Timeline.video.captionFade is the leftover from
  // capture copying the video block as-is — used only when the profile is
  // not in hand.
  const fade = fadeSeconds(opts.captionFade ?? timeline.video?.captionFade);
  const outDir = join(args.work, 'overlays');
  mkdirSync(outDir, { recursive: true });

  const exe = resolveExecutable();
  const browser = await chromium.launch({ executablePath: exe.path, headless: true });
  try {
    // +captionBand: overlayHtml draws the caption strip below timeline.video's
    // own height, so the PNG (and the page painting it) must be that tall too.
    const page = await browser.newPage({
      viewport: { width: timeline.video.width, height: timeline.video.height + theme.captionBand },
      deviceScaleFactor: 1,
    });
    for (const beat of timeline.beats) {
      await page.setContent(overlayHtml(beat, theme, timeline.video), { waitUntil: 'load' });
      await page.screenshot({
        path: join(outDir, `${beat.id}.png`),
        omitBackground: true,   // everything unpainted becomes transparent
        type: 'png',
      });
      log(`✓ ${beat.id}.png  [${beat.start}s → ${beat.end}s]${beat.box ? ' +ring' : ''}`);
    }
  } finally {
    await browser.close();
  }

  // The presenter clip is resolved before the filter graph is built so a missing
  // one fails here, naming the path, rather than inside ffmpeg forty seconds into
  // a render as "No such file or directory" against an input index.
  let presenter = null;
  const pcfg = opts.presenter || null;
  if (pcfg?.enabled && pcfg.source) {
    if (!existsSync(pcfg.source)) {
      throw new Error(
        `overlay: presenter clip not found: ${pcfg.source}\n` +
        '  Point "presenter.source" in the profile at the webcam recording, or\n' +
        '  render without it:  cofisample overlay --no-presenter');
    }
    presenter = { cfg: pcfg, source: pcfg.source };
  }

  const { inputs, filterScript } = buildFfmpeg({
    beats: timeline.beats,
    fade,
    outDir,
    log,
    presenter,
    video: timeline.video,
    duration: timeline.duration,
    theme,
  });
  writeFileSync(join(args.work, 'inputs.txt'), `${inputs.join('\n')}\n`);
  writeFileSync(join(args.work, 'filters.txt'), `${filterScript}\n`);

  // Chapters for the player: collapse consecutive beats sharing a chapter title
  // into one seekable entry, starting at the first beat of the group.
  const chapters = [];
  for (const b of timeline.beats) {
    const last = chapters[chapters.length - 1];
    if (last && last.title === b.chapter) last.end = b.end;
    else chapters.push({ title: b.chapter, start: b.start, end: b.end });
  }
  // title/tagline ride along so the player can name the app it is showing.
  //
  // Still written for players pointed at an older dist — dist/manifest.json
  // supersedes it, and the player prefers the manifest when both are present.
  writeFileSync(join(args.work, 'chapters.json'),
    `${JSON.stringify({
      title: opts.title || null,
      tagline: opts.tagline || null,
      duration: timeline.duration,
      chapters,
    }, null, 2)}\n`);

  // The identity half of the viewer manifest. render picks this up and adds the
  // encodes it actually produced — see data/manifest.mjs.
  writeFileSync(join(args.work, 'manifest.json'),
    `${JSON.stringify(identityManifest({
      title: opts.title || null,
      tagline: opts.tagline || null,
      duration: timeline.duration,
      theme,
      chapters,
    }), null, 2)}\n`);

  log(`✓ ${timeline.beats.length} overlays, ${chapters.length} chapters`);
  return { count: timeline.beats.length, chapters: chapters.length };
}
