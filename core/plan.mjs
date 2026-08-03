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

/** Chrome and utility controls make a poor headline action. Mirrors scaffold. */
const UTILITY = /(theme|dark mode|light mode|close|dismiss|menu|settings|toggle|expand|collapse|help|search|sign in|log ?in)/i;

/** Never clicked, even when it scores well. Mirrors explore's refusal list. */
const FORBIDDEN = /(log ?out|sign ?out|delete|remove|destroy|revoke|reset|deactivate)/i;

/** An id/testid/aria selector already identifies one element; see scaffold.mjs. */
const isSpecific = (sel) => /^#|^\[data-testid|^\[aria-label/.test(sel || '');

/** Weight of the first screen's beats; each later screen is worth less. */
const SCREEN_WEIGHT = 50;
const SCREEN_STEP = 6;

/** Two digits, so beat ids sort the way they play. */
const seq = (n) => String(n).padStart(2, '0');

/**
 * The button most worth filming on a screen, or null.
 *
 * Same scoring as scaffold.mjs's pickButton, plus the refusal list: a tour
 * ranges further than a single-screen scaffold, so it meets more buttons and
 * has more chances to press a bad one.
 */
function pickButton(buttons = []) {
  const scored = buttons.filter((b) => !b.disabled).map((b, i) => {
    const t = (b.text || '').trim();
    let score = -i * 0.1;
    if (t.length >= 3) score += 3;
    if (/\s/.test(t)) score += 2;
    if (!t) score -= 5;
    if (t.length > 0 && t.length <= 2) score -= 4;
    if (UTILITY.test(t) || UTILITY.test(b.selector || '')) score -= 6;
    if (FORBIDDEN.test(t)) score -= 100;
    return { b, score };
  });
  scored.sort((x, y) => y.score - x.score);
  return scored.length > 0 && scored[0].score > 0 ? scored[0].b : null;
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
 * Beats for one screen: get there, then look at what is there.
 *
 * @param screen  from explore.mjs
 * @param index   0 for home; later screens get a navigation beat first
 * @param weight  what this screen's beats are worth when the video is cut
 */
function screenBeats(screen, index, weight, opts) {
  const out = [];
  const p = screen.probe || {};
  const n = seq(index * 10 + 10);

  // Getting there is itself a beat: it shows the navigation, which is half of
  // what a viewer needs to believe they could use the app themselves.
  if (index > 0) {
    if (screen.kind === 'card') {
      // A card screen is reached by pressing a card on the picker, so the
      // capture has to be standing on the picker first. Two beats, and the
      // return leg is deliberately brief — it is plumbing, not a scene.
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
      // One beat per click it took to get here. A plain card is one; a card on
      // a select-then-advance wizard is two, and BOTH have to be filmed or the
      // capture stops on the picker with the rest of the beats pointing at a
      // screen that never came up.
      const steps = screen.steps?.length ? screen.steps : [{ selector: screen.selector, text: screen.text }];
      steps.forEach((step, s) => {
        out.push({
          id: steps.length > 1 ? `${n}-to-${index}-${s + 1}` : `${n}-to-${index}`,
          chapter: screen.name,
          caption: step.text,
          action: 'click',
          selector: step.selector,
          text: step.text,
          label: step.text,
          // The intermediate clicks are plumbing; only the last one arrives.
          hold: s === steps.length - 1 ? 2.5 : 1.6,
          position: 'bottom',
          weight: weight + 2,
        });
      });
    } else if (screen.kind === 'tab') {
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
    } else {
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

  // Then one beat that actually looks at the screen. A region that scrolls is
  // the better shot when there is one — it shows volume, which a static hold
  // cannot — otherwise hold on the landmark.
  const scrollable = (p.scrollables || [])[0];
  const landmark = (p.landmarks || [])[0];
  if (scrollable?.selector) {
    out.push({
      ...(scrollable.frame ? { frame: scrollable.frame } : {}),
      id: `${n}-see-${index}`,
      chapter: screen.name,
      caption: 'Everything, end to end.',
      action: 'scroll',
      selector: scrollable.selector,
      scrollSeconds: 6,
      hold: 2,
      position: 'top',
      weight,
    });
  } else {
    const hold = anchored(landmark, {
      id: `${n}-see-${index}`,
      chapter: screen.name,
      caption: screen.name,
      action: 'hover',
      hold: 3,
      position: 'bottom',
      weight,
    }, { matchByText: false });
    if (hold) {
      hold.highlight = hold.selector;
      out.push(hold);
    }
  }

  // Typing is only worth a beat on the screen built for it.
  const input = (p.inputs || []).find((i) => !i.disabled);
  if (input && opts.typedOn !== true) {
    const typed = anchored(input, {
      id: `${n}-ask-${index}`,
      chapter: screen.name,
      caption: 'Type, and it responds.',
      action: 'type',
      text: 'Hello from herocap',
      // Not submitting by default: pressing Enter on someone else's app could
      // do anything. Same reasoning as scaffold.mjs.
      submit: false,
      hold: 3,
      position: 'top',
      weight: weight - 1,
    }, { matchByText: false });
    if (typed) {
      out.push(typed);
      opts.typedOn = true;
    }
  }

  return out;
}

/**
 * Plan a video.
 *
 * @param opts { screens, name, allowClick }
 * @returns { beats, notes }
 */
export function planTour(opts = {}) {
  const screens = opts.screens || [];
  const name = opts.name || 'this application';
  const notes = [];
  if (screens.length === 0) throw new Error('plan: no screens to build a video from');

  const home = screens[0];
  const ready = home.probe?.ready || 'body';
  const title = home.digest?.title || name;

  const beats = [{
    id: '01-open',
    chapter: name,
    caption: title,
    action: 'hold',
    selector: ready,
    hold: 3,
    position: 'center',
    weight: 100,
    pinned: true,
  }];

  const state = { homeUrl: home.url };
  screens.forEach((screen, i) => {
    const weight = SCREEN_WEIGHT - i * SCREEN_STEP;
    const made = screenBeats(screen, i, weight, state);
    if (made.length === 0) {
      notes.push(`${screen.name}: nothing worth filming on it — skipped`);
      return;
    }
    beats.push(...made);
  });

  // One click, at the end, on the home screen's best button. Last because it
  // changes state, and every beat before it was planned against the state as
  // it was — the same ordering rule scaffold.mjs follows, for the same reason.
  if (opts.allowClick) {
    const button = pickButton(home.probe?.buttons);
    const click = anchored(button, {
      id: '90-do',
      chapter: 'Do something',
      caption: button?.text ? `One click: ${button.text}.` : 'One click does the work.',
      action: 'click',
      hold: 3,
      position: 'bottom',
      weight: 20,
    });
    if (click) {
      click.label = button.text || click.selector;
      beats.push(click);
    } else {
      notes.push('no button safe and meaningful enough to click — no click beat');
    }
  } else {
    notes.push('no click beat: a tour does not press buttons unless asked (--allow-click)');
  }

  beats.push({
    id: '99-outro',
    chapter: name,
    // The product, not the profile directory's name — a closing card reading
    // "led60" is the internal name leaking into the picture.
    caption: title,
    action: 'hold',
    selector: ready,
    hold: 3,
    position: 'center',
    weight: 100,
    pinned: true,
  });

  const toured = screens.length;
  notes.push(`${toured} screen(s) toured: ${screens.map((s) => s.name).join(', ')}`);
  return { beats, notes };
}
