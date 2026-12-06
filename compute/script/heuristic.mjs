// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The offline writer: dialogue from the page's own words, no API key.
 *
 * This is not a language model and does not pretend to be one. What it does is
 * the thing the old hardcoded captions never did — quote the application.
 * "This is the part that matters." becomes "Everything lives under Projects."
 * because the probe saw a nav item called Projects.
 *
 * It is the default for a reason: it is free, offline, deterministic, and its
 * output is checkable by eye against the evidence it was given. The cloud
 * writer produces better prose; this one produces prose you can trust without
 * reading the app yourself.
 *
 * Every line falls back to the beat's existing caption when the evidence has
 * nothing to say, so a page that reveals little is left alone rather than
 * given confident sentences about nothing.
 */

import { clip, sentence } from './prose.mjs';
import { effectLine, effectCandidates } from './effect-line.mjs';
import { EFFECT_KINDS } from '../pipeline/effect.mjs';
import {
  createWorkingSet, noteLine, echoes, phraseKey,
} from '../writing/dialogue-memory.mjs';

export const name = 'heuristic';

export function available() {
  return true;    // nothing to configure and nothing to fail
}

export function unavailableReason() {
  return 'always available';
}

/** The first of several candidates that actually has content. */
const first = (...xs) => xs.find((x) => typeof x === 'string' && x.trim().length > 0) || null;

/**
 * What to call this application in prose. Prefers the brand over the document
 * title, because a title is regularly "Dashboard · Acme" and no one says that.
 */
function productName(d, fallback) {
  if (d.brand) return clip(d.brand, 32);

  // Titles are commonly "Page — Product" or "Product | Page". Neither half is
  // reliably the product, but the shortest one almost never is the page — and
  // a compound title beats the h1, which inside an application names the SCREEN
  // ("Projects") far more often than the product.
  const parts = String(d.title || '').split(/\s+[|·—––-]\s+/)
    .map((s) => s.trim()).filter(Boolean);
  if (parts.length >= 2) {
    // Shortest wins, and on a tie the LAST one does: "Page · Product" is the
    // overwhelmingly common ordering, so when the halves are the same length
    // the trailing half is the better bet.
    const best = parts
      .map((text, i) => ({ text, i }))
      .sort((a, b) => (a.text.length - b.text.length) || (b.i - a.i))[0];
    return clip(best.text, 32);
  }

  // logoAlt before h1: inside an application the h1 names the SCREEN
  // ("Choose Coordinator") far more often than the product.
  const raw = first(d.logoAlt, d.h1?.[0], d.headings?.[0], d.title, fallback);
  return raw ? clip(raw, 32) : null;
}

/**
 * The most descriptive thing the app says about one of its own controls.
 *
 * Used as a pitch of last resort before the empty state, because a tooltip is a
 * sentence a human wrote about this application and an empty state is usually
 * furniture: a diagram tool with no description or lede opened on "Preview
 * appears here." while its buttons carried "Generate a diagram from a
 * description". Only the second one tells a viewer what they are watching.
 *
 * DOM order decides, not length — the app's own ordering puts the primary
 * action near the top, and picking the longest string is a coin toss dressed up
 * as a heuristic. Four words is the floor: "Copy to clipboard" on a Copy button
 * describes a control, not a product, and a pitch that says nothing is worse
 * than the placeholder it displaced because it sounds deliberate.
 */
function controlPitch(d) {
  const hit = (d.help || []).find((h) => String(h.text || '').trim().split(/\s+/).length >= 4);
  return hit?.text || null;
}

/**
 * The one sentence that best says what this app is for.
 *
 * `appHelp` is last: it comes from a Help or Docs page the video never shows, so
 * it is the right thing to fall back to and the wrong thing to prefer. A line
 * quoting a page on screen is checkable by a viewer; this one is not — which is
 * also why a tooltip on this screen sits above it.
 */
function pitch(d, appHelp) {
  return first(d.description, d.lede, controlPitch(d), d.emptyState, appHelp);
}

/**
 * What the app itself says this control does.
 *
 * Matched on the bare WORDS, not the exact string and not by containment. A
 * beat's target is the label as the planner recorded it while the help was keyed
 * on the label as the DOM read it, so "Deploy →", "🚀 Deploy" and "Deploy" have
 * to resolve to one control — an equality check on the raw text finds none of
 * them.
 *
 * Containment is what the first version used and it is wrong in the way that
 * matters: "Deploy again" contains "Deploy", so a page with both buttons
 * narrated Deploy's tooltip over a press of Deploy again. A confident, fluent
 * sentence about a different control is worse than no sentence, because nothing
 * downstream can tell that it is wrong.
 */
