// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Sales pitches for the writer, by name.
 *
 * `narration.style` takes a free-text brief (compute/script/cloud.mjs, VOICE), and
 * writing a good one is a craft nobody asked to practise. These are the four
 * angles a product video is usually pitched from, written once. A name expands
 * to its brief; any other string is a brief already.
 *
 * Every one is a VOICE and nothing more: the SYSTEM prompt still holds the
 * line to the evidence, bans the clichés, and takes a benefit only from what
 * the application says about itself. tones.test.mjs checks no preset asks for
 * what those rules forbid.
 */
export const TONES = {
  dry: 'A developer showing a teammate what this can do: dry, confident and specific. '
    + 'Verbs over adjectives; say what each step is for.',
  benefit: 'A product launch for developers, feature then benefit: say what each step does, '
    + "then what it gets the viewer, in the application's own terms. Confident, warm, concrete.",
  problem: 'A sales pitch that opens on the problem: name what is hard without this application, '
    + 'as its own help and sections describe it, then let each step show it being solved. Direct and specific.',
  punchy: 'A launch demo: short hooks, active verbs, one line per screen worth repeating. '
    + 'Confident, never breathless.',
};

/**
 * The brief for a named pitch. Throws naming the pitches for an unknown one —
 * a typo'd --tone that quietly wrote in the default voice would look like the
 * tone did nothing.
 *
 * @param {string} name
 */
export function toneBrief(name) {
  if (!Object.hasOwn(TONES, name)) {
    throw new Error(`script: no tone "${name}" — pick one of ${Object.keys(TONES).join(', ')}, `
      + 'or put your own brief in the profile\'s narration.style');
  }
  return TONES[/** @type {keyof typeof TONES} */ (name)];
}

/**
 * The brief a run writes in: --tone if given, else the profile's style — a
 * pitch name expanded, or the person's own words — else none.
 *
 * @param {{ style?: string }} [narration]  the profile's narration block
 * @param {string} [tone]                   --tone, for this run only
 * @returns {string|null}
 */
export function styleFor(narration = {}, tone) {
  if (tone) return toneBrief(tone);
  const style = narration?.style;
  if (!style) return null;
  return Object.hasOwn(TONES, style) ? TONES[/** @type {keyof typeof TONES} */ (style)] : style;
}

/**
 * One line per pitch, to copy the SHAPE of. A 14B told "feature then benefit"
 * with 28 words of room still wrote seven; given a line to imitate, a model
 * that size reliably does. Generic UI English on purpose — no one product's
 * nouns, the same rule VIEW_ONLY keeps in refusals.mjs — because a model also
 * copies WORDS, and an example about one app leaks into another's video.
 * Copying four words in a row is refused (claims.mjs:copiesExample).
 */
export const EXAMPLES = {
  dry: 'Opens the run log: every step, what went in, and how long it took.',
  benefit: 'Pick a template, and every new project starts from settings you already trust.',
  problem: 'Settings scattered across five files? Here they sit on one page, checked as you type.',
  punchy: 'One click. The whole report, rebuilt.',
};

/**
 * The example for a pitch's brief, or null for a brief a person wrote — their
 * words are the whole instruction, and an example would override them.
 *
 * @param {string|null|undefined} style  the brief styleFor resolved
 */
export function exampleFor(style) {
  const name = Object.keys(TONES).find((k) => TONES[/** @type {keyof typeof TONES} */ (k)] === style);
  return name ? EXAMPLES[/** @type {keyof typeof EXAMPLES} */ (name)] : null;
}
