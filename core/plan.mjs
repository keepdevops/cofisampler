/**
 * Screens → a video with a shape.
 *
 * scaffold.mjs proposes beats for ONE screen and orders them
 * observation-then-mutation, because a probe of a single state is invalidated
 * by anything that changes it. A tour has real screens, so it can have an arc
 * instead: open on the product, visit each place in turn, close.
 *
 * ── Weights are the interesting part ──────────────────────────────────────
 *
 * Every beat carries a `weight`, and core/fit.mjs drops the lightest first. The
 * weights here descend by screen, so shortening a tour degrades the way a
 * person would shorten it: the 2-minute cut visits everything, the 30-second
 * cut is the home screen and one more, and the 15-second cut is the home screen.
 * Nothing has to re-plan for that to work — the ordering is already in the file.
 *
 * Nothing here invents a selector. Every beat is anchored to something
 * explore.mjs actually saw, and a beat with nothing to hang on is skipped.
 */

import { awaitBeat, AGENT_RESULT_TIMEOUT } from './plan-controls.mjs';
import { screenBeats } from './plan-screen.mjs';
import { orderScreensByFlow } from './knowledge/flows.mjs';

import { mayOperate, bareLabel, UTILITY, AGENT_WORK, workBoost } from './refusals.mjs';
import { isSpecific } from './selector-rank.mjs';
import { CODE_HOST } from './type-sample.mjs';

/** Weight of the first screen's beats; each later screen is worth less. */
const SCREEN_WEIGHT = 50;
const SCREEN_STEP = 6;

/**
 * The buttons worth filming on a screen, best first, or [].
 *
 * Same scoring as scaffold.mjs's pickButton, plus the short refusal check in
 * core/refusals.mjs — which holds back only what would end the session, destroy
 * the subject of the video, or spend money. Deploy, Run, Launch, Generate and
 * Fix are pressed: they are what the product does.
 *
 * **Every scoring survivor is returned, not just the winner.** A screen with
 * Generate and Fix used to contribute one press (whichever scored highest) and
 * the other button — often the one the video exists to show — never ran. Length
 * is fit.mjs's problem; this produces the pool. Capped per screen so a toolbar
 * of twelve ordinary actions does not become twelve click beats.
 *
 * A refused button is FILTERED, not merely penalised. It used to score -100 and
 * survive on the "> 0" test at the end, which happened to work — but a refusal
 * expressed as a preference is one scoring tweak away from being outvoted.
 *
 * @returns { buttons, refused } — refusals are returned so the caller can say
 *   why there is no click beat, rather than leaving the user to guess.
 */
const PRESS_PER_SCREEN = 4;

function pickButtons(buttons = [], refuse = [], inert = new Set()) {
  const refused = [];
  const candidates = buttons.filter((b) => !b.disabled).filter((b) => {
    const verdict = mayOperate(b.text || '', refuse);
    if (!verdict.ok) refused.push(verdict.reason);
    return verdict.ok;
  });
  const scored = candidates.map((b, i) => {
    const t = (b.text || '').trim();
    let score = -i * 0.1;
    if (t.length >= 3) score += 3;
    if (/\s/.test(t)) score += 2;
    if (!t) score -= 5;
    if (t.length > 0 && t.length <= 2) score -= 4;
    if (UTILITY.test(t) || UTILITY.test(b.selector || '')) score -= 6;
    // The button that runs the product outranks everything else on the screen.
    // Big enough to beat DOM order and the multi-word bonus together: given
    // "Configure Agents" and "🚀 Launch Agent Swarm", the swarm is the shot.
    // Shared with scaffold.mjs's pickButton — one scoring rule, two callers.
    score += workBoost(t);
    // What the tour already found out. A control it pressed and watched change
    // nothing is a poor shot: the beat can only ever fail verification and film
    // as a broken take. Calculator's "All Clear" and "Change Sign" were both
    // recorded inert during exploration and both were then planned as the
    // press, so the evidence existed and simply never reached here.
    //
    // A PENALTY, never a filter — learned.mjs is explicit that inert is not a
    // trap: "Run" can start a background job and look identical for a second,
    // and refusing those would take the product out of the video of the
    // product. Ranked last still means pressed when it is the best there is.
    if (inert.has(bareLabel(t).toLowerCase())) score -= 4;
    return { b, score };
  });
  scored.sort((x, y) => y.score - x.score);
  return {
    buttons: scored.filter((s) => s.score > 0).slice(0, PRESS_PER_SCREEN).map((s) => s.b),
    refused,
  };
}

/** A beat anchored to a probed element, or null when nothing is usable. */
function anchored(el, beat, { matchByText = true } = {}) {
  if (!el) return null;
  const frame = el.frame ? { frame: el.frame } : {};
  const selector = el.selector || el.tag;
  if (!selector) return null;
  const out = { ...beat, ...frame, selector };
  if (matchByText && el.text && !isSpecific(selector)) out.text = el.text;
  return out;
}

/**
 * Plan a video.
 *
 * @param opts { screens, name, tail, title, press, refuse }
 * @returns { beats, notes }
 */
