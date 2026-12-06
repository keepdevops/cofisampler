// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * A take, as `script --from-take` reads it — and every reason not to trust one.
 *
 * Stages are re-runnable independently, so work/ routinely holds files from
 * different runs. Narrating one take's effects over another take's video looks
 * like a success and is wrong in every line — the same class of silent mismatch
 * render.sh refuses a stale cut for. Every refusal names the fix.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EFFECTS_FILE } from '../pipeline/capture-effects.mjs';
import { chapterScreens } from '../../ui/cli/script-command.mjs';
import { resultShown } from './rank.mjs';

const RECAPTURE = 're-run capture';

function readJson(path, name) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new Error(`script --from-take: ${name} is not valid JSON (${err.message}) — ${RECAPTURE}`);
  }
}

export function loadTake(work, beats) {
  const ep = join(work, EFFECTS_FILE);
  const tp = join(work, 'timeline.json');
  if (!existsSync(ep)) {
    throw new Error(`script --from-take: no effects recorded in ${work} — ${RECAPTURE} `
      + '(effects are recorded from this version on)');
  }
  if (!existsSync(tp)) throw new Error(`script --from-take: no timeline.json in ${work} — ${RECAPTURE}`);
  const effects = readJson(ep, 'effects.json');
  const timeline = readJson(tp, 'timeline.json');

  if (effects?.unsupported) {
    throw new Error(`script --from-take: the ${effects.driver} driver does not record effects `
      + '— only the browser driver (cdp) does');
  }
  if (!effects?.run || effects.run !== timeline?.run) {
    throw new Error(`script --from-take: effects.json is from a different take — ${RECAPTURE}`);
  }
  if (!effects.beats || typeof effects.beats !== 'object' || !Array.isArray(timeline.beats)) {
    throw new Error(`script --from-take: effects.json or timeline.json is malformed — ${RECAPTURE}`);
  }

  const ids = new Set(beats.map((b) => b.id));
  const filmed = new Set(timeline.beats.map((b) => b.id));
  const unfilmed = [...ids].filter((id) => !filmed.has(id));
  if (unfilmed.length) {
    throw new Error(`script --from-take: ${unfilmed.join(', ')} not filmed in this take `
      + `(a partial capture?) — ${RECAPTURE}`);
  }
  const stray = [...filmed, ...Object.keys(effects.beats)].filter((id) => !ids.has(id));
  if (stray.length) {
    throw new Error(`script --from-take: beats changed since the take (${[...new Set(stray)].join(', ')}) — ${RECAPTURE}`);
  }
  if (!effects.home) {
    throw new Error('script --from-take: the take has no state-changing beats, so there is '
      + 'nothing to narrate from — use cofisample script instead');
  }
  return { effects, timeline };
}

const recorded = (effects, id) => {
  const e = effects?.beats?.[id];
  return e && !e.error ? e : null;
};

export function digestsByChapter(beats, effects) {
  const out = {};
  for (const b of chapterScreens(beats)) {
    const e = recorded(effects, b.id);
    if (b.chapter && e?.digest) out[b.chapter] = e.digest;
    else if (b.chapter && !out[b.chapter] && effects?.home) out[b.chapter] = effects.home;
  }
  return out;
}

/** The beats capture recorded as failed — their footage is not the beat. */
export function failedIds(timeline) {
  return new Set((timeline?.failures || []).map((f) => f?.id).filter(Boolean));
}

/**
 * A failed beat's effect describes a take that went wrong — a control that was
 * never found, a result that never came — so it is not handed to the writer.
 */
export function planEffects(beats, effects, failed = new Set()) {
  const out = {};
  for (const b of beats) {
    if (failed.has(b.id)) continue;
    const e = recorded(effects, b.id);
    if (e) out[b.id] = e.effect ?? null;
  }
  return out;
}

/**
 * Presses that changed nothing readable. Not an awaitResult (it presses
 * nothing; its result is the press's), and not a failed beat — "changed
 * nothing" would misdiagnose a press that never happened. Failures are
 * reported as failures by the caller.
 */
export function inertPresses(beats, effects, failed = new Set()) {
  return beats.filter((b) => {
    if (b.action === 'awaitResult' || failed.has(b.id)) return false;
    const e = recorded(effects, b.id);
    return e && e.effect === null;
  });
}

/**
 * Put back a failed beat's dialogue. A take where the beat failed is no
 * evidence for rewriting it — narrating "Save to file" over footage where the
 * button was never found is the one line that is certainly wrong.
 */
export function keepFailed(before, after, failed = new Set()) {
  if (!failed.size) return after;
  const was = new Map(before.map((b) => [b.id, b]));
  return after.map((b) => {
    if (!failed.has(b.id) || !was.has(b.id)) return b;
    const prior = was.get(b.id);
    const next = { ...b };
    for (const f of ['caption', 'narration', 'chapter']) {
      if (prior[f] === undefined) delete next[f];
      else next[f] = prior[f];
    }
    return next;
  });
}

/**
 * The beats that will be silent whatever the writer offers — so the line
 * before each can be told it may speak over it (word-budget.mjs:takeBudgets).
 *
 * Two kinds, both known before writing: a beat already `narration: false`
 * (script/silence.mjs keeps it so), and a result beat whose take showed
 * nothing (rank.mjs refuses every line for it). Same definition as the result
 * rule, not a second copy of it — a budget that lent a slot the rule then
 * voiced would put two lines on top of each other. No take, no assumption.
 *
 * @param {any[]} beats
 * @param {Record<string, any>|null} effects  planEffects' map
 * @returns {Set<string>}
 */
export function silentAhead(beats, effects) {
  const out = new Set();
  for (const b of beats || []) {
    if (b.narration === false) { out.add(b.id); continue; }
    const result = effects ? resultShown(effects, b) : null;
    if (result && result.shown.size === 0) out.add(b.id);
  }
  return out;
}
