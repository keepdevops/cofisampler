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
