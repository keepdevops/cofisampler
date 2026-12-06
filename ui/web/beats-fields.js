// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Caption is burned into the picture; narration is spoken over the same beat.
 *
 * Three states, because they mean three different videos:
 *   absent  — speak the caption
 *   string  — speak this (the caption can stay short)
 *   false   — keep this beat silent
 *
 * The panel must not write an empty string: spokenText would treat it as a
 * spoken line of nothing, and the beat would go quiet by accident.
 *
 * `.js` rather than `.mjs`: the web server maps .js to text/javascript, and a
 * module served as octet-stream is refused by the browser — the whole UI
 * then fails to boot (empty picker, no beats).
 */

/** Same ceiling as compute/script/apply.mjs CAPTION_SOFT — feeds autoplay muted. */
export const CAPTION_SOFT = 52;

// Captions live in their own strip below the frame now (compute/pipeline/template.mjs),
// so only alignment within that strip is left to choose, plus the full-frame
// title plate. 'top'/'left' are still accepted on read (old beats.json files
// carry them) and render as left-aligned, same as 'bottom'.
export const CAPTION_POSITIONS = ['bottom', 'right', 'center'];

export function readNarration(beat) {
  if (beat?.narration === false) return { text: '', silent: true };
  if (typeof beat?.narration === 'string') return { text: beat.narration, silent: false };
  return { text: '', silent: false };
}

export function writeNarration(beat, { text, silent }) {
  if (silent) {
    beat.narration = false;
    return;
  }
  const spoken = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (spoken) beat.narration = spoken;
  else delete beat.narration;
}

export function writePosition(beat, value) {
  const pos = String(value || 'bottom');
  beat.position = CAPTION_POSITIONS.includes(pos) ? pos : 'bottom';
}

/**
 * Which cast role speaks a beat — a ROLE name, never an engine's voice id.
 * The picker offers what narration.cast defines, so beats.json stays
 * portable to a machine where that engine is not installed.
 *
 * '' means the profile's own voice, and it deletes the key. An empty string
 * written into beats.json is a role named "", which narrate refuses — the
 * same trap writeNarration avoids with an empty spoken line.
 */
export function readVoice(beat) {
  return typeof beat?.voice === 'string' ? beat.voice : '';
}

export function writeVoice(beat, role) {
  const name = String(role ?? '').trim();
  if (name) beat.voice = name;
  else delete beat.voice;
}
