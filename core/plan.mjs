// @ts-check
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

import { awaitBeat, AGENT_RESULT_TIMEOUT, pickerCardLabels } from './plan-controls.mjs';
import { screenBeats, reloadReaches } from './plan-screen.mjs';
import { openerFor } from './plan-disclosure.mjs';
import { orderScreensByFlow } from './knowledge/flows.mjs';

import { mayOperate, bareLabel, UTILITY, AGENT_WORK, workBoost, viewBoost, isWorkSurface,
  isFormOpener, isCommit, isStarter, isTeardown, pickDialogLeave } from './refusals.mjs';
import { isSpecific } from './selector-rank.mjs';
import { isPlaceName } from './explore-nav.mjs';

/** History / Live Statistics after launch — not "Session" or any one-word tab. */
function isAfterWork(label) {
  if (!isPlaceName(label)) return false;
  const words = bareLabel(label).split(/\s+/).filter(Boolean);
  if (words.length >= 2) return true;
  return /^(history|statistics|stats|logs|reports)\b/i.test(words[0] || '');
}
import { CODE_HOST, pickTypeInput, sampleInput, willRepair, looksLikeCode } from './type-sample.mjs';
import { describeControl, operable } from './descriptor.mjs';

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
 * Scoring returns a pool; pressBeatsFor then keeps one sequence per chapter.
 *
 * A refused button is FILTERED, not merely penalised. It used to score -100 and
 * survive on the "> 0" test at the end, which happened to work — but a refusal
 * expressed as a preference is one scoring tweak away from being outvoted.
 *
 * @returns `{ buttons, refused }` — refusals are returned so the caller can say
 *   why there is no click beat, rather than leaving the user to guess.
 */
const PRESS_PER_SCREEN = 4;
/** A work surface (launch + session + stats) earns more presses than a toolbar. */
const PRESS_WORK_SURFACE = 8;

function pressCap(probe) {
  if (isWorkSurface(probe)) return PRESS_WORK_SURFACE;
  if (pickerCardLabels(probe).size) return 1;
  return PRESS_PER_SCREEN;
}