function helpFor(d, label) {
  if (!label) return null;
  const words = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/).filter(Boolean);
  const want = words(label);
  if (want.length === 0) return null;
  const key = want.join(' ');
  const hit = (d.help || []).find((h) => words(h.label).join(' ') === key);
  return hit?.text || null;
}

/** What the app says a section is for, matched on its heading. */
function sectionFor(d, heading) {
  if (!heading) return null;
  const want = String(heading).toLowerCase().trim();
  const hit = (d.sections || []).find((s) => String(s.heading).toLowerCase().trim() === want);
  return hit?.text || null;
}

/**
 * Phrasings for a beat the evidence had nothing to say about.
 *
 * Several, chosen by the beat's position, for one reason: a tour presses five
 * controls and one template narrates "one click, and it is done" five times,
 * which is the single thing that makes a generated script sound generated.
 *
 * Chosen by INDEX and not at random. This writer's whole value is that its
 * output is reproducible and checkable by eye against the evidence it was given,
 * and a line that changes between two runs of the same tour is neither.
 */
export const PRESS_LINES = [
  (what) => `${what} — and that is the whole step`,
  (what) => `One press of ${what}, and the work starts`,
  (what) => `That is ${what} doing its job`,
  (what) => `${what}, and the app takes it from there`,
];

export const PRESS_CAPTIONS = [
  (what) => `One click: ${what}.`,
  (what) => `${what} — done.`,
  (what) => `Now: ${what}.`,
  (what) => `${what}, pressed.`,
];

/** The nth of a list, wrapping — so a long tour keeps varying. */
const nth = (list, i) => list[((i % list.length) + list.length) % list.length];

/**
 * Write one beat.
 *
 * @returns { caption?, narration?, typeText? } — only the fields evidence
 *          supports. An empty object means "leave this beat alone", which
 *          applyScript reports rather than silently skipping.
 */
