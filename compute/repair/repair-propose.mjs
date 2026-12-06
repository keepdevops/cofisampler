// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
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
 * key path in cofisample makes (`--writer heuristic`, `--provider say`). A model
 * can still be supplied to compute/repair/repair-loop.mjs as `propose`; this is what runs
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
  // A connection is anchored to two PORTS. Absent from this table until the
  // destroyed-precondition rule needed it: a node editor with no diagram loaded
  // still offers its whole navigation, so "the screen offered nothing" is never
  // true — what is true is that it offered no ports.
  connect: 'ports',
};

/** The app's own words, normalised — not fuzzy. See the prefix test. */
const norm = (s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().toLowerCase() : '');

/** What a beat calls the thing it points at: a control's label, a tab's text. */
const nameOf = (beat) => norm(beat.label) || norm(beat.text);

/**
 * The beat that destroyed a later beat's precondition, if capture saw one.
 *
 * `needs` names a prerequisite; nothing has ever expressed **this beat destroys
 * that one**. The vocabulary for the answer already existed — `applyRepair`
 * accepts `moveAfter` and `excludes`, and `fit.mjs` resolves exclusions — and
 * nothing ever emitted either, so the only tool the proposer had was `drop`. On
 * a real application that meant reaching zero failures by deleting the graph
 * connection: the one beat that showed the product doing its job.
 *
 * ── Evidence, never a theory about the app ────────────────────────────────
 *
 * This does not reason about what an application derives from what. It uses one
 * fact capture recorded about ITSELF: `type` calls `fill('')` before it types,
 * so a `type` beat over a non-empty field DID discard that content. Capture
 * reports those beats in `overwrote`; with no such report, nothing here fires
 * and the old drop stands.
 *
 * Three guards, each one a way the blame could be wrong:
 *   · the overwrite must come BEFORE the failure in the cut
 *   · the screen must offer nothing OF THE KIND this beat needed — if a control
 *     of that kind is right there, this is an anchoring problem and the
 *     re-anchor below is the honest fix
 *   · nothing between the two may `needs` the beat being moved, or the move
 *     strands its dependant
 */
function destroyedBy(beat, failure, opts) {
  // Nothing of the KIND this beat needed. Not "an empty screen": a node editor
  // with no diagram loaded still offers its whole navigation, and requiring the
  // screen to be bare meant the rule never fired on the app it was written for.
  const kind = KIND_OF[beat.action];
  if (!kind) return null;
  if ((failure.offers || []).some((o) => o.kind === kind)) return null;
  const order = new Map((opts.beats || []).map((b, i) => [b.id, i]));
  const at = order.get(beat.id);
  const culprit = (opts.overwrote || [])
    .filter((o) => order.has(o.id) && order.get(o.id) < at)
    .sort((a, b) => order.get(b.id) - order.get(a.id))[0];
  if (!culprit) return null;

  const between = (opts.beats || [])
    .filter((b) => order.get(b.id) > order.get(culprit.id) && order.get(b.id) <= at);
  if (between.some((b) => b.needs === culprit.id)) return null;
  return culprit;
}

/**
 * @param opts { beats, failures, anchors, overwrote } — each failure { id, error, offers },
 *        where `offers` is what the page was showing at the instant it broke:
 *        [{ kind, text, selector }]. `anchors` is the learned store's anchor
 *        section: what each label was anchored to when it last worked.
 * @returns { edits } for applyRepair — one edit per failing beat, never more.
 */
export function proposeRepair(opts = {}) {
  const beats = opts.beats || [];
  const byId = new Map(beats.map((b) => [b.id, b]));
  const edits = [];

  // At most one per lap: the loop re-captures after every change, and a second
  // reorder proposed from evidence the first one invalidates is a guess.
  let moved = false;

  for (const failure of (opts.failures || [])) {
    const beat = byId.get(failure.id);
    if (!beat) continue;
    const offers = [].concat(failure.offers || []);
    const name = nameOf(beat);

    // Before the naming check, deliberately: a `connect` beat names nothing —
    // it holds two port selectors — so the drop below would fire first and take
    // the connection out of the video for a reason that is not why it failed.
    if (!moved) {
      const culprit = destroyedBy(beat, failure, opts);
      if (culprit) {
        moved = true;
        edits.push({
          id: culprit.id,
          moveAfter: beat.id,
          reason: `"${culprit.id}" overwrote ${culprit.selector}, and "${beat.id}" found `
            + 'nothing on the screen afterwards. Moved it after, so the video keeps both.',
        });
        continue;
      }
    }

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
      // An earlier run that WORKED is evidence, not a guess. If the store holds
      // the selector this label was anchored to when it last succeeded, and
      // exactly one of the offers is that selector, then which one this beat
      // meant is known — by the same standard `offers` itself is trusted, which
      // is that cofisample observed it rather than reasoned about it.
      const chose = opts.anchors?.[beat.label]?.chose?.selector
        || opts.anchors?.[beat.text]?.chose?.selector;
      const remembered = chose ? matches.filter((m) => m.selector === chose) : [];
      if (remembered.length === 1) {
        edits.push({ id: beat.id, selector: remembered[0].selector });
        continue;
      }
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
