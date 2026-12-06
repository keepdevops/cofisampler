// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Choose each beat's line by explained scores, instead of the last writer winning.
 *
 * The offline writer let an observed effect always replace the label line, and
 * composeScript let the writer always replace the existing line. Nothing
 * compared them, so a live take burned "Edit Agent, Lower these to reduce
 * projected memory" into the picture when "Edit Agent" was the line.
 *
 * Every number below is a stated opinion — the agent-score.mjs style — tuned
 * on two English, browser-driven apps and expected to move with evidence. A
 * score is always returned with the arithmetic that produced it.
 *
 * Words come from Intl.Segmenter, never a split on spaces, so text without
 * spaces (CJK, Thai) is judged too. `named` and `stock` judge English lines:
 * they target the offline writer's own English templates. See the spec's
 * "Language and scope" for the limits.
 */
import { THIN } from './thin.mjs';
import { CAPTION_SOFT, checkLine } from './apply.mjs';
import { PRESS_LINES, PRESS_CAPTIONS } from './heuristic.mjs';
import { effectWords, EFFECT_KINDS } from '../pipeline/effect.mjs';
import { unfilmedResult, speaksIdentifier, showsResult, tokens, copiesExample } from './claims.mjs';

export const POINTS = {
  grounded: 2, named: 1, fits: 1, over: -2, clipped: -3,
  long: -1, list: -2, glyph: -2, stock: -1,
  // Live gate 2026-10-01: "Edit Agent" (the heading the press opened) tied the
  // button label "✎ Edit" at +2 and ties keep the existing line. A line that
  // states what the press DID now beats one that only names the control.
  effect: 1,
  // Under a pitch only: a line no longer thin (thin.mjs:THIN). Ties keep the
  // existing line, so without this a longer pitched line never displaced the
  // six-word one a previous run left behind.
  room: 1,
};

// 'en', not the host locale: Turkish lowercases I to ı, so ranking would differ by machine.
const SEGMENTER = new Intl.Segmenter('en', { granularity: 'word' });
/** Scripts written without spaces: a 2-character word there carries meaning. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;
const LIST_SEPARATORS = /, |、|，|; /;
/** Selector syntax and the probe's positional node names: identities, not words. */
const SELECTORISH = /node@-?\d+,-?\d+|:nth-(?:child|of-type)\(|\[(?:data|aria)-[\w-]+|#[A-Za-z][\w-]*\.[A-Za-z]|\b[a-z]+\.[a-z][\w-]*__[\w-]+/;
const ENGLISH = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\p{M}\p{Cf}\s]+$/u;
const SUBJECTLESS = /^(it|this|that)\b/i;

/** @param {string} text */
export function words(text) {
  return [...SEGMENTER.segment(String(text ?? ''))].filter((s) => s.isWordLike).map((s) => s.segment);
}

/** @param {string} w */
export function significant(w) {
  const s = String(w);
  return s.length >= 4 || (s.length >= 2 && UNSPACED.test(s));
}

/** Every string in a digest, however it is nested. @param {unknown} v @param {string[]} out */
function strings(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, out);
  return out;
}

/** @param {{ digest?: object, effect?: object|null, label?: string }} o */
export function evidenceWords({ digest, effect, label } = {}) {
  const text = [...strings(digest), effect ? effectWords(effect) : '', label || ''].join(' ');
  return new Set(words(text).filter(significant).map((w) => w.toLocaleLowerCase('en')));
}

/** The template a function renders, as an anchored pattern. @param {(w: string) => string} fn */
function templatePattern(fn) {
  const MARK = '\u0000';
  const body = fn(MARK).replace(/[.!?…]+$/, '')
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(MARK, '.+');
  return new RegExp(`^${body}[.!?…]*$`, 'i');
}
const STOCK = [...PRESS_LINES, ...PRESS_CAPTIONS].map(templatePattern);

/** Lowercased word-like segments of a text. @param {string} text */
const wordSeq = (text) => words(text).map((w) => w.toLocaleLowerCase('en'));

/**
 * Whether `needle` words appear contiguously in `hay` words. Whole words, not
 * substrings: a button "Run" is not in "running", "On" is not in "continue".
 * @param {string[]} hay @param {string[]} needle
 */
function containsSeq(hay, needle) {
  if (!needle.length) return false;
  for (let i = 0; i + needle.length <= hay.length; i++) {
    if (needle.every((w, j) => hay[i + j] === w)) return true;
  }
  return false;
}

