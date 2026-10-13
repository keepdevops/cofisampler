// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Keep every beat that was silent, silent.
 *
 * `narration: false` is a decision — the planner's, for plumbing (a `-back-`
 * reload, a menu opener), or a person's. A writer may not overturn it, and
 * neither may the passes after it: on the 2:00 Cofiswarm take the writer gave
 * the 83-open-1 opener a line, the echo pass dropped that line, and with the
 * field gone the beat spoke its caption (subtitles.mjs:spokenText) — the menu's
 * label read aloud over a menu opening.
 *
 * Run LAST, after ranking and the echo strip, because either can change the
 * field. `overwrite` (script --from-take --overwrite) lets the writer voice
 * them, the same licence it already gives over hand-edited lines.
 *
 * @param {any[]} before  the beats as they were
 * @param {any[]} after   the finished beats
 * @param {{ overwrite?: boolean }} [opts]
 * @returns {{ beats: any[], kept: string[] }}
 */
export function keepSilent(before, after, { overwrite = false } = {}) {
  if (overwrite) return { beats: after, kept: [] };
  const silent = new Set(before.filter((b) => b.narration === false).map((b) => b.id));
  /** @type {string[]} */
  const kept = [];
  const beats = after.map((b) => {
    if (!silent.has(b.id) || b.narration === false) return b;
    kept.push(b.id);
    return { ...b, narration: false };
  });
  return { beats, kept };
}