function writeBeat(beat, d, ctx) {
  const {
    product, headings, isFirst, isLast, i, appHelp,
  } = ctx;

  if (beat.action === 'hold' && (isFirst || isLast)) {
    const what = pitch(d, appHelp);
    // The caption is left alone when the beat already has one: on a title plate
    // the headline is the chapter and the caption is the tagline beneath it, and
    // replacing that with the product name prints the same word twice.
    const caption = beat.currentCaption ? null : product;
    return {
      ...(caption ? { caption: clip(caption, 52) } : {}),
      // The opening card carries the pitch; the closing one stays silent, so
      // the video ends on the picture instead of trailing off mid-sentence.
      narration: isLast ? false : (what && product
        ? sentence(`${product}. ${clip(what, 180)}`)
        : (what ? sentence(clip(what, 200)) : false)),
    };
  }

  if (beat.action === 'hover') {
    const topic = first(headings[0], d.nav?.[0]);
    if (!topic) return {};
    // This screen's OWN sentence, when it has one. Across a multi-screen tour
    // the positional fallback repeats — "the heart of X" on every screen reads
    // as a template, which is exactly what this writer exists to stop being.
    // The section blurb comes first because it is about THIS heading, where the
    // page's pitch is about the whole screen.
    const what = first(sectionFor(d, topic), pitch(d, appHelp));
    return {
      caption: clip(topic, 52),
      narration: what
        ? sentence(clip(what, 180))
        : sentence(`This is ${clip(topic, 60)}${product ? `, inside ${product}` : ''}`),
    };
  }

  if (beat.action === 'click') {
    const what = beat.target || d.buttons?.[0];
    if (!what) return {};
    // The app's own words about this control, when it has any. This is the line
    // the whole help harvest exists for: "Deploy pushes this workspace live"
    // instead of "Deploy — one click, and it is done", which said nothing about
    // Deploy and was narrated identically on every press in the video.
    const says = helpFor(d, what);
    return {
      caption: clip(nth(PRESS_CAPTIONS, i)(what), 52),
      narration: says
        ? sentence(clip(says, 180))
        : sentence(nth(PRESS_LINES, i)(clip(what, 40))),
    };
  }

  if (beat.action === 'tabTo') {
    const where = beat.target || d.tabs?.[0];
    if (!where) return {};
    const says = first(sectionFor(d, where), helpFor(d, where));
    return {
      caption: clip(says ? String(where) : `And under ${where}?`, 52),
      narration: says
        ? sentence(clip(says, 180))
        : sentence(`There is more under ${clip(where, 40)}`),
    };
  }

  if (beat.action === 'type') {
    const prompt = d.placeholders?.[0];
    if (!prompt) return {};
    // A field's own hint says what the box is FOR, which the placeholder only
    // implies: "Search invoices…" plus "Searches every invoice you have issued,
    // paid or not" is the pair a person would explain it with.
    const says = helpFor(d, prompt);
    // The app's own placeholder is a better demo query than a greeting: it is
    // literally the input its authors expect it to handle. The verb and the
    // trailing ellipsis belong to the placeholder, though, not to the query —
    // "Search invoices…" is an instruction; "invoices" is what a person types.
    // "Search invoices by client" → "invoices by client" reads as a query.
    // "Ask the team anything" → "the team anything"
    // does not: a determiner after the verb means the rest is a sentence
    // fragment, not something a person would type into a box.
    const stripped = prompt.replace(/^(search|type|ask|enter|find)\b[\s.…:]*/i, '').trim();
    const query = /^(the|a|an|your|our|it|me|us)\b/i.test(stripped)
      ? prompt.replace(/[\s.…]+$/, '').trim()
      : stripped.replace(/[\s.…]+$/, '').trim();
    return {
      typeText: clip(query || prompt, 60),
      caption: clip(prompt, 52),
      narration: says
        ? sentence(clip(says, 180))
        : sentence(`Ask it directly — ${clip(prompt, 80)}`),
    };
  }

  if (beat.action === 'connect') {
    const from = beat.from;
    const to = beat.to;
    if (!from || !to) return {};
    return {
      caption: clip(`${from} → ${to}`, 52),
      narration: sentence(`${from} hands work to ${to}`),
    };
  }

  if (beat.action === 'selectOption' || beat.action === 'choose') {
    const field = beat.target;
    const value = beat.option;
    if (!value) return {};
    const who = field ? `${field}: ${value}` : String(value);
    return {
      caption: clip(who, 52),
      narration: field
        ? sentence(`${field} is ${value}`)
        : sentence(`Choose ${value}`),
    };
  }

  if (beat.action === 'scroll') {
    const topic = first(headings[1], headings[0]);
    const says = sectionFor(d, topic);
    return {
      caption: topic ? clip(topic, 52) : 'The whole picture.',
      narration: says ? sentence(clip(says, 180)) : sentence(topic
        ? `${clip(topic, 60)}, end to end`
        : `Everything ${product || 'it'} does, end to end`),
    };
  }

  return {};
}

/**
 * Fit a spoken line into a word budget.
 *
 * Drops whole sentences from the end first: "Ledgerly. Close your books without
 * a spreadsheet." losing its second sentence is still a sentence, whereas the
 * same line cut at the eighth word is a fragment. Only when even the first
 * sentence overruns does it clip, because at that point there is no version
 * that both fits and reads.
 *
 * @returns the fitted line, or '' when the budget cannot hold anything
 */
export function toBudget(text, words) {
  const count = (s) => s.split(/\s+/).filter(Boolean).length;
  if (!Number.isFinite(words) || words <= 0) return '';
  if (count(text) <= words) return text;

  const sentences = String(text).match(/[^.!?…]+[.!?…]*\s*/g) || [text];
  let kept = '';
  for (const s of sentences) {
    if (count(kept + s) > words) break;
    kept += s;
  }
  kept = kept.trim();
  if (kept) return kept;

  // Even one sentence is too long — clip on a word, and mark it as clipped so
  // it does not read as a sentence that simply stopped.
  const clipped = text.split(/\s+/).slice(0, Math.max(1, words)).join(' ')
    .replace(/[,;:.\s]+$/, '');
  return `${clipped}…`;
}

/**
 * An alternative gets what the primary gets: the beat's word budget and the
 * in-pass echo check. A candidate must not win by being the one line that
 * skipped the budget. Not noted in `ws` — it has not been said yet.
 */
function budgeted(a, words, ws) {
  const out = {};
  if (typeof a.caption === 'string' && a.caption.trim()) out.caption = a.caption;
  if (typeof a.narration === 'string' && a.narration.trim() && !echoes(ws, a.narration)) {
    const n = Number.isFinite(Number(words)) ? toBudget(a.narration, Number(words)) : a.narration;
    if (n) out.narration = n;
  }
  return out;
}

