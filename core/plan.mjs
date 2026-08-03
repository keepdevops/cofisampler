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

import { awaitBeat } from './plan-controls.mjs';
import { screenBeats } from './plan-screen.mjs';

/** Chrome and utility controls make a poor headline action. Mirrors scaffold. */
const UTILITY = /(theme|dark mode|light mode|close|dismiss|menu|settings|toggle|expand|collapse|help|search|sign in|log ?in)/i;

/** Never clicked, even when it scores well. Mirrors explore's refusal list. */
const FORBIDDEN = /(log ?out|sign ?out|delete|remove|destroy|revoke|reset|deactivate)/i;

/** An id/testid/aria selector already identifies one element; see scaffold.mjs. */
const isSpecific = (sel) => /^#|^\[data-testid|^\[aria-label/.test(sel || '');

/** Weight of the first screen's beats; each later screen is worth less. */
const SCREEN_WEIGHT = 50;
const SCREEN_STEP = 6;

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
 * Plan a video.
 *
 * @param opts { screens, name, tail, title, allowClick }
 * @returns { beats, notes }
 */
export function planTour(opts = {}) {
  const screens = opts.screens || [];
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
    // One beat per KIND of control across the whole video.
    doneKinds: new Set(),
    // Every label the route or the tail already presses.
    filmedLabels: [
      ...screens.flatMap((sc) => (sc.steps || []).map((st) => st.text)),
      ...(opts.tail || []).map((t) => t.text),
    ].filter(Boolean),
  };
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
  return { beats, notes };
}
