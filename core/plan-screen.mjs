/**
 * The beats for ONE screen: get there, then look at what is there.
 *
 * Split from plan.mjs so that module is about the SHAPE of a video — open,
 * visit each place, close — and this is about what a single screen is worth
 * filming. The two change for different reasons and were reaching the size
 * where neither was easy to read.
 */

import { controlBeats, pickerCardLabels } from './plan-controls.mjs';
import { sampleInput, willRepair, looksLikeCode, pickTypeInput } from './type-sample.mjs';
import { isWorkSurface, isFormOpener } from './refusals.mjs';
import { pickConnection } from './probe-controls.mjs';
import { isSpecific } from './selector-rank.mjs';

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

/** Two digits, so beat ids sort the way they play. */
const seq = (n) => String(n).padStart(2, '0');


/**
 * Beats for one screen: get there, then look at what is there.
 *
 * @param screen  from explore.mjs
 * @param index   0 for home; later screens get a navigation beat first
 * @param weight  what this screen's beats are worth when the video is cut
 */
/**
 * Two URLs that address the same page.
 *
 * Compared as URLs, not as strings, because the two sides come from different
 * places and spell the same address differently: `page.url()` normalises and
 * adds a trailing slash, while the URL a person types on the command line does
 * not. `http://localhost:5180` and `http://localhost:5180/` compared unequal,
 * so a single-page application's screens looked like different pages and each
 * got a `goto` — which reloads the front door and leaves every following beat
 * filming the wrong tab. Measured on a real app: 5 of 19 beats failed, all of
 * them downstream of one of these.
 *
 * The hash is dropped too. A router that keeps its state there is a real case,
 * but a hash route reached by CLICKING is still reached by clicking; the beat
 * that replays the click is right either way, and a goto to `#/` is not.
 */
function sameUrl(a, b) {
  if (!a || !b) return false;
  try {
    const x = new URL(a);
    const y = new URL(b);
    x.hash = '';
    y.hash = '';
    return x.href.replace(/\/$/, '') === y.href.replace(/\/$/, '');
  } catch {
    return String(a) === String(b);
  }
}

/**
 * Does reloading `screen.url` bring this screen back?
 *
 * Only when that URL is how the screen was reached: the front door, which
 * capture opens, or a screen whose arrival beat is a goto to that address. A
 * screen reached by PRESSING still reports a URL — in a single-page app, the
 * one it was pressed from — and reloading it lands on whatever lives there. A
 * tour of the Cofiswarm workbench reloaded `?layout=coordinator` between two
 * presses on Workspace Prompt, filmed "Choose Coordinator" instead, and the
 * press after it failed with "nothing matches". The arrival above already
 * refuses a goto for these screens; this is the same knowledge, asked by the
 * reload path in plan.mjs.
 *
 * @param {{ url?: string|null }} screen
 * @param {{ index?: number, arrival?: { action?: string, url?: string }|null, homeUrl?: string }} ctx
 */
export function reloadReaches(screen, { index = 0, arrival = null, homeUrl } = {}) {
  if (!screen?.url) return false;
  if (index === 0) return sameUrl(screen.url, homeUrl);
  return arrival?.action === 'goto' && sameUrl(arrival.url, screen.url);
}

