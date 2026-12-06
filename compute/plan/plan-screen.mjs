// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The beats for ONE screen: get there, then look at what is there.
 *
 * Split from plan.mjs so that module is about the SHAPE of a video — open,
 * visit each place, close — and this is about what a single screen is worth
 * filming. The two change for different reasons and were reaching the size
 * where neither was easy to read.
 */

import { controlBeats, pickerCardLabels } from './plan-controls.mjs';
import { sampleInput, willRepair, looksLikeCode, pickTypeInput } from '../writing/type-sample.mjs';
import { isWorkSurface, isFormOpener } from './refusals.mjs';
import { pickConnection } from '../explore/probe-controls.mjs';
import { anchored } from './plan-pick.mjs';
import { arrivalBeats } from './plan-arrival.mjs';

// Re-exported: plan-press.mjs and tests imported it from here before the
// arrival logic moved to its own file.
export { reloadReaches } from './plan-arrival.mjs';

/** Two digits, so beat ids sort the way they play. */
const seq = (n) => String(n).padStart(2, '0');


/**
 * Beats for one screen: get there, then look at what is there.
 *
 * @param screen  from explore.mjs
 * @param index   0 for home; later screens get a navigation beat first
 * @param weight  what this screen's beats are worth when the video is cut
 */
export function screenBeats(screen, index, weight, opts) {
  const out = [];
  const p = screen.probe || {};
  const n = seq(index * 10 + 10);

  out.push(...arrivalBeats(screen, index, weight, opts, n));

  // The beat that got us here, if any — the last navigation beat pushed above.
  // Its id varies (`-to-N`, `-to-N-2`, `tabTo`), so it is read back rather than
  // recomputed, which would drift the moment a branch above changes shape.
  //
  // Read HERE rather than further down, because everything below only exists on
  // the screen this beat reaches — the look, the controls and the typing alike.
  // It used to be read between them, so only the controls declared it: a tour
  // of Bootstrap pressed Search, planned a hover on the overlay's search bar
  // and a type into #docsearch-input, and neither said it depended on the
  // press. fit is then free to drop the press and keep a beat that types into
  // a search box nothing opened.
  //
  // `undefined` on the screen the tour starts on, which is right: a `needs`
  // pointing at a beat that was never planned drops its dependant every time.
  const arrival = [...out].reverse().find((b) => /-(to|back)-/.test(b.id))?.id;

  // Then one beat that actually looks at the screen. A region that scrolls is
  // the better shot when there is one — it shows volume, which a static hold
  // cannot — otherwise hold on the landmark.
  const scrollable = (p.scrollables || [])[0];
  const landmark = (p.landmarks || [])[0];
  // A node editor or launch surface is operated, not panned. Scrolling
  // `div.cf-screen` was the entire second chapter of a real cut — no clicks,
  // no graph line.
  const operate = isWorkSurface(p) || pickConnection(p.ports);
  if (scrollable?.selector && !operate) {
    out.push({
      ...(scrollable.frame ? { frame: scrollable.frame } : {}),
      id: `${n}-see-${index}`,
      chapter: screen.name,
      caption: 'Everything, end to end.',
      action: 'scroll',
      selector: scrollable.selector,
      scrollSeconds: 3,
      hold: 2,
      position: 'top',
      weight,
      ...(arrival ? { needs: arrival } : {}),
    });
  } else if (!operate) {
    const hold = anchored(landmark, {
      id: `${n}-see-${index}`,
      chapter: screen.name,
      caption: screen.name,
      action: 'hover',
      hold: 2,
      position: 'bottom',
      weight,
      ...(arrival ? { needs: arrival } : {}),
    }, { matchByText: false });
    if (hold) {
      hold.highlight = hold.selector;
      out.push(hold);
    }
  }

  // Whatever this screen can be OPERATED with: a box to tick, options to choose
  // between, a list to pick from, ports to wire. `opts.done` keeps each kind to
  // one beat across the whole video rather than one per screen.
  out.push(...controlBeats(p, {
    id: n,
    chapter: screen.name,
    weight: weight - 2,
    needs: arrival,
    seen: opts.seenLabels,
    // Controls the route already presses are not filmed twice.
    filmed: opts.filmedLabels || [],
    refuse: opts.refuse || [],
    kind: opts.kind || 'own-app',
    graph: opts.graph || null,
    notes: opts.notes,
  }));

  // Typing is only worth a beat on the screen built for it.
  // A CodeMirror that already holds a document is the document: fill('') then
  // a greeting (or even an excerpt) is how a later graph-connect beat found no
  // ports. Skip unless this screen has a real Fix/Repair control, which needs
  // something broken to press.
  //
  // A picker grid (one action per card) does not spend the video's type beat
  // on a search box. A work surface still gets a prompt even if an earlier
  // screen already typed — that is the box the later Launch is supposed to run.
  const work = isWorkSurface(p);
  const form = (p.buttons || []).some((b) => isFormOpener(b.text || ''));
  // A form is typed after the opener is pressed; a work surface is typed after
  // Launch so the engine is up. Both live in plan.mjs's press block.
  const input = (work || form || (!work && pickerCardLabels(p).size))
    ? null
    : pickTypeInput(p.inputs, { refuse: opts.refuse || [], kind: opts.kind || 'own-app' });
  if (input && opts.typedOn !== true) {
    const repair = willRepair(p.buttons);
    if (!(looksLikeCode(input) && !repair)) {
      const typed = anchored(input, {
        id: `${n}-ask-${index}`,
        chapter: screen.name,
        caption: work ? 'Give it a prompt.' : 'Type, and it responds.',
        action: 'type',
        text: sampleInput(input, { repair, knowledge: opts.knowledge }),
        // Not submitting by default: pressing Enter on someone else's app could
        // do anything. Same reasoning as scaffold.mjs.
        submit: false,
        hold: 3,
        position: 'top',
        weight: weight - 1,
        ...(arrival ? { needs: arrival } : {}),
      }, { matchByText: false });
      if (typed) {
        out.push(typed);
        opts.typedOn = true;
      }
    }
  }

  return out;
}
