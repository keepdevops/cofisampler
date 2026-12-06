// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What one registered application amounts to, without opening a browser.
 *
 * The picker used to be a list of names, which is the least it could be: two
 * entries called "localhost" and "cofiswarm" tell you nothing about which is a
 * thirty-second teaser and which is a two-minute walkthrough, or whether either
 * has ever been rendered.
 *
 * Everything here is read from files already on disk — beats.json for what the
 * video WILL be, dist/manifest.json for what it IS — so summarising every app in
 * the registry costs no capture and no network. That is what makes it safe to do
 * on every page load.
 *
 * Nothing throws. A profile that is half-written, mid-edit or missing entirely
 * is a normal thing to find in a registry, and the picker still has to draw a
 * row for it.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { estimate, clock } from '../compute/plan/duration.mjs';

/** Where a profile keeps its beats, honouring a profile that moved them. */
function beatsPathFor(dir) {
  try {
    const src = readFileSync(join(dir, 'profile.mjs'), 'utf8');
    const m = /beats:\s*['"]([^'"]+)['"]/.exec(src);
    return resolve(dir, m ? m[1] : './beats.json');
  } catch {
    return join(dir, 'beats.json');
  }
}

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
};

/**
 * Summarise a profile directory.
 *
 * @returns { beats, seconds, estimate, measured, estimated, length, screens,
 *            chapters, rendered, renderedLength, hasVideo, error }
 *   seconds    the best number available: rendered, else captured, else estimated
 *   estimate   what compute/plan/duration.mjs predicts from the beats alone
 *   measured   what the last capture actually ran to, or null
 *   estimated  true when nothing has been captured and `seconds` is a guess
 *   screens   distinct chapters, minus the title and outro cards, which is the
 *             closest thing to "how much of the app this shows"
 */
export function summariseApp(dir) {
  const empty = {
    beats: 0, seconds: null, length: null, screens: 0, chapters: [],
    rendered: null, renderedLength: null, hasVideo: false, error: null,
  };
  if (!dir || !existsSync(dir)) return { ...empty, error: 'directory is missing' };

  const spec = readJson(beatsPathFor(dir));
  if (!spec || !Array.isArray(spec.beats)) {
    return { ...empty, error: 'no readable beats.json' };
  }

  const beats = spec.beats;
  const { seconds } = estimate(beats, spec.pacing || {});

  // Chapters in play order, deduped. The bookends are the product's name on a
  // title card, not places in the application, so they are not screens.
  const chapters = [];
  for (const b of beats) {
    if (b.chapter && chapters.at(-1) !== b.chapter) chapters.push(b.chapter);
  }
  const inner = chapters.filter((c, i) => !(i === 0 || i === chapters.length - 1)
    || chapters.length <= 1);

  // A RECORDED length beats an estimated one, always. The estimator costs an
  // action it does not recognise at a flat rate, which is fine for the built-ins
  // and badly wrong for a profile with custom actions — cofiswarm's hand-written
  // `showPatterns`/`pickPattern` run 121s against a 70s estimate. Once a capture
  // exists there is no reason to guess, so the picker stops guessing.
  // A measurement only describes the beats it measured. Re-fit or re-order
  // beats.json and the old timeline still holds a duration — reporting it would
  // say "1:22" about a video that is now thirty seconds long. So the recording
  // has to still be OF these beats, checked by id, the same staleness guard
  // narrate.mjs applies before laying a voice against a degapped cut.
  const timeline = readJson(join(dir, 'work', 'timeline.json'));
  const captured = Number(timeline?.duration);
  const ids = beats.map((b) => b.id).join(',');
  const recordedIds = (timeline?.beats || []).map((b) => b.id).join(',');
  // Three states, not two. A timeline that MATCHES vouches for both numbers; a
  // timeline that DISAGREES condemns both; no timeline at all is silence, and
  // silence is not evidence against a render — work/ can be cleaned while
  // dist/ is kept, and the manifest is then the only thing anyone has.
  const stale = recordedIds.length > 0 && recordedIds !== ids;
  const measured = !stale && recordedIds === ids && Number.isFinite(captured) && captured > 0
    ? captured : null;

  const manifest = readJson(join(dir, 'dist', 'manifest.json'));
  // A zero duration is a stale or half-written manifest, not a video that is
  // no seconds long — reporting "rendered: 0:00" would be worse than silence.
  // A render is stale for the same reason a capture is: it was made from the
  // beats as they were.
  const d = Number(manifest?.duration);
  const rendered = !stale && Number.isFinite(d) && d > 0 ? d : null;

  // What the picker shows: the measured length when there is one, the estimate
  // otherwise. `estimated` says which, so a UI can mark a guess as a guess.
  const shown = rendered ?? measured ?? seconds;

  return {
    beats: beats.length,
    seconds: shown,
    estimate: seconds,
    measured,
    estimated: rendered == null && measured == null,
    length: clock(shown),
    screens: inner.length,
    chapters,
    rendered,
    renderedLength: rendered == null ? null : clock(rendered),
    // Whether there is anything to preview, which is a different question from
    // whether a manifest exists — a manifest can outlive the files it names.
    hasVideo: existsSync(join(dir, 'dist', 'hero.mp4')),
    error: null,
  };
}

/**
 * The lengths offered as one-click re-cuts.
 *
 * A short list on purpose: these are the shapes videos are actually published
 * in — a feed teaser, a landing-page loop, a full walkthrough — and a picker
 * offering eleven options is a picker nobody reads.
 */
export const PRESET_LENGTHS = [
  { label: '0:30', target: '30' },
  { label: '1:00', target: '1:00' },
  { label: '2:00', target: '2:00' },
];

/**
 * Which preset an app is already at, so the UI can show it as current rather
 * than offering to change nothing.
 *
 * @returns the matching preset's target, or null
 */
export function currentPreset(seconds, tolerance = 3) {
  if (!Number.isFinite(Number(seconds))) return null;
  for (const p of PRESET_LENGTHS) {
    const [m, s] = p.label.split(':').map(Number);
    if (Math.abs(Number(seconds) - (m * 60 + s)) <= tolerance) return p.target;
  }
  return null;
}