export function screenBeats(screen, index, weight, opts) {
  const out = [];
  const p = screen.probe || {};
  const n = seq(index * 10 + 10);

  // Getting there is itself a beat: it shows the navigation, which is half of
  // what a viewer needs to believe they could use the app themselves.
  if (index > 0) {
    // STEPS WIN over a URL. In a single-page application every screen reports
    // the same `url`, so a goto beat does not navigate to it — it reloads and
    // lands back on the front door, and every beat after it films the wrong
    // screen. Whenever the explorer recorded the clicks it took to get here,
    // those clicks are the navigation.
    const recorded = screen.steps?.length ? screen.steps : null;
    const sameUrlAsHome = !screen.url || sameUrl(screen.url, opts.homeUrl);

    if (recorded || screen.kind === 'card' || screen.kind === 'option') {
      // Only the steps this screen adds. They are stored cumulatively from the
      // front door, so replaying all of them for every screen would walk the
      // whole route again per scene.
      const all = recorded || [{ selector: screen.selector, text: screen.text }];

      // Trimming to the NEW steps is only valid along one forward chain, where
      // each screen's steps really are a superset of the last one's. Card
      // branches are SIBLINGS: each returns to the front door and picks its own
      // card, so screen 3's [Hierarchical, Configure Agents] shares nothing with
      // screen 2's [Orchestrator, Configure Agents].
      //
      // Trimming them anyway dropped the card click and left the video pressing
      // "Configure Agents" on a picker where nothing was picked — a button the
      // app quite correctly keeps disabled. Every branch replays in full.
      //
      // Where the clicks START is part of that. A screen reached by a link and
      // then clicks — Setup, then "Next step" — records them from Setup
      // (`stepsFrom`), and they mean nothing anywhere else: replayed from the
      // front door, or picked up wherever the last screen left the browser,
      // "Next step" lands on a page that does not have it. So continuing is
      // only allowed when the replay so far started from the same place.
      const origin = screen.stepsFrom && !sameUrl(screen.stepsFrom, opts.homeUrl)
        ? screen.stepsFrom : null;
      const startedHere = opts.replayedFrom === undefined
        || sameUrl(opts.replayedFrom, origin || opts.homeUrl);
      const continuing = opts.sequential && startedHere;
      const fresh = continuing ? all.slice(opts.replayed ?? 0) : all;
      const steps = fresh.length ? fresh : all.slice(-1);

      // Back to the picker only when this screen branches off the front door.
      // A sequential route continues from where the last screen left off, and
      // sending it home would undo everything it just walked through.
      //
      // And never when the front door IS this screen's URL. In a single-page
      // application "going back to the picker" is a full reload: the nav control
      // was on screen the whole time and did not need one, and the reload throws
      // away every earlier beat's work. Measured on a real React app — a beat
      // had loaded a diagram, and each screen's back-goto reset the editor to
      // empty, so the node editor two beats later had no nodes to connect.
      if (origin && !continuing) {
        // Always a reload when the clicks start somewhere else: they assume
        // that page as it first loads, before anything on it was pressed.
        out.push({
          id: `${n}-back-${index}`,
          chapter: screen.name,
          caption: screen.name,
          action: 'goto',
          url: origin,
          hold: 1.6,
          position: 'bottom',
          // Plumbing, like a press block's `-back-` reload.
          narration: false,
          // Above the clicks it exists for: fit drops the lightest first.
          weight: weight + 3,
        });
      } else if (!origin && !continuing && !sameUrlAsHome) {
        out.push({
          id: `${n}-back-${index}`,
          chapter: screen.name,
          caption: opts.pickerCaption || 'Back to the start.',
          action: 'goto',
          url: opts.homeUrl,
          hold: 1.6,
          position: 'bottom',
          weight: weight + 3,
        });
      }
      opts.replayed = all.length;
      opts.replayedFrom = origin || opts.homeUrl;
      steps.forEach((step, s) => {
        const id = steps.length > 1 ? `${n}-to-${index}-${s + 1}` : `${n}-to-${index}`;
        const pick = step.action === 'selectOption' || screen.kind === 'option';
        out.push({
          id,
          chapter: screen.name,
          caption: step.text,
          action: pick ? 'selectOption' : 'click',
          selector: step.selector,
          text: step.text,
          ...(pick ? { option: step.option || step.text } : {}),
          label: step.text,
          // The intermediate clicks are plumbing; only the last one arrives.
          hold: s === steps.length - 1 ? 2.5 : 1.6,
          position: 'bottom',
          weight: weight + 2,
          // Each step of a route only works because the one before it ran. A
          // wizard's "Configure Agents" is disabled until a card is chosen, so
          // dropping the card click to save four seconds leaves a beat that can
          // never succeed. fit.mjs drops the dependants with it.
          ...(s > 0 ? { needs: `${n}-to-${index}-${s}` } : {}),
        });
      });
    } else if (screen.kind === 'tab') {
      // A tab switch on whatever page is up: no longer a known replay point.
      opts.replayedFrom = null;
      out.push({
        id: `${n}-to-${index}`,
        chapter: screen.name,
        caption: `There is more under ${screen.text}.`,
        action: 'tabTo',
        selector: screen.selector || '[role="tab"]',
        text: screen.text,
        hold: 2.5,
        position: 'bottom',
        weight: weight + 2,
      });
    } else if (!sameUrlAsHome) {
      // The browser is now on this page with nothing pressed: a screen whose
      // clicks start HERE can continue from it without reloading.
      opts.replayed = 0;
      opts.replayedFrom = screen.url;
      out.push({
        id: `${n}-to-${index}`,
        chapter: screen.name,
        caption: screen.name,
        action: 'goto',
        url: screen.url,
        hold: 2.5,
        position: 'bottom',
        weight: weight + 2,
      });
    }
  }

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
