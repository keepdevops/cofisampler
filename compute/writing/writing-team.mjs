// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The writing team: which models write a film's dialogue, which one edits every
 * script, which one checks it — and how many model calls a run may spend.
 *
 * A member is an ENGINE from compute/llm/ (and a model on it), not a new kind of
 * writer: every write still goes through composeScript and the cloud writer, so
 * the whitelist, the ranker and the echo strip apply to the whole team exactly
 * as to one writer. `heuristic` is a member too, needing no model.
 */

import { ENGINE_NAMES, NAMED_ENGINE_NAMES } from '../llm/index.mjs';

/** @typedef {{ engine: string, model: string|null, url: string|null, writer: 'cloud'|'heuristic' }} Member */
/** @typedef {{ writers: Member[], editor: Member|null, checker: Member|null }} Team */

const ROLES = ['writer', 'editor', 'checker'];
const ENGINES = () => [...ENGINE_NAMES, ...NAMED_ENGINE_NAMES, 'heuristic'];

/**
 * @param {string} engine @param {string|null} [model] @param {string|null} [url]
 * @returns {Member}
 */
function member(engine, model = null, url = null) {
  return { engine, model, url, writer: engine === 'heuristic' ? 'heuristic' : 'cloud' };
}

/**
 * `writer=ollama:qwen2.5,editor=anthropic` → a Team. Refuses what it cannot run.
 * @param {string} spec
 * @returns {Team}
 */
export function parseTeam(spec) {
  /** @type {Team} */
  const team = { writers: [], editor: null, checker: null };
  for (const part of String(spec || '').split(',').map((x) => x.trim()).filter(Boolean)) {
    const [role, rest = ''] = part.split('=');
    if (!ROLES.includes(role)) throw new Error(`--team: role "${role}" — one of ${ROLES.join(', ')}`);
    const [engine, ...model] = rest.split(':');
    if (!ENGINES().includes(engine)) {
      throw new Error(`--team: engine "${engine}" — one of ${ENGINES().join(', ')}`);
    }
    const m = member(engine, model.length ? model.join(':') : null);
    if (role === 'writer') team.writers.push(m);
    else if (role === 'editor') team.editor = m;
    else team.checker = m;
  }
  if (team.writers.length === 0) throw new Error('--team: needs at least one writer=…');
  return team;
}

/**
 * No --team: every chat model a local server offers writes (discoverLlms), the
 * first also edits. Cloud engines are never discovered — they join only when
 * named. Nothing found: the heuristic writer alone.
 *
 * @param {{ url: string, models: { id: string }[] }[]} servers
 * @returns {Team}
 */
export function teamFromServers(servers = []) {
  const writers = servers.flatMap((s) => (s.models || []).map((m) => member('compatible', m.id, s.url)));
  if (writers.length === 0) return { writers: [member('heuristic')], editor: null, checker: null };
  return { writers, editor: writers[0], checker: null };
}

/** How a member is named in reports and credit. @param {Member} m */
export function labelOf(m) {
  return m.model || m.engine;
}

/**
 * The llm config one member writes with: its own url/model over the run's.
 * @param {Record<string, any>} base @param {Member} m
 */
export function memberLlm(base = {}, m) {
  return { ...base, ...(m.url ? { url: m.url } : {}), ...(m.model ? { model: m.model } : {}) };
}

/**
 * A run-wide budget of model calls: writers, editors and checkers alike.
 * @param {number|string} limit
 */
export function makeCap(limit) {
  const n = Number(limit);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`--narrations must be a whole number ≥ 0 (got "${limit}")`);
  }
  const cap = {
    used: 0,
    limit: n,
    take() {
      if (cap.used >= cap.limit) return false;
      cap.used += 1;
      return true;
    },
  };
  return cap;
}

/**
 * Who writes this pass's `variants` scripts: writers in turn, the ones with
 * the most credit so far first (stable on roster order).
 *
 * @param {Team} team @param {number} variants @param {Record<string, number>} credit
 * @returns {Member[]}
 */
export function assignWrites(team, variants, credit = {}) {
  const order = team.writers
    .map((m, i) => ({ m, i }))
    .sort((a, b) => (credit[labelOf(b.m)] || 0) - (credit[labelOf(a.m)] || 0) || a.i - b.i)
    .map((x) => x.m);
  return Array.from({ length: Math.max(0, variants) }, (_, k) => order[k % order.length]);
}
