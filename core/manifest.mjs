// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The viewer contract: dist/manifest.json.
 *
 * The player is shared by every profile and served from cofisample, not from the
 * profile, so it needs one per-app channel describing what was actually
 * rendered. That is this file — identity, palette, chapters, and the encoded
 * sources in preference order.
 *
 * Written in two halves, because neither stage knows both:
 *
 *   overlay.mjs  → work/manifest.json   title/tagline/duration/theme/chapters
 *   this module  → dist/manifest.json   the above + the encodes render.sh made
 *
 * render.sh is bash and has no business generating JSON, so cli.mjs calls
 * writeManifest() once the encode has succeeded.
 *
 * Every path in the emitted file is a BARE FILENAME, relative to the manifest
 * itself. That is what makes a dist directory portable: copy it to a bucket or a
 * docs site, point the player at the manifest URL, and every source resolves.
 */

import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

export const MANIFEST_VERSION = 1;

/**
 * Encodes render.sh can produce, best compression first — the order the player
 * emits <source> elements in, so a browser picks the smallest it understands.
 * AV1 measured 40% under VP9 at higher SSIM on UI content (see render.sh).
 *
 * This table is the only place that order is encoded. Adding a codec to
 * render.sh means adding a line here, and every viewer picks it up.
 */
const CANDIDATES = [
  { file: 'hero.av1.webm', type: 'video/webm; codecs=av01.0.05M.08' },
  { file: 'hero.webm', type: 'video/webm' },
  { file: 'hero.mp4', type: 'video/mp4' },
];

const POSTER = 'poster.jpg';

/**
 * Subtitle sidecars `cofisample narrate` writes. Only VTT is listed for the player
 * — SRT has no <track> support in any browser and exists for LinkedIn, which
 * takes it as a file upload rather than over HTTP.
 */
const CAPTIONS = [{ file: 'hero.vtt', srclang: 'en', label: 'English' }];

/** Brand tokens the player adopts. Its neutrals stay cofisample's own. */
export const BRAND_TOKENS = ['color-primary', 'color-accent'];

/**
 * The identity half, as overlay.mjs writes it into work/.
 *
 * @param opts { title, tagline, duration, theme, chapters }
 */
export function identityManifest(opts) {
  const theme = {};
  for (const key of BRAND_TOKENS) {
    if (opts.theme?.[key]) theme[key] = opts.theme[key];
  }
  return {
    cofisample: MANIFEST_VERSION,
    title: opts.title || null,
    tagline: opts.tagline || null,
    duration: opts.duration ?? null,
    theme,
    chapters: opts.chapters || [],
  };
}

/**
 * Compose the viewer manifest for a rendered dist.
 *
 * Only files that exist are listed. A <source> that 404s is exactly the
 * silently-does-nothing failure the player is written to avoid, so the manifest
 * never names a file this function has not stat'ed.
 *
 * @param opts { work, dist }
 * @throws if dist holds no playable encode at all — an empty sources array would
 *         give a dead <video> with nothing to report.
 */
export function buildManifest(opts = {}) {
  const { work, dist } = opts;
  if (!work) throw new Error('manifest: no work directory given');
  if (!dist) throw new Error('manifest: no dist directory given');

  // The identity half is optional: `render` can legitimately run against a dist
  // whose work/ has been cleaned. Chapters are lost, playback is not.
  let identity = { cofisample: MANIFEST_VERSION, title: null, tagline: null, duration: null, theme: {}, chapters: [] };
  const idPath = join(work, 'manifest.json');
  if (existsSync(idPath)) {
    try {
      identity = { ...identity, ...JSON.parse(readFileSync(idPath, 'utf8')) };
    } catch (err) {
      throw new Error(
        `manifest: ${idPath} is not readable JSON — ${err.message}. Re-run "cofisample overlay".`);
    }
  }

  const sources = [];
  for (const c of CANDIDATES) {
    const file = join(dist, c.file);
    if (!existsSync(file)) continue;
    sources.push({ src: c.file, type: c.type, bytes: statSync(file).size });
  }
  if (sources.length === 0) {
    throw new Error(
      `manifest: ${dist} holds none of ${CANDIDATES.map((c) => c.file).join(', ')}. ` +
      'Run "cofisample render" first.');
  }

  const captions = CAPTIONS
    .filter((c) => existsSync(join(dist, c.file)))
    .map((c) => ({ src: c.file, srclang: c.srclang, label: c.label }));

  // Whether the encodes actually carry sound. The player shows its unmute
  // control off this flag, and a control that unmutes silence is exactly the
  // silently-does-nothing failure to avoid — so this is probed, not assumed.
  //
  // Probing is skipped entirely when narrate never ran, which is both the fast
  // path and the common one. When it did run the answer still has to come from
  // the file, because `render --no-audio` leaves the report in place beside a
  // deliberately silent encode.
  const audio = existsSync(join(work, 'narration.json'))
    ? hasAudioStream(join(dist, sources.at(-1).src))
    : false;

  return {
    cofisample: MANIFEST_VERSION,
    title: identity.title,
    tagline: identity.tagline,
    duration: identity.duration,
    ...(existsSync(join(dist, POSTER)) ? { poster: POSTER } : {}),
    sources,
    audio,
    ...(captions.length > 0 ? { captions } : {}),
    theme: identity.theme || {},
    chapters: identity.chapters || [],
  };
}

/**
 * Does this file carry an audio stream? ffprobe prints one line per audio
 * stream and nothing at all when there are none.
 *
 * A missing or broken ffprobe is not fatal here — the manifest's job is to
 * describe playback, and the worst case of answering "no" is a hidden unmute
 * button on a video that has sound. So it is logged, not thrown.
 */
function hasAudioStream(file) {
  const r = spawnSync('ffprobe',
    ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_type',
      '-of', 'csv=p=0', file],
    { encoding: 'utf8' });
  if (r.error || r.status !== 0) {
    console.error(
      `manifest: could not probe ${file} for audio — ${r.error?.message || (r.stderr || '').trim()}. ` +
      'Assuming silent.');
    return false;
  }
  return (r.stdout || '').includes('audio');
}

/**
 * Write dist/manifest.json. Called by cli.mjs after render.sh reports success.
 *
 * @param opts { work, dist, log }
 */
export function writeManifest(opts = {}) {
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const manifest = buildManifest(opts);
  const path = join(opts.dist, 'manifest.json');
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
  log(`✓ dist/manifest.json — ${manifest.sources.length} source(s), ` +
      `${manifest.chapters.length} chapters, best is ${manifest.sources[0].src}` +
      `${manifest.audio ? ', with audio' : ''}` +
      `${manifest.captions ? `, ${manifest.captions.length} caption track(s)` : ''}`);
  return { path, manifest };
}
