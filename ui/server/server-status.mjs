// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What a profile's work/ and dist/ currently hold, for the web UI's status row.
 *
 * Split out of server.mjs, which is routing and process plumbing; this is the
 * other half — reading the reports each stage leaves behind and turning them
 * into something a panel can render.
 *
 * The rule every reader here follows: a report that cannot be read is logged and
 * returns null. A status call can land in the middle of a stage writing its
 * file, and a throw would take out the whole status route over a half-written
 * JSON — but swallowing it silently would show "this profile has no narration"
 * when what happened was "narration.json is corrupt".
 */

import { readFileSync, existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { viewScore } from '../../data/score-record.mjs';

/** Read a stage's JSON report, or null. Never throws. */
function readReport(path) {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    console.error(`status: ${path} is unreadable — ${err.message}`);
    return null;
  }
}

/**
 * What `narrate` actually produced, from its own report.
 *
 * Which voice spoke a video is not derivable from the files — hero.mp4 carries
 * an AAC track whoever made it — so without this the browser can only say
 * "there is audio", not "it is Kokoro" or "two lines are running long".
 */
function narrationFor(work) {
  const r = readReport(join(work, 'narration.json'));
  if (!r) return null;
  return {
    provider: r.provider ?? null,
    voice: r.voice ?? null,
    rate: r.rate ?? null,
    duration: r.duration ?? null,
    cues: (r.cues || []).length,
    overruns: r.overruns || [],
  };
}

/**
 * The narration take, from `present`'s report.
 *
 * `sync` is the field worth surfacing: a take aligned by the wall clock rather
 * than by the beep can be half a second out, which is the difference between
 * captions on the word and captions visibly late. That fact exists nowhere in
 * the mp4 and scrolls out of the log within seconds of being printed.
 */
function presentFor(work) {
  const r = readReport(join(work, 'present.json'));
  if (!r) return null;
  return {
    at: r.at ?? null,
    // Reported rather than assumed from the report's existence: the clip can be
    // moved or deleted long after present wrote down that it made one.
    exists: r.out ? existsSync(r.out) : null,
    duration: r.duration ?? null,
    attempts: r.attempts ?? null,
    sync: r.sync?.source ?? null,
    drift: r.sync?.drift ?? null,
    camera: r.camera?.name ?? null,
    mic: r.mic?.name ?? null,
  };
}

/**
 * The last camera/mic check.
 *
 * The frame rides along as a data URI rather than a URL. It is a couple of
 * hundred kilobytes over localhost, and inlining it means no second route
 * serving arbitrary paths out of a profile's work directory — the check is a
 * diagnostic, not a file server.
 */
function preflightFor(work) {
  const r = readReport(join(work, 'preflight.json'));
  if (!r) return null;
  let frame = null;
  // basename, not the recorded string. The report is written by cofisample itself,
  // but this route turns a path in a file into bytes in an HTTP response, and
  // "work/../../.ssh/id_rsa" should not be one edited report away from being
  // inlined. The frame always sits beside the report that names it.
  if (r.frame && basename(r.frame) === r.frame) {
    const path = join(work, r.frame);
    try {
      if (existsSync(path)) frame = `data:image/jpeg;base64,${readFileSync(path).toString('base64')}`;
    } catch (err) {
      console.error(`status: ${path} could not be inlined — ${err.message}`);
    }
  }
  return {
    at: r.at ?? null,
    camera: r.camera ?? null,
    mic: r.mic ?? null,
    level: r.level ?? null,
    verdict: r.verdict ?? null,
    frame,
  };
}

/** The timeline, reduced to the numbers the status row shows. */
function timelineFor(work) {
  const t = readReport(join(work, 'timeline.json'));
  if (!t) return null;
  return {
    beats: t.beats?.length ?? 0,
    duration: t.duration ?? null,
    degapped: t.degapped === true,
    gaps: (t.gaps || []).length,
    deadAir: (t.gaps || []).reduce((a, g) => a + (g.to - g.from), 0),
    failures: (t.failures || []).map((f) => f.id),
  };
}

/** Everything the status panel needs, for one profile directory. */
export function statusFor(dir) {
  const work = join(dir, 'work');
  const has = (p) => existsSync(join(dir, p));
  return {
    dir,
    timeline: timelineFor(work),
    score: viewScore(dir),
    narration: narrationFor(work),
    present: presentFor(work),
    preflight: preflightFor(work),
    files: {
      base: has('work/base.webm'),
      cut: has('work/base.degapped.mp4'),
      mp4: has('dist/hero.mp4'),
      webm: has('dist/hero.webm'),
      // The AV1 cut is optional (it needs libsvtav1) and the manifest is what
      // tells a viewer which encodes exist at all — both are reported so the UI
      // can play the smallest one instead of assuming webm is the best there is.
      av1: has('dist/hero.av1.webm'),
      manifest: has('dist/manifest.json'),
      // Narration is opt-in, so all three are routinely absent. Reported rather
      // than inferred from each other: `render --no-audio` leaves the track on
      // disk beside a deliberately silent encode, and the subtitles are written
      // even when the audio is not wanted.
      narration: has('work/narration.m4a'),
      srt: has('dist/hero.srt'),
      vtt: has('dist/hero.vtt'),
    },
  };
}
