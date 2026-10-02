// @ts-check
/**
 * Sales pitches for the writer, by name.
 *
 * `narration.style` takes a free-text brief (core/script/cloud.mjs, VOICE), and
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
