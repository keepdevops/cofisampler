/**
 * Stamp a render, so re-rendering does not destroy the last one.
 *
 * `cofisample render` writes the same seven filenames every time. Rendering
 * again to compare two cuts, or to fix a caption, overwrites the video that was
 * already published — and the only copy of it was the one just overwritten.
 *
 * After each successful render this stage:
 *
 *   dist/hero-<stamp>.mp4      the run, under a name nothing else will claim
 *   dist/hero.mp4 → that       a symlink, so every existing link keeps playing
 *   archive/<stamp>/…          the durable copy of the whole run
 *
 * The live names stay valid because they become symlinks, which is what keeps a
 * published <video src="hero.mp4"> and `cofisample serve` working untouched.
 *
 * **The archive is the history, not the stamped file beside the link.** The next
 * render opens dist/hero.mp4 for writing, ffmpeg follows the symlink, and the
 * previous run's stamped file is overwritten in place. archive/<stamp>/ is a
 * separate directory nothing later writes through, so that is the copy that
 * survives — the test pins exactly this.
 *
 * Called from cli.mjs after writeManifest, never from render.sh: the manifest
 * has to be rewritten to point at the stamped names, and bash has no business
 * emitting JSON (see core/manifest.mjs).
 */

import {
  copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

/** Everything a render can leave in dist/, each stamped if it exists. */
const OUTPUTS = [
  'hero.mp4', 'hero.webm', 'hero.av1.webm', 'poster.jpg',
  'hero.vtt', 'hero.srt', 'chapters.json',
];

/**
 * The ones whose live name becomes a symlink.
 *
 * chapters.json is stamped but NOT linked: the player fetches it by name from
 * the manifest, which now names the stamped copy, and leaving a real file at
 * chapters.json keeps a hand-written <track>-less page working.
 */
const LINKED = OUTPUTS.filter((f) => f !== 'chapters.json');

/** `20260901-044500` — local time, matching what a person sees in `ls`. */
export function runStamp(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}`
    + `-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

/**
 * `hero.av1.webm` → `hero-<stamp>.av1.webm`.
 *
 * Split at the FIRST dot, not the last. Splitting at the last gives
 * `hero.av1-<stamp>.webm`, and the player picks its AV1 source by matching the
 * `.av1.webm` suffix — so the smallest encode silently stops being offered.
 * A name that is not one of this stage's own outputs is returned untouched.
 */
export function stampName(name, stamp) {
  if (typeof name !== 'string' || !name) return name;
  const bare = name.split('/').pop();
  if (!OUTPUTS.includes(bare)) return name;
  const dot = bare.indexOf('.');
  return `${bare.slice(0, dot)}-${stamp}.${bare.slice(dot + 1)}`;
}

/**
 * The manifest, pointed at this run's files.
 *
 * Only keys that are already there are touched — a manifest with no captions
 * must not come back with an empty `captions: []`, which the player reads as
 * "this video has a caption track" and renders a button for.
 */
export function stampManifest(manifest, stamp) {
  const out = { ...manifest };
  const src = (list) => list.map((x) => (
    x && typeof x === 'object' && typeof x.src === 'string'
      ? { ...x, src: stampName(x.src, stamp) }
      : x));
  if (Array.isArray(out.sources)) out.sources = src(out.sources);
  if (Array.isArray(out.captions)) out.captions = src(out.captions);
  if (Array.isArray(out.tracks)) out.tracks = src(out.tracks);
  if (typeof out.poster === 'string') out.poster = stampName(out.poster, stamp);
  if (typeof out.chapters === 'string') out.chapters = stampName(out.chapters, stamp);
  out.run = stamp;
  return out;
}

/**
 * Stamp, archive and re-link one finished render.
 *
 * @param opts { dist, stamp, log }
 * @returns { stamp, files, archive }
 */
export function stampRun(opts = {}) {
  const dist = opts.dist;
  if (!dist) throw new Error('stamp: no dist directory given');
  const stamp = opts.stamp || runStamp();
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));

  const archive = join(dist, '..', 'archive', stamp);
  mkdirSync(archive, { recursive: true });

  const files = [];
  for (const name of OUTPUTS) {
    const live = join(dist, name);
    // existsSync follows a symlink, so a link left dangling by a hand-deleted
    // run is skipped rather than copied as a broken file.
    if (!existsSync(live)) continue;
    const stamped = stampName(name, stamp);
    copyFileSync(live, join(dist, stamped));
    copyFileSync(join(dist, stamped), join(archive, stamped));
    files.push(stamped);
  }

  for (const name of LINKED) {
    const stamped = stampName(name, stamp);
    if (!existsSync(join(dist, stamped))) continue;
    // Remove first: symlinkSync refuses an existing path, and the live name is
    // either last run's symlink or the regular file this render just wrote.
    rmSync(join(dist, name), { force: true });
    symlinkSync(stamped, join(dist, name));
  }

  const manifest = join(dist, 'manifest.json');
  if (existsSync(manifest)) {
    const json = stampManifest(JSON.parse(readFileSync(manifest, 'utf8')), stamp);
    writeFileSync(manifest, `${JSON.stringify(json, null, 2)}\n`);
    copyFileSync(manifest, join(archive, 'manifest.json'));
  }

  log(`✓ stamped run ${stamp} — ${files.length} file(s), archived beside dist/`);
  return { stamp, files, archive };
}
