/**
 * Propose fixes for the beats a capture could not run — with no model.
 *
 * The insight that makes this offline: a beat already carries the durable
 * identity of what it pointed at. `plan-controls.mjs` writes `label` onto a
 * checkbox beat and `text` onto a tab beat, and those are the app's own words.
 * The selector is the fragile part, and it is the part that just broke. So the
 * whole proposal is: find the control the page is offering under that same
 * name, of that same kind, and re-anchor to it.
 *
 * Everything it cannot identify that way becomes a drop with a reason —
 * deliberately, because the alternative is guessing, and a video that presses
 * the wrong control and reports success is worse than one beat that failed.
 *
 * `--repair` therefore needs no API key, which is the same bargain every other
 * key path in herocap makes (`--writer heuristic`, `--provider say`). A model
 * can still be supplied to core/repair-loop.mjs as `propose`; this is what runs
 * when none is.
 *
 * Pure: plain objects in, plain objects out, and every proposal is re-checked by
 * applyRepair before it can touch a beat.
 */

/**
 * Which probe kind a beat's action is about.
 *
 * Kind is checked because a "Run" *button* is not the "Run" *checkbox* the beat
 * was ticking. Same word, different demonstration.
 */
const KIND_OF = {
  check: 'checkboxes',
  uncheck: 'checkboxes',
  pick: 'radios',
  choose: 'selects',
  select: 'selects',
  type: 'inputs',
  tabTo: 'tabs',
  click: 'buttons',
  press: 'buttons',
};

/** The app's own words, normalised — not fuzzy. See the prefix test. */
const norm = (s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().toLowerCase() : '');

/** What a beat calls the thing it points at: a control's label, a tab's text. */
const nameOf = (beat) => norm(beat.label) || norm(beat.text);

/**
 * @param opts { beats, failures } — each failure { id, error, offers }, where
 *        `offers` is what the page was showing at the instant it broke:
 *        [{ kind, text, selector }].
 * @returns { edits } for applyRepair — one edit per failing beat, never more.
 */
export function proposeRepair(opts = {}) {
  const beats = opts.beats || [];
  const byId = new Map(beats.map((b) => [b.id, b]));
  const edits = [];

  for (const failure of (opts.failures || [])) {
    const beat = byId.get(failure.id);
    if (!beat) continue;
    const offers = [].concat(failure.offers || []);
    const name = nameOf(beat);

    if (!name) {
      edits.push({
        id: beat.id,
        drop: true,
        reason: 'nothing names what this beat was pointing at — only a selector, '
          + 'and that is what failed, so there is no way to find it again',
      });
      continue;
    }

    const kind = KIND_OF[beat.action];
    const sameName = offers.filter((o) => norm(o.text) === name);
    const matches = kind ? sameName.filter((o) => o.kind === kind) : sameName;

    if (matches.length === 0) {
      edits.push({
        id: beat.id,
        drop: true,
        reason: sameName.length > 0
          // Named right, shaped wrong: worth saying, because it usually means
          // the app moved the control rather than removed it.
          ? `the screen offers "${beat.label || beat.text}" but not as something to `
            + `${beat.action} — the beat would demonstrate a different thing`
          : `nothing on the screen is called "${beat.label || beat.text}" any more`,
      });
      continue;
    }

    if (matches.length > 1) {
      // The selector-identity bug in its newest costume. Four controls
      // answering to one name is how a node editor collapsed to a single port;
      // picking one at random here would do the same damage with a straight face.
      edits.push({
        id: beat.id,
        drop: true,
        reason: `${matches.length} controls on the screen are called `
          + `"${beat.label || beat.text}", so which one this beat meant cannot be known`,
      });
      continue;
    }

    if (matches[0].selector === beat.selector) {
      // The page is offering exactly what already failed. Re-proposing it costs
      // a whole recording to learn nothing.
      edits.push({
        id: beat.id,
        drop: true,
        reason: `"${beat.label || beat.text}" is still on the screen at the same `
          + 'selector, so this is not an anchoring problem — the control did not '
          + 'respond. Check whether it is disabled at this point in the tour.',
      });
      continue;
    }

    edits.push({ id: beat.id, selector: matches[0].selector });
  }

  return { edits };
}
