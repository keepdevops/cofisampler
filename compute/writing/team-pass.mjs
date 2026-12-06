// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * One dialogue pass for one film: every writer writes the whole script, the
 * editor edits EVERY script, the edited lines are ranked per beat, and the
 * checker — code always, a model when the team has one — strikes what no
 * screen supports. The model only flags; code decides.
 */

import { composeScript } from '../../ui/cli/script-command.mjs';
import { rankBeats, rankContext, scoreLine } from '../script/rank.mjs';
import { beatPlan } from '../script/apply.mjs';
import { resolveLLM } from '../llm/index.mjs';
import { labelOf, memberLlm, assignWrites } from './writing-team.mjs';

const FIELDS = /** @type {const} */ (['caption', 'narration']);

const CHECK_SYSTEM = 'You check a video script against what an application\'s screens show. '
  + 'List the ids of lines that claim something the evidence does not show (numbers, '
  + 'outcomes, features). Return JSON {"unsupported":[ids]} and nothing else.';
const CHECK_SCHEMA = {
  type: 'object',
  properties: { unsupported: { type: 'array', items: { type: 'string' } } },
  required: ['unsupported'],
};

/**
 * Ask a checker model which lines claim what the screens do not show.
 * @param {any} member @param {{ id: string, text: string }[]} lines @param {any} digest @param {any} [llm]
 * @returns {Promise<string[]>} beat ids
 */
export async function modelCheck(member, lines, digest, llm = {}) {
  const config = memberLlm(llm, member);
  const engine = resolveLLM(member.engine, config);
  const prompt = [
    `Evidence: ${JSON.stringify(digest)}`,
    'Lines:',
    ...lines.map((l) => `${l.id}: ${l.text}`),
  ].join('\n');
  const raw = await engine.complete({ system: CHECK_SYSTEM, prompt, schema: CHECK_SCHEMA, maxTokens: 1000, config });
  return Array.isArray(raw?.unsupported) ? raw.unsupported.map(String) : [];
}

/** @param {'caption'|'narration'} field @param {string} text @param {any} ctx */
// Grounded AND acceptable: a line the ranker refuses (selector-shaped, a result
// nothing filmed) is never a fallback, however many on-screen words it names.
const grounded = (field, text, ctx) => {
  const r = scoreLine(field, text, ctx);
  return !r.refused && r.breakdown.some((b) => b.check === 'grounded');
};