/** The appeared items of an effect present in text — matched by their first three words. */
function presentItems(text, effect) {
  const items = EFFECT_KINDS.flatMap((k) => effect?.appeared?.[k] || []);
  const hay = wordSeq(text);
  return [...new Set(items)].filter((item) => containsSeq(hay, wordSeq(item).slice(0, 3)));
}

/** Whether text names a state or count the press changed (case-insensitive label). */
function statesPresent(text, effect) {
  const hay = wordSeq(text);
  return [...Object.keys(effect?.states || {}), ...Object.keys(effect?.counts || {})]
    .some((label) => label && containsSeq(hay, wordSeq(label)));
}

/**
 * @param {'caption'|'narration'} field
 * @param {string|false} text
 * @param {{ words?: number, effect?: object|null, filmed?: Set<string>|null, result?: { shown: Set<string>, press: Set<string> }|null, example?: string|null, pitch?: boolean, evidence: Set<string>, stockBan?: string[] }} ctx
 */
export function scoreLine(field, text, ctx) {
  if (text === false) return { score: 0, refused: false, breakdown: [] };
  const t = String(text ?? '').trim();
  /** @type {{ check: string, points: number }[]} */
  const breakdown = [];
  const add = (/** @type {keyof typeof POINTS} */ check) => breakdown.push({ check, points: POINTS[check] });
  // A selector anywhere; an outcome on a beat that filmed none; an identifier
  // spoken aloud. See claims.mjs for the last two.
  const refused = SELECTORISH.test(t)
    || unfilmedResult(t, ctx.filmed ?? null) !== null
    || (field === 'narration' && !showsResult(t, ctx.result ?? null))
    || copiesExample(t, ctx.example)
    || (field === 'narration' && speaksIdentifier(t));
  const english = ENGLISH.test(t);

  if (words(t).some((w) => significant(w) && ctx.evidence?.has(w.toLocaleLowerCase('en')))) add('grounded');
  if (field === 'narration') {
    const n = t.split(/\s+/).filter(Boolean).length;
    const budget = Number(ctx.words);
    if (english && !SUBJECTLESS.test(t)) add('named');
    if (Number.isFinite(budget) && budget > 0) {
      if (n > budget) add('over');
      else if (!/(…|\.\.\.)$/.test(t)) add('fits');
      // The same line thin.mjs draws: no longer thin is using its room.
      if (ctx.pitch && n <= budget && n >= budget * THIN) add('room');
    }
  }
  if (/(…|\.\.\.)$/.test(t)) add('clipped');
  if (field === 'caption' && t.length > CAPTION_SOFT) add('long');
  const present = presentItems(t, ctx.effect);
  if (present.length || statesPresent(t, ctx.effect)) add('effect');
  if (present.length >= 2 || (field === 'caption' && t.split(LIST_SEPARATORS).length >= 3)) add('list');
  if (t.split(/\s+/).slice(1).some((tok) => tok && !/[\p{L}\p{N}]/u.test(tok) && /\p{So}/u.test(tok))) add('glyph');
  const stem = (ctx.stockBan || []).some((s) => s && t.toLocaleLowerCase('en').includes(String(s).toLocaleLowerCase('en')));
  if (english && (STOCK.some((re) => re.test(t)) || stem)) add('stock');

  return { score: breakdown.reduce((a, b) => a + b.points, 0), refused, breakdown };
}

const signed = (n) => (n > 0 ? `+${n}` : (n < 0 ? `−${-n}` : '0'));

/** @param {{ score: number, breakdown: { check: string, points: number }[] }} r */
export function explain(r) {
  const parts = r.breakdown.map((b) => `${b.check} ${signed(b.points)}`).join(', ');
  return parts ? `${signed(r.score)}: ${parts}` : signed(r.score);
}

/**
 * @param {'caption'|'narration'} field
 * @param {{ source: string, value: string|false|undefined }[]} candidates — in tie-break order
 */
export function rankField(field, candidates, ctx) {
  const live = candidates.filter((c) => c.value === false || (typeof c.value === 'string' && c.value.trim()));
  const scored = live.map((candidate) => ({ candidate, result: scoreLine(field, candidate.value, ctx) }));
  const allowed = scored.some((s) => !s.result.refused) ? scored.filter((s) => !s.result.refused) : scored;
  let best = null;
  // Strictly greater: the earliest candidate keeps a tie, so the order given
  // (existing, primary, alternatives) is the tie-break and re-runs are stable.
  for (const s of allowed) if (!best || s.result.score > best.result.score) best = s;
  return { winner: best ? best.candidate : null, scored };
}

