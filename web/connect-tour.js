// @ts-check
/**
 * The tour half of the connect form: the "walk the whole app" box, everything
 * under it, and the label on the button that acts on them.
 *
 * Split from connect.js because it is a self-contained question — what to walk
 * and how long for — while connect.js is the three-step flow around it.
 */

import { $ } from './shared.js';
import { llmConnectBody } from './llm-fields.js';
import { wireTone } from './rewrite-args.js';

/**
 * What the scaffold button says. The button names the action rather than staying
 * "Scaffold": a tour opens several screens of a live application and the button
 * is the last place to say so before it happens.
 *
 * A function rather than two string literals because `doConnect` has to put the
 * label back when a scaffold fails, and a second literal there said "Scaffold
 * this profile" over a ticked tour box — the button disagreeing with the
 * checkbox about what pressing it would do.
 */
export function connectLabel() {
  return $('#dotour')?.checked ? 'Tour this app and build a profile' : 'Scaffold this profile';
}

export function wireTourToggle() {
  const box = $('#dotour');
  if (!box) return;
  const sync = () => {
    const opts = $('#touropts');
    if (opts) opts.hidden = !box.checked;
    const go = $('#doconnect');
    if (go) go.textContent = connectLabel();
  };
  box.onchange = sync;
  sync();
  wireTone($('#writer'), $('#tone'), $('#tonenote'));
}

/**
 * The tour half of the connect form, as the /api/connect body.
 *
 * Returns {} when the box is unticked, which is what keeps the original
 * behaviour byte-identical: no tour key, no tour on the server.
 */
export function tourBody() {
  if (!$('#dotour')?.checked) return {};
  const val = (id) => ($(id)?.value || '').trim() || undefined;
  return {
    tour: true,
    target: val('#target'),
    writer: val('#writer'),
    tone: val('#tone'),
    // Blank is "the default", not zero: a 0 would be refused by the server.
    maxHold: val('#maxhold') ? Number(val('#maxhold')) : undefined,
    maxScreens: Number($('#maxscreens')?.value) || undefined,
    // Positive checkbox: following grids is the default, matching the engine.
    noFollowButtons: $('#followbuttons') ? !$('#followbuttons').checked : false,
    exploreAllCards: !!$('#allcards')?.checked,
    noPress: !!$('#nopress')?.checked,
    deep: !!$('#deep')?.checked,
    llmExplore: !!$('#llmexplore')?.checked,
    llmPath: !!$('#tourllmpath')?.checked,
    readHelp: !!$('#readhelp')?.checked,
    path: val('#path'),
    pathOnly: Boolean(val('#path')),
    refuse: val('#refuse'),
    ...llmConnectBody({
      url: $('#tourllmurl')?.value,
      model: $('#tourllmmodel')?.value,
      engine: $('#tourllmengine')?.value,
    }),
  };
}
