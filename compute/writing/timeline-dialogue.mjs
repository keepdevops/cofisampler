// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Carry rewritten dialogue into a take that has already been filmed.
 *
 * No stage after capture reads beats.json (see TIMELINE in data/beats-schema.mjs):
 * overlay burns, and narrate speaks, the authored half that capture copied into
 * work/timeline.json. So a command that rewrites captions AFTER a take and
 * promises "overlay → narrate → render, no re-capture" has to update that copy
 * too — otherwise the render quietly ships the old dialogue, and it looks like
 * a success.
 *
 * Only the dialogue fields move. Timing, measured boxes and failures belong to
 * the recording and are never touched. timeline.raw.json is synced as well,
 * because degap re-cuts from it: leaving it stale would bring the old captions
 * back on the next degap.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TIMELINE, timelineFields } from '../../data/beats-schema.mjs';

export const DIALOGUE = ['caption', 'narration', 'chapter'];

function read(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new Error(`${path} is not valid JSON (${err.message}) — re-run capture`);
  }
}

/** One recorded beat with this beat's dialogue, copied by the capture rules. */
function withDialogue(recorded, beat) {
  const fields = timelineFields(beat);
  const next = { ...recorded };
  for (const key of DIALOGUE) {
    // 'when-set': absent means "fall back" (narration → the caption), which is
    // different from false ("stay silent") — so absent removes the key.
    if (TIMELINE[key] === 'when-set' && beat[key] === undefined) delete next[key];
    else next[key] = fields[key];
  }
  return next;
}

/**
 * @param work   the profile's work/ directory
 * @param beats  the beats as just written to beats.json
 * @returns {{ files: string[] }} the timeline files that were rewritten
 * @throws naming the fix when a beat is not in the take; nothing is written then
 */
export function syncTimelineDialogue(work, beats) {
  const byId = new Map(beats.map((b) => [b.id, b]));
  const files = ['timeline.json', 'timeline.raw.json']
    .map((name) => join(work, name))
    .filter((path, i) => i === 0 || existsSync(path));

  // Read and check every file before writing any, so a refusal leaves the take
  // exactly as it was.
  const next = files.map((path) => {
    const timeline = read(path);
    const filmed = new Set((timeline.beats || []).map((b) => b.id));
    const missing = beats.filter((b) => !filmed.has(b.id)).map((b) => b.id);
    if (missing.length) {
      throw new Error(`${missing.join(', ')} not in ${path} — re-run capture before rewriting its dialogue`);
    }
    return {
      path,
      timeline: {
        ...timeline,
        beats: timeline.beats.map((b) => (byId.has(b.id) ? withDialogue(b, byId.get(b.id)) : b)),
      },
    };
  });
  for (const { path, timeline } of next) {
    writeFileSync(path, `${JSON.stringify(timeline, null, 2)}\n`);
  }
  return { files: next.map((n) => n.path) };
}