/**
 * Write a script.
 *
 * @param opts { digest, plan, name, digests, appHelp } — a plan entry may carry
 *        `words`, the budget for that beat's spoken line. `appHelp` is prose from
 *        the app's own Help page, when --read-help went and read one.
 * @returns { lines } in the shape applyScript expects
 */
export async function write(opts = {}) {
  const d = opts.digest || {};
  const plan = opts.plan || [];
  const log = opts.log || (() => {});
  const headings = (d.headings || []).filter((h) => h && h.length >= 3);
  const product = productName(d, opts.name);

  // Per-screen evidence when a tour supplied it, the whole-app digest otherwise.
  // The PRODUCT name stays global — it is the same product on every screen —
  // but the headings a beat talks about must come from the screen it is on.
  const perScreen = opts.digests || {};
  const lines = [];
  // Short-term memory for this write. Mid-term avoid/stockBan from dialogue
  // memory are seeded so a re-script does not reopen with the same lines.
  const ws = createWorkingSet();
  for (const prior of [...(opts.avoid || []), ...(opts.stockBan || [])]) {
    if (prior) noteLine(ws, { text: String(prior), kind: 'narration' });
  }

  plan.forEach((beat, i) => {
    const local = perScreen[beat.chapter] || d;
    const localHeadings = local === d
      ? headings
      : (local.headings || []).filter((h) => h && h.length >= 3);

    // An observed effect beats anything inferred from the page's labels: it is
    // what pressing the control was filmed doing.
    const labelPatch = writeBeat(beat, local, {
      product,
      headings: localHeadings,
      isFirst: i === 0,
      isLast: i === plan.length - 1,
      // The beat's position, which chooses among the fallback phrasings so a
      // tour that presses four things does not narrate one sentence four times.
      i,
      appHelp: opts.appHelp || null,
    });
    const effectPatch = effectLine(beat);
    const patch = { ...labelPatch, ...effectPatch };
    // When an effect replaced the label line, both stay in the running: the
    // effect is evidence, not automatically the better sentence. Ranking
    // (compute/script/rank.mjs) decides; the primary is unchanged when it does not run.
    const alternatives = Object.keys(effectPatch).length
      ? [...effectCandidates(beat), { caption: labelPatch.caption, narration: labelPatch.narration }]
        .map((a) => budgeted(a, beat.words, ws))
        .filter((a) => typeof a.caption === 'string' || typeof a.narration === 'string')
      : [];

    // Live gate 2026-10-01: short beats clip every cause→effect sentence to "…",
    // so every candidate scored clipped −3 and a clipped line won. When the
    // primary ends up clipped, one short whole line competes with it. Built
    // BEFORE the primary is noted in `ws`, or the echo check would reject it
    // for repeating the primary it is meant to replace.
    const first = EFFECT_KINDS.flatMap((k) => beat.effect?.appeared?.[k] || [])[0];
    const shortText = beat.effect ? (first && sentence(first)) : (beat.target && sentence(beat.target));
    const shortBudgeted = shortText ? budgeted({ narration: shortText }, beat.words, ws) : {};
    const shortAlt = typeof shortBudgeted.narration === 'string' ? shortBudgeted : null;

    if (typeof patch.narration === 'string') {
      // Containment / trigram via dialogue-memory.echoes — same spirit as the
      // old said Set. Dropping beats caption (subtitles.mjs spokenText).
      if (echoes(ws, patch.narration)) {
        // Said, not silent: a dropped line falls back to the caption, and a
        // silent drop is how a re-run once lost every line it had written.
        log(`  · ${beat.id}: narration repeats a line already used — dropped (caption remains)`);
        delete patch.narration;
      }
      else noteLine(ws, { text: patch.narration, kind: 'narration', beatId: beat.id });
    }
    // A beat's window sets how much can be said in it. Trimming to whole
    // sentences first keeps the line a line; only a budget too small for even
    // one sentence falls back to clipping mid-thought.
    if (typeof patch.narration === 'string' && Number.isFinite(Number(beat.words))) {
      patch.narration = toBudget(patch.narration, Number(beat.words));
      if (!patch.narration) delete patch.narration;
    }
    if (typeof patch.narration === 'string' && patch.narration.endsWith('…') && shortAlt) alternatives.push(shortAlt);
    if (typeof patch.caption === 'string' && phraseKey(patch.caption)) {
      noteLine(ws, { text: patch.caption, kind: 'caption', beatId: beat.id });
    }
    if (Object.keys(patch).length > 0 || alternatives.length) {
      lines.push({ id: beat.id, ...patch, ...(alternatives.length ? { alternatives } : {}) });
    }
  });
  return { lines };
}