const quote = (v) => (v === false ? '(silent)' : `"${v}"`);

/**
 * @param {any[]} before the beats as they were
 * @param {any[]} after  the writer's applied lines (the primaries)
 * @param {Map<string, { caption?: string|false, narration?: string|false }[]>} alternatives
 * @param {(beat: any) => any} ctxFor
 */
export function rankBeats(before, after, alternatives, ctxFor) {
  const was = new Map(before.map((b) => [b.id, b]));
  /** @type {string[]} */
  const notes = [];
  const beats = after.map((b) => {
    const ctx = ctxFor(b);
    const next = { ...b };
    for (const field of /** @type {const} */ (['caption', 'narration'])) {
      const candidates = [
        { source: 'existing', value: was.get(b.id)?.[field] },
        { source: 'primary', value: b[field] },
        ...(alternatives.get(b.id) || []).map((a) => ({ source: 'alternative', value: a[field] })),
      ];
      const { winner, scored } = rankField(field, candidates, ctx);
      if (!winner) continue;
      // Every narration on offer refused: speak the caption rather than keep a
      // refused line, which is what rankField does when nothing else exists.
      // Captions have no such fallback and keep that behaviour.
      if (field === 'narration' && scored.every((s) => s.result.refused)) {
        // A result beat whose take showed nothing stays SILENT: its caption,
        // "And here is the result.", would claim one too.
        const nothing = ctx.result && ctx.result.shown.size === 0;
        if (nothing) next.narration = false;
        else delete next.narration;
        notes.push(`${b.id} narration: every line on offer was refused `
          + `(${scored.map((s) => quote(s.candidate.value)).join(', ')}) — `
          + (nothing ? 'the take showed no result, so the beat is silent' : 'the caption is spoken instead'));
        continue;
      }
      next[field] = winner.value;
      if (winner.source === 'primary') continue;
      // Live gate 2026-10-01: ~40 notes read `kept "X" over "X" — tie`. Same text
      // as the primary means the choice did not matter, so say nothing.
      if (winner.value === b[field]) continue;
      const won = scored.find((s) => s.candidate === winner);
      const primary = scored.find((s) => s.candidate.source === 'primary');

      if (!won) continue;

      // Primary absent AND winner is existing → no note (nothing changed).
      if (!primary && winner.source === 'existing') {
        continue;
      }

      // Primary absent AND winner is alternative → note "writer offered no primary".
      if (!primary && winner.source === 'alternative') {
        notes.push(`${b.id} ${field}: ${quote(winner.value)} (${explain(won.result)}) — the writer offered no primary`);
        continue;
      }

      // If we reach here, primary must exist.
      if (!primary) continue;

      // Primary present but refused, and another candidate won → note ends with "— primary refused".
      if (primary.result.refused) {
        if (winner.source === 'existing') {
          notes.push(`${b.id} ${field}: kept ${quote(winner.value)} (${explain(won.result)}) over ${quote(primary.candidate.value)} (${explain(primary.result)}) — primary refused`);
        } else {
          notes.push(`${b.id} ${field}: ${quote(winner.value)} (${explain(won.result)}) over ${quote(primary.candidate.value)} (${explain(primary.result)}) — primary refused`);
        }
      } else {
        // Normal case: primary exists and is not refused. Check for tie.
        const tie = won.result.score === primary.result.score;
        if (winner.source === 'existing') {
          notes.push(`${b.id} ${field}: kept ${quote(winner.value)} (${explain(won.result)}) over ${quote(primary.candidate.value)} (${explain(primary.result)})${tie ? ' — tie, existing wins' : ''}`);
        } else {
          notes.push(`${b.id} ${field}: ${quote(winner.value)} (${explain(won.result)}) over ${quote(primary.candidate.value)} (${explain(primary.result)})`);
        }
      }
    }
    return next;
  });
  return { beats, notes };
}

/**
 * Take `alternatives` off each line before applyScript sees it — applyScript is
 * a whitelist and would report the key as ignored — and hold every candidate to
 * the same per-field rules as a primary, so none can bypass the whitelist.
 */
