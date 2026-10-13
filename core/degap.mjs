#!/usr/bin/env node
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Stage 1.5 of the cofisample pipeline: cut the dead air out.
 *
 *   cofisample degap [--work work] [--dry-run]
 *
 * Reads work/timeline.json's `gaps` — spans capture.mjs recorded as "the film
 * was waiting on the stack, not on anything worth watching" (weight loading
 * between the two deploy toasts, mainly) — and produces:
 *
 *   work/base.degapped.mp4   the recording with those spans spliced out
 *   work/timeline.json       every beat re-timed onto the shortened video
 *   work/timeline.raw.json   the original, kept so a re-run can start over
 *
 * Runs BEFORE overlay.mjs. That ordering is the whole trick: overlay keys each
 * caption to an absolute beat.start, so cutting the video and re-timing the
 * beats in one step means overlay.mjs and render.sh need no notion of gaps at
 * all. render.sh prefers base.degapped.mp4 when it exists.
 *
 * Idempotent: sets `degapped: true` and refuses to cut an already-cut timeline,
 * so `npm run build` twice does not splice twice.
 */

import { readFileSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

/** Merge overlapping/adjacent gaps and drop anything degenerate. */
export function normalizeGaps(gaps, duration) {
  const clean = (gaps || [])
    .map((g) => ({
      from: Math.max(0, Number(g.from)),
      to: Math.min(duration ?? Infinity, Number(g.to)),
      reason: g.reason || 'unspecified',
    }))
    .filter((g) => Number.isFinite(g.from) && Number.isFinite(g.to) && g.to > g.from)
    .sort((a, b) => a.from - b.from);

  const merged = [];
  for (const g of clean) {
    const last = merged[merged.length - 1];
    if (last && g.from <= last.to) last.to = Math.max(last.to, g.to);
    else merged.push({ ...g });
  }
  return merged;
}

/**
 * Map a time on the original recording to its time on the cut one: subtract
 * however much of each gap falls before `t`. A `t` inside a gap collapses to
 * that gap's start, which is the right answer for a beat boundary we cut into.
 */
export function shiftTime(t, gaps) {
  const removed = gaps.reduce(
    (acc, g) => acc + Math.max(0, Math.min(t, g.to) - Math.min(t, g.from)), 0);
  return Math.max(0, t - removed);
}

/** Re-time every beat (and the duration) onto the shortened video. */
export function retime(timeline, gaps) {
  const t3 = (n) => Number(n.toFixed(3));
  const beats = timeline.beats.map((b) => {
    const start = shiftTime(b.start, gaps);
    const end = Math.max(start, shiftTime(b.end, gaps));
    return { ...b, start: t3(start), end: t3(end) };
  });
  const dropped = beats.filter((b) => b.end - b.start < 0.15).map((b) => b.id);
  return {
    ...timeline,
    beats,
    duration: timeline.duration == null ? undefined : t3(shiftTime(timeline.duration, gaps)),
    gaps,
    degapped: true,
    dropped,
  };
}

/**
 * The keep-segments between the gaps, as [start, end] pairs on the original.
 * These become the trim/concat filter graph.
 */
export function keepSegments(gaps, duration) {
  const segs = [];
  let cursor = 0;
  for (const g of gaps) {
    if (g.from > cursor) segs.push([cursor, g.from]);
    cursor = Math.max(cursor, g.to);
  }
  if (duration == null || duration > cursor) segs.push([cursor, duration]);
  return segs;
}

function probeDuration(file) {
  const r = spawnSync('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file,
  ], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffprobe failed on ${file}: ${r.stderr.trim()}`);
  const d = Number(r.stdout.trim());
  if (!Number.isFinite(d) || d <= 0) throw new Error(`ffprobe gave no duration for ${file}`);
  return d;
}

/**
 * Build the trim/concat graph. Chromium's WebM cannot be cut frame-accurately
 * by stream copy, so this re-encodes — x264 at crf 16 is visually transparent
 * on UI text and this is an intermediate render.sh encodes again anyway.
 */
function cutArgs(base, segs, out) {
  const parts = segs.map(([a, b], i) => {
    const end = b == null ? '' : `:end=${b.toFixed(3)}`;
    return `[0:v]trim=start=${a.toFixed(3)}${end},setpts=PTS-STARTPTS[s${i}]`;
  });
  const chain = segs.map((_, i) => `[s${i}]`).join('');
  const graph = `${parts.join(';')};${chain}concat=n=${segs.length}:v=1:a=0[vout]`;
  return [
    '-hide_banner', '-loglevel', 'warning', '-stats', '-y',
    '-i', base,
    '-filter_complex', graph,
    '-map', '[vout]', '-an',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    out,
  ];
}

/**
 * Cut the recorded dead air and re-time the beats onto the shortened video.
 *
 * @param opts { work, dryRun, log }
 */
export function runDegap(opts = {}) {
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const args = { work: opts.work, dryRun: !!opts.dryRun };
  if (!args.work) throw new Error('degap: no work directory given');
  const tlPath = join(args.work, 'timeline.json');
  const base = join(args.work, 'base.webm');
  const out = join(args.work, 'base.degapped.mp4');

  if (!existsSync(tlPath)) {
    throw new Error(`missing ${tlPath} — run: cofisample capture`);
  }
  if (!existsSync(base)) throw new Error(`missing ${base} — run: cofisample capture`);

  const timeline = JSON.parse(readFileSync(tlPath, 'utf8'));
  if (timeline.degapped) {
    log('✓ timeline is already degapped — nothing to cut.');
    log('  to start over: mv work/timeline.raw.json work/timeline.json && rm -f ' + out);
    return;
  }

  const duration = probeDuration(base);
  const gaps = normalizeGaps(timeline.gaps, duration);
  if (gaps.length === 0) {
    log('✓ no dead-air gaps recorded — leaving base.webm and timeline.json as they are.');
    return;
  }

  const dead = gaps.reduce((a, g) => a + (g.to - g.from), 0);
  log(`▸ base: ${base} (${duration.toFixed(3)}s)`);
  for (const g of gaps) {
    log(`  cut ${g.from.toFixed(1)}s → ${g.to.toFixed(1)}s ` +
        `(${(g.to - g.from).toFixed(1)}s) — ${g.reason}`);
  }
  const segs = keepSegments(gaps, duration);
  log(`▸ ${segs.length} keep segment(s), removing ${dead.toFixed(1)}s ` +
      `→ ${(duration - dead).toFixed(3)}s`);

  const next = retime(timeline, gaps);
  for (const b of next.beats) {
    log(`  ${b.id.padEnd(12)} ${b.start.toFixed(3)}s → ${b.end.toFixed(3)}s`);
  }
  if (next.dropped.length > 0) {
    // A beat whose whole window was inside a gap would render a caption over
    // nothing. Say which, loudly — silence here reads as "all captions fine".
    log(`  ⚠ ${next.dropped.length} beat(s) collapsed to near-zero length: ` +
        `${next.dropped.join(', ')} — overlay.mjs will skip their captions`);
  }

  if (args.dryRun) {
    log('▸ --dry-run: no files written');
    return;
  }

  const r = spawnSync('ffmpeg', cutArgs(base, segs, out), { stdio: 'inherit' });
  if (r.error) throw new Error(`ffmpeg could not run: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`ffmpeg exited ${r.status} — the cut was not written`);

  const cutDur = probeDuration(out);
  const expected = duration - dead;
  if (Math.abs(cutDur - expected) > 0.75) {
    // Loudly, not fatally: a drift this large means the captions after the cut
    // will sit wrong, and you want to know before publishing, not after.
    log(`  ⚠ cut video is ${cutDur.toFixed(3)}s but ${expected.toFixed(3)}s was ` +
        'expected — captions after the cut may be off; check with --offset');
  }

  copyFileSync(tlPath, join(args.work, 'timeline.raw.json'));
  writeFileSync(tlPath, `${JSON.stringify(next, null, 2)}\n`);
  log(`✓ cut video → ${out} (${cutDur.toFixed(3)}s)`);
  log(`✓ re-timed  → ${tlPath}  (original: ${join(args.work, 'timeline.raw.json')})`);
}
