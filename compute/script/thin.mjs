// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The second pass for lines that used too little of their room — the mirror of
 * retryTight in script-command.mjs, which re-asks for lines that ran over.
 *
 * Under --tone benefit, with 28 words of room on a press and an example line
 * to copy, Qwen2.5-14B still wrote "Launch the agent swarm to start
 * processing." A general brief did not move it; a direct per-line request is
 * what a model that size follows. Only under a pitch or brief (`ctx.style`):
 * plain narration is meant to be terse, and asking it to grow would be padding.
 */
import { applyScript } from './apply.mjs';
import { spokenWords } from '../plan/word-budget.mjs';

/** Under this share of its room, a pitched line has left its benefit unsaid. */
export const THIN = 1 / 3;
/** Below this much room there is nowhere to grow into. */
const ROOMY = 12;

/**
 * Lines worth asking again: written narration (not a silent beat, not one
 * speaking its caption) using under a third of a budget of twelve or more.
 *
 * @param {any[]} beats
 * @param {Record<string, number>} room
 */
export function thinLines(beats, room) {
  return beats.filter((b) => {
    if (typeof b.narration !== 'string') return false;
    const budget = room[b.id] ?? 0;
    return budget >= ROOMY && (spokenWords(b) ?? 0) < budget * THIN;
  });
}

/**
 * Ask once more for the thin lines, and take a rewrite only when it is longer
 * AND still within budget — a longer line that runs over would be sped up by
 * narrate, which is the failure the budgets exist to prevent. A failed second
 * pass leaves the first lines standing.
 *
 * @param {{ write: (ctx: any) => Promise<any> }} writer
 * @param {any[]} beats
 * @param {Record<string, number>} room
 * @param {any} ctx    the first pass's context; `style` gates the whole pass
 * @param {{ planFor: (beats: any[]) => any[], applyOptions?: any }} extra
 */
export async function retryThin(writer, beats, room, ctx, extra) {
  if (!ctx?.style) return { beats, notes: [], changed: 0 };
  const thin = thinLines(beats, room);
  if (thin.length === 0) return { beats, notes: [], changed: 0 };

  let second;
  try {
    second = await writer.write({ ...ctx, plan: extra.planFor(thin), retry: 'longer' });
  } catch (err) {
    return { beats, notes: [`retry for ${thin.length} thin line(s) failed: ${err.message}`], changed: 0 };
  }

  const redone = new Map(applyScript(beats, second, extra.applyOptions).beats.map((b) => [b.id, b]));
  const ids = new Set(thin.map((b) => b.id));
  /** @type {string[]} */
  const notes = [];
  let changed = 0;
  const out = beats.map((b) => {
    if (!ids.has(b.id)) return b;
    const next = redone.get(b.id);
    const was = spokenWords(b) ?? 0;
    const now = typeof next?.narration === 'string' ? (spokenWords(next) ?? 0) : 0;
    if (now <= was) return b;
    if (now > (room[b.id] ?? Infinity)) {
      notes.push(`${b.id}: the longer rewrite ran over its budget (${now} > ${room[b.id]}) — kept the first line`);
      return b;
    }
    changed += 1;
    return next;
  });
  return { beats: out, notes, changed };
}
