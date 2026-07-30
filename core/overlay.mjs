#!/usr/bin/env node
/**
 * Stage 2 of the herocap pipeline: render the overlay layer.
 *
 *   herocap overlay [--work work]
 *
 * Reads work/timeline.json (from capture.mjs) and writes:
 *   work/overlays/<id>.png  — one transparent 1600x900 layer per beat
 *   work/inputs.txt         — ffmpeg input args, one per line
 *   work/filters.txt        — the filter_complex script that times the fades
 *   work/chapters.json      — chapter list + title/tagline (legacy players)
 *   work/manifest.json      — the identity half of the viewer manifest
 *
 * This stage never touches the browser recording, so copy changes are cheap:
 * edit capture/beats.json, re-run capture ONLY if actions changed — otherwise
 * re-run this plus `herocap render` and the video updates in seconds.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { resolveExecutable } from './browser.mjs';
import { loadTheme } from './theme.mjs';
import { identityManifest } from './manifest.mjs';
import { overlayHtml } from './template.mjs';

/** Round to 3dp — ffmpeg expressions get unwieldy with float noise. */
const t3 = (n) => Number(n.toFixed(3));

/**
 * Build the ffmpeg plumbing that fades each still layer in and out at the right
 * moment on the base timeline.
 *
 * The trick: a PNG input has no useful timestamps, so each layer is looped for
 * exactly its visible window and then `setpts` shifts it onto the base video's
 * clock. Once shifted, `fade=...:alpha=1` can use absolute times, and `overlay`
 * only has to be enabled over the same window.
 */
function buildFfmpeg(beats, fade, outDir) {
  const inputs = [];
  const filters = [];
  let prev = '[0:v]';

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

    const next = idx === beats.length ? '[vout]' : `[bg${idx}]`;
    filters.push(
      `${prev}[${label}]overlay=0:0:eof_action=pass:shortest=0` +
      `:enable='between(t,${inAt},${t3(outAt + fade)})'${next}`);
    prev = next;
  });

  // If every layer was skipped, still hand render.sh a valid [vout].
  if (prev === '[0:v]') filters.push('[0:v]null[vout]');
  else if (prev !== '[vout]') filters.push(`${prev}null[vout]`);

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
      `cannot read ${tlPath} — ${err.message}. Run "herocap capture" first.`);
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
  const fade = timeline.video?.captionFade ?? 0.35;
  const outDir = join(args.work, 'overlays');
  mkdirSync(outDir, { recursive: true });

  const exe = resolveExecutable();
  const browser = await chromium.launch({ executablePath: exe.path, headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: timeline.video.width, height: timeline.video.height },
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

  const { inputs, filterScript } = buildFfmpeg(timeline.beats, fade, outDir);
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
  // encodes it actually produced — see core/manifest.mjs.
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