function pickButtons(buttons = [], refuse = [], inert = new Set(), cap = PRESS_PER_SCREEN, kind = 'own-app') {
  const refused = [];
  const candidates = buttons.filter(operable).filter((b) => {
    // The whole CONTROL, not its label. On a site we do not own, the structural
    // rules in refusals.mjs are what catch a lead-capture form wearing a
    // view-only button — pass a bare string and every one of them is dead code.
    const verdict = mayOperate(b, { refuse, kind });
    // UNKNOWN is not a skip. A control cofisample cannot read is a broken
    // collector, and carrying on would press or skip on a coin toss — which is
    // what the lead-form incident actually was. Fail the tour and name the fix.
    if (verdict.unknown) throw new Error(`plan: ${verdict.reason}`);
    // The DESCRIPTOR, not the label. The run that exposed the polarity flip
    // logged "skipped Search homes near me", which is the bare-label view — the
    // very view that was wrong. describeControl omits empty fields, so an
    // ordinary button still prints as one short pair.
    if (!verdict.ok) refused.push(`${verdict.reason}  ${describeControl(b)}`);
    return verdict.ok;
  });
  const scored = candidates.map((b, i) => {
    const t = (b.text || '').trim();
    let score = -i * 0.1;
    if (t.length >= 3) score += 3;
    if (/\s/.test(t)) score += 2;
    if (!t) score -= 5;
    if (t.length > 0 && t.length <= 2) score -= 4;
    // UTILITY is own-app editorial: it calls search, help and settings chrome.
    // On a site we do not own, the controls it penalises are the only ones we
    // are allowed to press, so applying it there filters the tour down to
    // nothing. See viewBoost in core/refusals-score.mjs.
    const thirdParty = kind === 'third-party';
    if (!thirdParty && (UTILITY.test(t) || UTILITY.test(b.selector || ''))) score -= 6;
    // The button that runs the product outranks everything else on the screen.
    // Big enough to beat DOM order and the multi-word bonus together: given
    // "Configure Agents" and "🚀 Launch Agent Swarm", the swarm is the shot.
    // Shared with scaffold.mjs's pickButton — one scoring rule, two callers.
    score += thirdParty ? viewBoost(t) : workBoost(t);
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
  const top = scored.filter((s) => s.score > 0).slice(0, cap).map((s) => s.b);
  // Edit / Save must survive a crowded toolbar: the cap used to keep Add Agent
  // and Workspace Prompt and drop the card the video is supposed to finish.
  const keep = new Set(top);
  for (const b of candidates) {
    const t = b.text || '';
    if ((isFormOpener(t) || isCommit(t)) && !keep.has(b)) {
      top.push(b);
      keep.add(b);
    }
  }
  return { buttons: top, refused };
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
 * @param {object} opts  `{ screens, name, tail, title, press, refuse, kind }`
 * @returns `{ beats, notes }`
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

  // Beats are heterogeneous by design — a hold, a click, a scroll and an
  // awaitResult carry different fields — so the array must not take its type
  // from whichever kind is seeded first, which is the opening title plate.
  /** @type {object[]} */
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
  // off the front door. A single card then a corridor (Configure Agents →
  // Workspace Prompt) is one journey — treating the card as a spoke replayed
  // Fan-Out + Configure Agents before every later screen, which is the dead
  // space between chapters. Several cards are still siblings and each replays.
  const rest = screens.slice(1);
  const spokes = rest.filter((s) => s.kind === 'card' || s.kind === 'option');
  const corridor = rest.some((s) => s.kind === 'deep' || s.kind === 'route');
  const sequential = (spokes.length <= 1 && corridor)
    || rest.every((s) => s.kind === 'route' || s.kind === 'deep');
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
    kind: opts.kind || 'own-app',
    knowledge: opts.knowledge || null,
    graph: opts.graph || null,
    // The tour's notes, so a control the screen planner refuses is named.
    notes,
    // Whether the video already has its typing beat. ONE flag for both paths
    // that type — screenBeats (a plain screen) and emitType below (after a form
    // opener). It used to live on `state` in one and on the caller's `opts` in
    // the other, so neither saw the other's beat and a tour typed twice.
    typedOn: false,
  };
  // A press must happen while ITS screen is on screen. Emitting every press at
  // the END of the video is what the first version did, and three of four beats
  // then failed on a real application: each was anchored to a different screen's
  // probe, and by the time they ran the browser was wherever the last navigation
  // beat left it. Only a global nav button survived. So the press goes inside the
  // screen's own block, last — observation before mutation, exactly the ordering
  // rule scaffold.mjs follows — and the next screen re-navigates from home.
  const pressLabels = new Set(state.filmedLabels.map((l) => bareLabel(l).toLowerCase()));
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
  const teardownAt = [...screens.keys()].reverse()
    .find((i) => (screens[i].probe?.buttons || []).some((b) => isTeardown(b.text || '')));

  const pressBeatsFor = (screen, i, made = []) => {
    if (opts.press === false) return [];
    const alreadyPlaced = [];
    const probe = screen.probe;
    const skipCards = isWorkSurface(probe) ? new Set() : pickerCardLabels(probe);
    const fresh = (probe?.buttons || [])
      .filter((b) => !pressLabels.has(bareLabel(b.text || '').toLowerCase()))
      .filter((b) => !skipCards.has(bareLabel(b.text || '').toLowerCase()))
      .filter((b) => {
        const place = placeOf(b);
        if (!place || !pressedAt.has(place)) return true;
        alreadyPlaced.push(b.text || place);
        return false;
      });
    const { buttons, refused } = pickButtons(fresh, opts.refuse, inertLabels, pressCap(probe), opts.kind);
    for (const label of alreadyPlaced) {
      notes.push(`not pressed again: "${label}" is the same control as one already filmed, `
        + 'in a different state');
    }
    for (const reason of refused) notes.push(`not pressed: ${reason}`);
    const n = 80 + i;
    const arrival = [...made].reverse()
      .find((b) => b.action === 'click' || b.action === 'goto' || b.action === 'tabTo');
    const out = [];
    let k = 0;
    let typedHere = false;
    // Whether a reload of screen.url comes back HERE. Every `-back-` below
    // depends on it; a URL alone is not enough — see reloadReaches.
    const reloadable = reloadReaches(screen, { index: i, arrival, homeUrl: home.url });
    const unreachable = screen.url
      ? 'whose URL reloads somewhere else — it is reached by pressing, not by address'
      : 'which has no URL of its own to come back to';

    const emitType = (submit) => {
      if (typedHere) return;
      const work = isWorkSurface(probe);
      const form = (probe?.buttons || []).some((b) => isFormOpener(b.text || ''));
      if (!work && !form) return;
      if (state.typedOn === true && !work) return;
      const input = pickTypeInput(probe?.inputs, {
        refuse: opts.refuse || [], kind: opts.kind || 'own-app',
      });
      if (!input) return;
      const repair = willRepair(probe?.buttons);
      if (looksLikeCode(input) && !repair) return;
      const typed = anchored(input, {
        id: `${n}-ask`,
        chapter: screen.name,
        caption: work ? 'Give it a prompt.' : 'Type, and it responds.',
        action: 'type',
        text: sampleInput(input, { repair, knowledge: opts.knowledge }),
        submit,
        hold: 3,
        position: 'top',
        weight: 44 - i,
      }, { matchByText: false });
      if (!typed) return;
      // The press before it on this screen, or else the beat that ARRIVES here.
      // Chaining only to a press left a prompt typed on a tab nothing opened:
      // a 1:00 cut of Cofiswarm dropped the 📊 Live Statistics arrival, kept
      // 83-ask, and it waited 30s for a search box on the wrong tab.
      const last = [...out].reverse().find((b) => b.action === 'click') || arrival;
      if (last) typed.needs = last.id;
      out.push(typed);
      typedHere = true;
      state.typedOn = true;
      if (submit) {
        out.push(awaitBeat({
          id: `${n}-asked`,
          chapter: screen.name || 'The result',
          caption: 'And here is the result.',
          weight: 48 - i,
          needs: typed.id,
          timeout: AGENT_RESULT_TIMEOUT,
        }));
      }
    };

    // A press that FOLLOWS A LINK is filmed after every other press on this
    // screen. All of them are anchored to one probe of one page, so the first
    // one that navigates throws that page away and every later selector then
    // aims at a document the browser has left. A tour of Bootstrap pressed
    // "Read the docs" and the two tab beats behind it failed with "nothing
    // matches #home-tab" — a control that exists, on the page just abandoned.
    //
    // Deferred, never dropped: pressing links is half of what a tour is for,
    // and last is the one position where leaving costs nothing already filmed.
    // In-page hrefs (`#results`, `javascript:`) go nowhere, so they keep the
    // order the ranking gave them.
    const leavesPage = (b) => {
      const href = String(b?.href || '').trim();
      return href !== '' && !href.startsWith('#') && !/^javascript:/i.test(href);
    };
    const leaving = [];

    // Both paths below hand out `-back-` ids, so the counter is shared: a
    // screen with a link AND a second button press must not name two returns
    // the same, or `needs` points at whichever one came last.
    let backs = 0;
    // A silent reload of the screen this block belongs to. Returns its id, so
    // the press that follows can say it depends on it.
    const emitReturn = () => {
      backs += 1;
      const id = `${n}-back-${backs}`;
      out.push({
        id,
        chapter: screen.name,
        caption: screen.name,
        action: 'goto',
        url: screen.url,
        hold: 1.6,
        position: 'bottom',
        // Silent. This is plumbing, and it inherits the screen's name as its
        // caption — which the narrator then reads aloud over a 1.6s reload.
        // "Build fast, responsive sites with Bootstrap" ran 0.37s past its
        // window even at 1.35x. The caption stays: it re-announces where the
        // video has landed, and costs no time to read.
        narration: false,
        // Above the press it exists for, so fit never keeps the press and drops
        // the arrival — `needs` carries that too, and both say the same thing.
        weight: 45 - i - k,
      });
      return id;
    };

    // `returnBetween` puts a reload between siblings that are anchored to the
    // SAME probe. The href rule below catches a link; it cannot catch a
    // <button> that navigates by script, because there is no href to read. A
    // tour of Devin planned three on one screen — "Continue with GitHub" left
    // for an OAuth page and the two behind it failed with "nothing matches
    // button.relative", controls that exist, on the page just abandoned.
    //
    // Guessing which buttons navigate is exactly what the href rule refuses to
    // do, and the invariant needs no guess: arrival guarantees the probed
    // screen is up for the FIRST press only.
    //
    // Between, not after. A lone press is the common case on most screens and
    // has never been seen to strand a block, so it does not pay 1.6s for a
    // reload nobody needs. A link keeps its trailing return — that rule is
    // about leaving the block on its own screen, and it is not weakened here.
    const emitClicks = (list, { defer = true, arrivalId = arrival?.id, returnBetween = false } = {}) => {
      if (defer) {
        const stay = [];
        for (const b of list) (leavesPage(b) ? leaving : stay).push(b);
        list = stay;
      }
      let from = arrivalId;
      for (const [index, button] of list.entries()) {
        // Nothing to go back to: a screen reached by pressing through a flow
        // has no URL of its own. Same answer the link path gives — press the
        // first, and name the rest rather than filming beats that can only fail.
        if (returnBetween && index > 0 && !reloadable) {
          notes.push(`not pressed: "${button.text || button.selector}" is anchored to `
            + `${screen.name}, and "${list[0].text || list[0].selector}" may have left it — `
            + unreachable);
          continue;
        }
        // A control inside a menu the explorer left open. The probe saw it; the
        // capture will not, unless something opens the menu first — and a
        // `-back-` reload just before it closes every menu on the page. The
        // lookup reads the RAW probe: an opener pressed on an earlier screen is
        // dropped from `fresh`, and still has to be pressed again here.
        const gate = openerFor(button, probe?.buttons || [], { refuse: opts.refuse, kind: opts.kind });
        if (gate.refused) {
          notes.push(gate.refused);
          continue;
        }
        k += 1;
        if (gate.opener) {
          const open = anchored(gate.opener, {
            id: `${n}-open-${k}`,
            chapter: screen.name || 'Do something',
            caption: gate.opener.text || 'Open the menu.',
            action: 'click',
            // Open, never toggle: if the app restored the menu open, a press
            // would close it on the one control the next beat needs.
            ensureExpanded: true,
            hold: 1,
            position: 'bottom',
            // Plumbing, like a `-back-` reload: the press after it is the shot.
            narration: false,
            // Above the press it exists for; `needs` says the same thing to fit.
            weight: 46 - i - k,
          });
          if (!open) {
            notes.push(`not pressed: "${button.text || button.selector}" is behind a menu `
              + 'whose opener has no selector to aim at');
            continue;
          }
          open.label = gate.opener.text || open.selector;
          if (from) open.needs = from;
          out.push(open);
          from = open.id;
        }
        const click = anchored(button, {
          id: k === 1 ? `${n}-do` : `${n}-do-${k}`,
          chapter: screen.name || 'Do something',
          caption: button.text ? `${button.text}` : 'One click does the work.',
          action: 'click',
          hold: 2.5,
          position: 'bottom',
          weight: 45 - i - k,
        });
        if (!click) continue;
        click.label = button.text || click.selector;
        if (from) click.needs = from;
        pressLabels.add(bareLabel(button.text || '').toLowerCase());
        const place = placeOf(button);
        if (place) pressedAt.add(place);
        pressed += 1;
        out.push(click);
        out.push(awaitBeat({
          id: k === 1 ? `${n}-result` : `${n}-result-${k}`,
          chapter: screen.name || 'The result',
          caption: 'And here is the result.',
          weight: 46 - i - k,
          needs: click.id,
          ...(AGENT_WORK.test(bareLabel(button.text || ''))
            ? { timeout: AGENT_RESULT_TIMEOUT } : {}),
        }));
        if (returnBetween && reloadable && index < list.length - 1) from = emitReturn();
      }
    };

    const allOpeners = buttons.filter((b) => isFormOpener(b.text || ''));
    const edits = allOpeners.filter((b) => /^edit\b/i.test(bareLabel(b.text || '')));
    // One card, then Save or Cancel. Clicking every ✎ Edit on the roster opens
    // a modal the rest of the capture cannot reach through.
    const openers = (edits.length ? edits : allOpeners).slice(0, 1);
    const allStarters = buttons.filter((b) => isStarter(b.text || ''));
    const launches = allStarters.filter((b) => /^launch\b/i.test(bareLabel(b.text || '')));
    const starters = launches.length ? launches : allStarters.slice(0, 1);
    const commits = openers.length
      ? buttons.filter((b) => isCommit(b.text || '') && !isFormOpener(b.text || ''))
      : [];
    const tearing = buttons.filter((b) => isTeardown(b.text || ''));
    const teardowns = i === teardownAt ? tearing : [];
    const used = new Set([...openers, ...allStarters, ...commits, ...tearing]);
    // A form is one arc (open → type → save). A launched work surface is
    // launch → prompt → named places (Live Statistics), not Run + Session + New.
    const rest = openers.length
      ? []
      : (isWorkSurface(probe) && starters.length
        ? buttons.filter((b) => !used.has(b) && isAfterWork(b.text || ''))
        : buttons.filter((b) => !used.has(b)));

    emitClicks(openers);
    if (openers.length) emitType(false);
    emitClicks(commits);
    if (openers.length && commits.length === 0) {
      const leave = pickDialogLeave(fresh);
      if (leave) emitClicks([leave]);
    }
    emitClicks(starters);
    if (isWorkSurface(probe)) emitType(true);
    // The survey comes BEFORE the ordinary presses below: any of them may
    // leave this screen. A 2:00 cut pressed "+ New Prompt" first and the
    // scroll then waited 20s for a panel on a tab that was gone.
    if (isWorkSurface(probe)) {
      const scrollable = (probe?.scrollables || [])[0];
      if (scrollable?.selector) {
        out.push({
          id: `${n}-read`,
          chapter: screen.name,
          caption: 'Everything, end to end.',
          action: 'scroll',
          selector: scrollable.selector,
          scrollSeconds: 3,
          hold: 2,
          position: 'top',
          weight: 40 - i,
          // Same reason as the type beat: 83-read scrolled a region on a tab
          // that fit had stopped opening.
          ...(arrival ? { needs: arrival.id } : {}),
        });
      }
    }
    // The one list of siblings that is state-free: several ordinary buttons on
    // one screen, in ranking order. Openers, commits, starters and teardowns
    // are arcs — open → type → save is three beats that share the state a
    // reload would throw away — so they are emitted without returns.
    emitClicks(rest, { returnBetween: true });
    emitClicks(teardowns);
    // Last, and after the teardown: that one is anchored to this screen too.
    //
    // Deferring them fixes the beats in FRONT of the first link and nothing
    // else. The first one still navigates, so the second link press is aimed at
    // a document the browser has left — Bootstrap's Download page plans four in
    // a row, which is three guaranteed failures.
    //
    // So every link press is FOLLOWED by a goto back to this screen, which is
    // the same rule the tour already follows between screens. The trailing one
    // is not redundant: the invariant that makes screen blocks independent is
    // that a block leaves the browser on its own screen, and the next screen is
    // often reached by pressing something on THIS one. Without it, the route
    // step after Bootstrap's Download page pressed Search on a page that was no
    // longer loaded and took that whole screen out of the tour.
    //
    // It needs no guess about whether a given href navigated, opened a tab or
    // started a download. Guessing that would mean reading `target` and the
    // file extension, and being wrong drops a press that would have worked —
    // a reload the page did not need costs 1.6s and is the first thing fit
    // sheds.
    //
    // The reload does NOT depend on the press before it. If fit drops that
    // press the page never moved, and a goto to the page already on screen is
    // merely redundant — whereas making it a dependant would cascade and drop
    // the whole tail of presses one at a time.
    let returned = null;
    leaving.forEach((button, index) => {
      // Nothing to go back to. A screen reached by pressing through a flow has
      // no URL of its own, and a reload would land somewhere else entirely, so
      // the honest thing is to press the first one and say what that costs.
      if (index > 0 && !reloadable) {
        notes.push(`not pressed: "${button.text || button.selector}" follows a link, and `
          + `"${leaving[0].text || leaving[0].selector}" already leaves ${screen.name} — `
          + unreachable);
        return;
      }
      emitClicks([button], { defer: false, arrivalId: returned || arrival?.id });
      if (!reloadable) return;
      returned = emitReturn();
    });
    return out;
  };

  screens.forEach((screen, i) => {
    const weight = SCREEN_WEIGHT - i * SCREEN_STEP;
    const made = screenBeats(screen, i, weight, state);
    const presses = pressBeatsFor(screen, i, made);
    if (made.length === 0 && presses.length === 0) {
      notes.push(`${screen.name}: nothing worth filming on it — skipped`);
      return;
    }
    beats.push(...made, ...presses);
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