/** @param {any} o */
export async function writePass(o) {
  const log = o.log || (() => {});
  const compose = o.compose || composeScript;
  const check = o.check || modelCheck;
  const { beats, team, variants, cap, base } = o;
  /** @type {string[]} */
  const notes = [];
  /** @type {{ writer: string, draft: any[], edited: any[] }[]} */
  const scripts = [];
  let calls = 0;
  let frozen = false;
  const capped = () => {
    if (frozen) return;
    frozen = true;
    notes.push(`narration cap reached (${cap.used}/${cap.limit}) — dialogue frozen`);
  };

  for (const m of assignWrites(team, variants, o.credit || {})) {
    // The heuristic writer calls no model, so it costs nothing from the cap.
    const free = m.writer === 'heuristic';
    if (!free && !cap.take()) { capped(); break; }
    if (!free) calls += 1;
    let draft;
    try {
      draft = (await compose({ ...base, beats, writer: m.writer, engine: m.engine, llm: memberLlm(base.llm, m), log })).beats;
    } catch (err) {
      const msg = `${labelOf(m)}: ${String(/** @type {Error} */ (err).message).split('\n')[0]}`;
      notes.push(msg);
      log(`  ⚠ writer ${msg} — sitting out this pass`);
      continue;
    }
    let edited = draft;
    if (team.editor) {
      if (!cap.take()) capped();
      else {
        calls += 1;
        try {
          edited = (await compose({
            ...base, beats: draft, writer: team.editor.writer, engine: team.editor.engine,
            llm: memberLlm(base.llm, team.editor), editOnly: true, log,
          })).beats;
        } catch (err) {
          const msg = `editor ${labelOf(team.editor)} on ${labelOf(m)}'s script: ${/** @type {Error} */ (err).message}`;
          notes.push(msg);
          log(`  ⚠ ${msg} — kept the unedited script`);
        }
      }
    }
    scripts.push({ writer: labelOf(m), draft, edited });
  }

  // No script — every writer failed, or the cap was spent first: the film still
  // gets the heuristic writer's lines (free), never no dialogue at all.
  if (scripts.length === 0) {
    const why = frozen ? 'cap reached' : 'every writer failed';
    notes.push(`${why} — heuristic fallback for this pass`);
    log(`  ⚠ ${why} — heuristic fallback for this pass`);
    try {
      const draft = (await compose({ ...base, beats, writer: 'heuristic', log })).beats;
      scripts.push({ writer: 'heuristic', draft, edited: draft });
    } catch (err) {
      const msg = `heuristic fallback failed: ${/** @type {Error} */ (err).message}`;
      notes.push(msg);
      log(`  ⚠ ${msg} — the cut keeps its own lines`);
    }
  }
  if (scripts.length === 0) {
    return { beats, scripts, chosen: {}, credit: {}, struck: [], ungrounded: [], notes, frozen, calls };
  }

  // Rank every edited line per beat: the first script is the primary, the rest
  // are its alternatives. The ranker's refusals (selector-like text, results
  // nothing filmed) apply to all of them.
  /** @type {Map<string, any[]>} */
  const alternatives = new Map();
  for (const s of scripts.slice(1)) {
    for (const b of s.edited) {
      const list = alternatives.get(b.id) || [];
      list.push({ caption: b.caption, narration: b.narration });
      alternatives.set(b.id, list);
    }
  }
  const plan = beatPlan(beats);
  /** @param {any} b */
  const ctxFor = (b) => rankContext(b, { words: base.budgets, digests: base.digests, digest: base.digest, plan });
  let chosenBeats = rankBeats(beats, scripts[0].edited, alternatives, ctxFor).beats;

  // Every candidate line per beat and field, in script order — the pool the
  // checkers fall back into.
  /** @param {string} id @param {'caption'|'narration'} field @returns {string[]} */
  const pool = (id, field) => scripts.map((s) => s.edited.find((b) => b.id === id)?.[field])
    .filter((t) => typeof t === 'string' && t.trim());

  /** @type {{ id: string, field: string, text: string, why: string }[]} */
  const struck = [];
  /** @type {{ id: string, field: string }[]} */
  const ungrounded = [];
  /** @param {any} b @param {'caption'|'narration'} field @param {string} why */
  const fallBack = (b, field, why) => {
    const ctx = ctxFor(b);
    const alt = pool(b.id, field).find((t) => t !== b[field] && grounded(field, t, ctx));
    if (!alt) return b;
    struck.push({ id: b.id, field, text: b[field], why });
    return { ...b, [field]: alt };
  };

  // Code checker, always: a chosen line with nothing on screen behind it falls
  // back to a grounded alternative; with none, it stays and is marked.
  chosenBeats = chosenBeats.map((b) => {
    let out = b;
    for (const field of FIELDS) {
      if (typeof out[field] !== 'string' || !out[field].trim()) continue;
      if (grounded(field, out[field], ctxFor(out))) continue;
      const next = fallBack(out, field, 'not grounded in what the screens show');
      if (next === out) ungrounded.push({ id: out.id, field });
      out = next;
    }
    return out;
  });

  // Model checker, when the team has one and the cap allows.
  if (team.checker) {
    if (!cap.take()) capped();
    else {
      calls += 1;
      const lines = chosenBeats.filter((b) => typeof b.narration === 'string' && b.narration.trim())
        .map((b) => ({ id: b.id, text: b.narration }));
      try {
        const flagged = new Set(await check(team.checker, lines, base.digest, base.llm));
        chosenBeats = chosenBeats.map((b) => (flagged.has(b.id)
          ? fallBack(b, 'narration', `checker ${labelOf(team.checker)}: claim not on screen`) : b));
      } catch (err) {
        const msg = `checker ${labelOf(team.checker)}: ${/** @type {Error} */ (err).message}`;
        notes.push(msg);
        log(`  ⚠ ${msg} — code grounding only this pass`);
      }
    }
  }

  // Credit: which script each chosen line came from.
  /** @type {Record<string, number>} */
  const credit = {};
  /** @type {Record<string, any>} */
  const chosen = {};
  for (const b of chosenBeats) {
    chosen[b.id] = { caption: b.caption, narration: b.narration };
    for (const field of FIELDS) {
      const from = scripts.find((s) => s.edited.find((x) => x.id === b.id)?.[field] === b[field]);
      if (from && typeof b[field] === 'string') credit[from.writer] = (credit[from.writer] || 0) + 1;
    }
  }
  return { beats: chosenBeats, scripts, chosen, credit, struck, ungrounded, notes, frozen, calls };
}