export function planTour(opts = {}) {
  const screens = opts.knowledge
    ? orderScreensByFlow(opts.screens || [], opts.knowledge)
    : (opts.screens || []);
  const name = opts.name || 'this application';
  const notes = [];
  if (screens.length === 0) throw new Error('plan: no screens to build a video from');

  const home = screens[0];
  const ready = home.probe?.ready || 'body';
  // The caller derives this (brand, or the shortest half of a compound title).
  // Falling back to the raw <title> puts "App — Long Marketing Tagline" on the
  // title plate, which is a headline nobody would have written.
  const title = opts.title || home.digest?.brand || name;
  // The plate renders chapter as the headline and caption beneath it, so the
  // caption is the TAGLINE — repeating the product name in both is not a title
  // card, it is the same word twice.
  const d = home.digest || {};
  const tagline = (() => {
    const halves = String(d.title || '').split(/\s+[|·—–-]\s+/).map((x) => x.trim()).filter(Boolean);
    const other = halves.length >= 2 ? halves.find((h) => h !== title) : null;
    const raw = other || d.description || d.lede || '';
    return raw.length > 52 ? `${raw.slice(0, 51).replace(/[,;:.\s]+$/, '')}…` : raw;
  })();

  const beats = [{
    id: '01-open',
    // The title plate renders `chapter` as its headline and `caption` beneath
    // (see core/template.mjs). Both must be the PRODUCT: a slug typed at the
    // command line has no business being the biggest text in the video.
    chapter: title,
    caption: tagline || title,
    action: 'hold',
    selector: ready,
    hold: 3,
    position: 'center',
    weight: 100,
    pinned: true,
  }];

  // `sequential` when the screens form one forward journey rather than spokes
  // off the front door — a --path route, or a deep chain. `replayed` tracks how
  // many of the cumulative steps have already been filmed.
  const sequential = screens.slice(1).every((s) => s.kind === 'route' || s.kind === 'deep');
  const state = {
    homeUrl: home.url, sequential, replayed: 0,
    // Labels already filmed, so a sidebar control is shown once not six times.
    seenLabels: new Set(),
    // Every label the route or the tail already presses.
    filmedLabels: [
      ...screens.flatMap((sc) => (sc.steps || []).map((st) => st.text)),
      ...(opts.tail || []).map((t) => t.text),
    ].filter(Boolean),
    // Labels the user asked to leave alone. Reaches the control planner too,
    // so --refuse covers a checkbox as well as a button.
    refuse: opts.refuse || [],
    knowledge: opts.knowledge || null,
  };
  // A press must happen while ITS screen is on screen. Emitting every press at
  // the END of the video is what the first version did, and three of four beats
  // then failed on a real application: each was anchored to a different screen's
  // probe, and by the time they ran the browser was wherever the last navigation
  // beat left it. Only a global nav button survived. So the press goes inside the
  // screen's own block, last — observation before mutation, exactly the ordering
  // rule scaffold.mjs follows — and the next screen re-navigates from home.
  const pressLabels = new Set(state.filmedLabels.map((l) => String(l).toLowerCase().trim()));
  // And the same control by POSITION, which a label cannot always catch. One
  // physical control can present two identities: macOS Calculator's clear key
  // reports itself as "Clear" while there is input and "All Clear" once there
  // is none, with a different accessibility id for each. The label rule below
  // sees two buttons; the screen has one, and pressing it a second time is a
  // guaranteed no-op that fails verification and films as a broken take.
  //
  // Keyed on the rect, which both probe paths carry (core/probe.mjs for the
  // browser, ax-map.mjs for accessibility). Absent, this rule simply does not
  // apply — it never invents an identity that was not measured.
  const placeOf = (c) => (c?.rect && Number.isFinite(c.rect.x)
    ? `${Math.round(c.rect.x)},${Math.round(c.rect.y)},${Math.round(c.rect.w)},${Math.round(c.rect.h)}`
    : null);
  // Seeded with the ROUTE STEPS, exactly as filmedLabels is. The real collision
  // on Calculator was not between two presses: the step that REACHED the second
  // screen pressed the clear key while it read "Clear", and that screen's own
  // press beat then pressed the same key while it read "All Clear".
  const pressedAt = new Set(
    screens.flatMap((sc) => (sc.steps || []).map(placeOf)).filter(Boolean));
  // What this tour observed, lowercased to match bareLabel comparisons. Passed
  // in rather than read from the learned store, so planning stays pure and the
  // freshest evidence — this walk's own — is what it uses.
  const inertLabels = new Set(
    (opts.lessons || [])
      .filter((l) => l.outcome === 'inert')
      .map((l) => String(l.label || '').toLowerCase().trim())
      .filter(Boolean));
  let pressed = 0;

  const pressBeatsFor = (screen, i, made = []) => {
    if (opts.press === false) return [];
    const alreadyPlaced = [];
    const fresh = (screen.probe?.buttons || [])
      .filter((b) => !pressLabels.has(String(b.text || '').toLowerCase().trim()))
      .filter((b) => {
        const place = placeOf(b);
        if (!place || !pressedAt.has(place)) return true;
        alreadyPlaced.push(b.text || place);
        return false;
      });
    const { buttons, refused } = pickButtons(fresh, opts.refuse, inertLabels);
    // Said out loud, like a refusal. A control skipped for sharing a position
    // with one already filmed looks, from the outside, exactly like a control
    // cofisample failed to notice.
    for (const label of alreadyPlaced) {
      notes.push(`not pressed again: "${label}" is the same control as one already filmed, `
        + 'in a different state');
    }
    // Say what was held back. A silent absence is indistinguishable from a screen
    // with no buttons, and the difference decides whether --refuse needs changing.
    for (const reason of refused) notes.push(`not pressed: ${reason}`);
    if (buttons.length === 0) return [];
    const n = 80 + i;
    const arrival = [...made].reverse()
      .find((b) => b.action === 'click' || b.action === 'goto' || b.action === 'tabTo');
    const out = [];
    for (const [k, button] of buttons.entries()) {
      const click = anchored(button, {
        id: k === 0 ? `${n}-do` : `${n}-do-${k + 1}`,
        chapter: screen.name || 'Do something',
        caption: button.text ? `${button.text}` : 'One click does the work.',
        action: 'click',
        hold: 2.5,
        position: 'bottom',
        // Below the result it produces, above ordinary screen furniture.
        // Descend so fit drops the fourth press before the first.
        weight: 45 - i - k,
      });
      if (!click) continue;
      click.label = button.text || click.selector;
      // The press only works if the navigation that REACHES this screen survived
      // the cut. fit.mjs dropped a screen's route to hit 1:30 and left its press
      // behind, which then clicked at whatever screen the browser was on.
      if (arrival) click.needs = arrival.id;
      // A button in a persistent sidebar is on every screen. Pressing it once per
      // screen produces four identical beats, which is the video stuttering rather
      // than the product doing four things.
      pressLabels.add(String(button.text || '').toLowerCase().trim());
      const place = placeOf(button);
      if (place) pressedAt.add(place);
      pressed += 1;
      out.push(click);
      out.push(awaitBeat({
        id: k === 0 ? `${n}-result` : `${n}-result-${k + 1}`,
        chapter: screen.name || 'The result',
        caption: 'And here is the result.',
        weight: 46 - i - k,
        // A result with no press to produce it is a beat waiting for nothing.
        needs: click.id,
        // Work an agent platform does is not a page load. A launch or a run is
        // still thinking well after 30s, and the default gives up and films the
        // spinner. Only for the presses that started that kind of work — every
        // other result keeps the shorter default, so a screen that simply never
        // changes is not two minutes of dead recording.
        ...(AGENT_WORK.test(bareLabel(button.text || ''))
          ? { timeout: AGENT_RESULT_TIMEOUT } : {}),
      }));
    }
    return out;
  };

  screens.forEach((screen, i) => {
    const weight = SCREEN_WEIGHT - i * SCREEN_STEP;
    const made = screenBeats(screen, i, weight, state);
    if (made.length === 0) {
      notes.push(`${screen.name}: nothing worth filming on it — skipped`);
      return;
    }
    beats.push(...made, ...pressBeatsFor(screen, i, made));
  });

  if (opts.press === false) notes.push('buttons left alone (--no-press)');
  else if (pressed === 0) notes.push('no button meaningful enough to press on any screen');

  // Trailing route steps that opened no screen — the "Launch" at the end of a
  // flow. Filmed just before the outro, which is where they happen.
  for (const [i, step] of (opts.tail || []).entries()) {
    beats.push({
      id: `95-do-${i + 1}`,
      chapter: 'Run it',
      caption: step.text,
      action: 'click',
      selector: step.selector,
      text: step.text,
      label: step.text,
      hold: 3,
      position: 'bottom',
      weight: 30,
    });
  }

  // Something was triggered at the end of the route — wait for what it produced
  // and film that. Without this the video ends on the button press, which is the
  // least interesting frame of the whole thing.
  if ((opts.tail || []).length > 0) {
    beats.push(awaitBeat({
      id: '96-result',
      chapter: 'The result',
      caption: opts.resultCaption || 'And here is what comes back.',
      selector: opts.resultSelector,
    }));
  }

  beats.push({
    id: '99-outro',
    chapter: title,
    caption: tagline || title,
    action: 'hold',
    selector: ready,
    hold: 3,
    position: 'center',
    weight: 100,
    pinned: true,
  });

  const toured = screens.length;
  notes.push(`${toured} screen(s) toured: ${screens.map((s) => s.name).join(', ')}`);
  return { beats: preserveConnect(beats), notes };
}

/**
 * A connect beat is anchored to ports that exist because of the document on
 * screen. A type beat into a code editor fill('')s that document first. Drop
 * those types when a connect is in the cut — connect is the product, typing
 * over the source is decoration.
 */
function preserveConnect(beats) {
  if (!beats.some((b) => b.action === 'connect')) return beats;
  return beats.filter((b) => !(
    b.action === 'type' && CODE_HOST.test(String(b.selector || ''))
  ));
}