export function splitAlternatives(script, beats, applyOptions = {}) {
  const byId = new Map(beats.map((b) => [b.id, b]));
  /** @type {Map<string, any[]>} */
  const alternatives = new Map();
  /** @type {string[]} */
  const notes = [];
  const lines = (script?.lines || []).map((line) => {
    if (!line || typeof line !== 'object' || !('alternatives' in line)) return line;
    const { alternatives: alts, ...rest } = line;
    const beat = byId.get(line.id);
    if (!Array.isArray(alts) || !beat) {
      if (beat) notes.push(`${line.id}: alternatives ignored — not a list (a writer bug; the primary line stands)`);
      return rest;
    }
    const ok = [];
    for (const a of alts) {
      if (!a || typeof a !== 'object') continue;
      const { patch, notes: n } = checkLine({ id: line.id, caption: a.caption, narration: a.narration }, beat, applyOptions);
      notes.push(...n);
      const kept = {};
      if ('caption' in patch) kept.caption = patch.caption;
      if ('narration' in patch) kept.narration = patch.narration;
      if (Object.keys(kept).length) ok.push(kept);
    }
    if (ok.length) alternatives.set(line.id, ok);
    return rest;
  });
  return { script: { ...script, lines }, alternatives, notes };
}

/**
 * What the take filmed for this beat, as words — null when there is no take.
 *
 * planEffects writes null for a filmed beat that changed nothing and leaves
 * out a beat it has no evidence for, so absent and empty stay different. An
 * awaitResult presses nothing; its result is filmed on the press it waits for
 * (take.mjs:inertPresses), so that press's words count too.
 *
 * @param {any} effects @param {any} beat
 * @returns {Set<string>|null}
 */
function filmedWords(effects, beat) {
  if (!effects || !Object.hasOwn(effects, beat.id)) return null;
  const ids = [beat.id];
  if (beat.action === 'awaitResult' && beat.needs && Object.hasOwn(effects, beat.needs)) ids.push(beat.needs);
  const filmed = ids.map((id) => effects[id]).filter(Boolean);
  return filmed.length
    ? new Set(words(filmed.map(effectWords).join(' ')).map((w) => w.toLocaleLowerCase('en')))
    : new Set();
}

/**
 * For a beat that waits for a result: what its OWN effect showed, and the
 * words of the press it waits on. Null for any other beat, or with no take.
 *
 * Its own effect, not the press's — unless the wait changed nothing, when a
 * fast result landed on the press. 82-asked's press filmed the prompt failing
 * ("Coordinator offline"), and the result beat filmed only that banner going
 * away — a "detailed system design" was in neither. Only what appeared or
 * changed counts; a disappearance is not something to describe as a result.
 * A state contributes its label and the state it became, not the one it left.
 *
 * @param {any} effects @param {any} beat @param {any[]} [plan]
 * @returns {{ shown: Set<string>, press: Set<string> }|null}
 */
export function resultShown(effects, beat, plan) {
  if (beat.action !== 'awaitResult' || !effects || !Object.hasOwn(effects, beat.id)) return null;
  // A wait that changed nothing: a fast result landed on the press itself
  // (take.mjs:inertPresses), so that is the result to hold the line to.
  const e = effects[beat.id] ?? (beat.needs ? effects[beat.needs] : null) ?? {};
  const parts = [
    ...Object.values(e.appeared || {}).flat(),
    ...(e.text || []),
    ...Object.entries(e.states || {}).flatMap(([label, move]) => [label, String(move).split('→').pop()]),
    ...Object.keys(e.counts || {}),
    e.url?.to || '',
  ];
  const target = (plan || []).find((p) => p.id === beat.needs)?.target || '';
  return { shown: new Set(tokens(parts.join(' '))), press: new Set(tokens(target)) };
}

/** What a beat's lines are judged against. */
/** @param {any} beat @param {any} [src] */
export function rankContext(beat, src = {}) {
  const { words, effects, digests, digest, plan, stockBan, example, pitch } = src;
  const effect = effects?.[beat.id] ?? null;
  const label = (plan || []).find((p) => p.id === beat.id)?.target;
  return {
    words: words?.[beat.id],
    effect,
    filmed: filmedWords(effects, beat),
    result: resultShown(effects, beat, plan),
    example: example || null,
    pitch: !!pitch,
    evidence: evidenceWords({ digest: digests?.[beat.chapter] || digest, effect, label }),
    stockBan: stockBan || [],
  };
}
