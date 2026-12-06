// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Rank path-beam candidates with a model; keep only graphs the probe offered.
 *
 * Same contract as navigate.mjs: the model proposes, this module disposes.
 * A hallucinated graphKey is dropped. A wire that names a refused verb is
 * dropped. A candidate the attempts store already marked lost is dropped.
 * An empty or unusable reply is not an error — the heuristic beam still runs.
 *
 * Nothing here names an application. The prompt lists graphKey strings the
 * probe already produced.
 */
import { resolveLLM, modelOf } from '../llm/index.mjs';
import { proposeBeam, graphKey, BEAM_CAP, EMPTY_KEY } from './path-graph.mjs';
import { isForbidden, refusedByUser } from '../plan/refusals.mjs';

export const PATH_BEAM_SCHEMA = {
  type: 'object',
  properties: {
    ranks: {
      type: 'array',
      items: { type: 'string' },
      description: 'graphKey strings copied exactly from CANDIDATES, best first',
    },
    why: {
      type: 'string',
      description: 'one short sentence: why the first rank is the path to film',
    },
  },
  required: ['ranks', 'why'],
  additionalProperties: false,
};

const SYSTEM = `You rank candidate agent graphs for a product walkthrough.

Each CANDIDATE is a graphKey: wires as From→To and model picks as field=value.
Copy keys EXACTLY. Never invent one.

- Prefer the graph that SHOWS THE PRODUCT WORKING — a connection that feeds
  work into the next step, a model pick that changes what runs.
- Never rank a graph whose labels log out, delete, destroy, reset, pay, buy
  or checkout. Those end the recording, destroy later beats, or spend money.
- Skip keys listed as LOST.
- Answer with the best keys first. You may return fewer than you were shown.`;

function labelsOf(graph) {
  return [
    ...(graph.wires || []).flatMap((w) => [w.from, w.to]),
    ...(graph.models || []).flatMap((m) => [m.field, m.value]),
  ].filter(Boolean);
}

function graphAllowed(graph, refuse = []) {
  for (const lab of labelsOf(graph)) {
    if (isForbidden(lab) || refusedByUser(refuse, lab)) return false;
  }
  return true;
}

function byKey(beam = []) {
  const map = new Map();
  for (const g of beam) map.set(graphKey(g), g);
  return map;
}

/** Fold a model-written key onto the probe's alphabet. Never invents a key. */
export function foldGraphKey(s) {
  return String(s || '')
    .normalize('NFKC')
    .replace(/^\s*\d+[.)]\s*/, '')
    .replace(/[\u2192\u21d2\u2794\u27a1]|=>|->|—>|–>/g, '→')
    .replace(/\s*→\s*/g, '→')
    .replace(/\s*\|\s*/g, '|')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Map one proposed string onto at most one legal graphKey.
 * Exact fold wins. A unique substring match is allowed. Two hits are none.
 */
export function resolveProposedKey(proposed, legalKeys = []) {
  const want = foldGraphKey(proposed);
  if (!want) return null;
  const keys = legalKeys.map(String);
  const exact = keys.filter((k) => foldGraphKey(k) === want);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;
  const soft = keys.filter((k) => {
    const have = foldGraphKey(k);
    return have.includes(want) || want.includes(have);
  });
  return soft.length === 1 ? soft[0] : null;
}

/** A model that copied the JSON Schema from the prompt, not a ranking. */
export function isSchemaEcho(reply) {
  if (!reply || typeof reply !== 'object' || Array.isArray(reply)) return false;
  if (reply.properties && (reply.type === 'object' || reply.properties.ranks)) return true;
  const ranks = reply.ranks;
  return Boolean(ranks && typeof ranks === 'object' && !Array.isArray(ranks) && ranks.type);
}

export function parseRanks(reply) {
  if (isSchemaEcho(reply)) return [];
  if (Array.isArray(reply)) return parseRanks({ ranks: reply });
  if (!reply || typeof reply !== 'object') return [];
  let raw = reply.ranks ?? reply.candidates;
  if (typeof raw === 'string') {
    raw = raw.split(/\n|,/).map((s) => s.replace(/^\s*\d+[.)]\s*/, '').trim()).filter(Boolean);
  }
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    if (typeof item === 'string') return item;
    if (item && typeof item === 'object') {
      if (typeof item.graphKey === 'string') return item.graphKey;
      return graphKey(item);
    }
    return '';
  }).filter(Boolean);
}

/**
 * Keep proposed keys that exist on the probe, pass refusals, and are not lost.
 *
 * @param {{ proposed?: string[], legal?: object[], attempts?: object, refuse?: string[] }} opts
 */
export function disposeBeam(opts = {}) {
  const legal = opts.legal || [];
  const map = byKey(legal);
  const attempts = opts.attempts || {};
  const refuse = opts.refuse || [];
  const out = [];
  const seen = new Set();
  const legalKeys = [...map.keys()];
  for (const raw of opts.proposed || []) {
    const key = map.has(raw) ? raw : resolveProposedKey(raw, legalKeys);
    if (!key || !map.has(key) || seen.has(key)) continue;
    if (attempts[key]?.lost) continue;
    const graph = map.get(key);
    if (!graphAllowed(graph, refuse)) continue;
    seen.add(key);
    out.push(graph);
    if (out.length >= BEAM_CAP) break;
  }
  return out;
}

/** Empty dispose → heuristic. A non-empty dispose is the beam. */
export function resolvePathBeam(disposed, heuristic) {
  return disposed.length ? disposed : heuristic;
}

export function buildPathPrompt({ legal = [], attempts = {}, refuse = [] } = {}) {
  const lost = Object.values(attempts)
    .filter((r) => r?.lost && r.graphKey)
    .map((r) => r.graphKey);
  return [
    'CANDIDATES (copy a graphKey exactly, best first):',
    ...legal.map((g) => `  - ${graphKey(g)}`),
    ...(lost.length ? ['', 'LOST — do not rank:', ...lost.map((k) => `  - ${k}`)] : []),
    ...(refuse.length ? [
      '',
      'LEAVE ALONE — the person running this asked for these to be untouched:',
      ...refuse.map((a) => `  - ${a}`),
    ] : []),
    '',
    'Rank the graphs to film.',
  ].join('\n');
}

/**
 * Heuristic beam, optionally re-ranked by a model.
 *
 * `enabled` false: never resolve an engine (agent without --llm-path).
 * `enabled` true: resolveLLM throws naming the fix when nothing is configured.
 *
 * @param {object} opts
 */
export async function rankPathBeam(opts = {}) {
  const heuristic = opts.heuristic || proposeBeam(opts.probe || {});
  if (!opts.enabled) return heuristic;

  const log = opts.log || (() => {});
  // ∅ is the empty graph. Ranking it wastes a round-trip and the model
  // invents keys, which dispose then drops.
  if (!heuristic.some((g) => graphKey(g) !== EMPTY_KEY)) {
    log('  · no graph on the probe — heuristic beam');
    return heuristic;
  }

  const engine = resolveLLM(opts.llm ?? 'auto', opts.config || {}, opts.engines || []);
  const prompt = buildPathPrompt({
    legal: heuristic,
    attempts: opts.attempts || {},
    refuse: opts.refuse || [],
  });
  const ask = (schema) => engine.complete({
    system: SYSTEM,
    prompt: schema
      ? prompt
      : `${prompt}\n\nReply with one JSON object only: {"ranks":["copy a CANDIDATE exactly"],"why":"one sentence"}. Do not repeat a schema.`,
    schema,
    maxTokens: 400,
    config: opts.config || {},
  });

  const finish = (reply) => disposeBeam({
    proposed: parseRanks(reply),
    legal: heuristic,
    attempts: opts.attempts || {},
    refuse: opts.refuse || [],
  });

  let reply;
  try {
    reply = await ask(PATH_BEAM_SCHEMA);
  } catch (err) {
    try {
      reply = await ask(undefined);
    } catch (err2) {
      log(`  · ${engine.name} could not rank paths (${String(err2.message).replace(/\n/g, ' ').slice(0, 180)}) — heuristic beam`);
      return heuristic;
    }
  }

  let disposed = finish(reply);
  if (disposed.length === 0 || isSchemaEcho(reply)) {
    try {
      reply = await ask(undefined);
      disposed = finish(reply);
    } catch (err) {
      log(`  · ${engine.name} could not rank paths (${String(err.message).replace(/\n/g, ' ').slice(0, 180)}) — heuristic beam`);
      return heuristic;
    }
  }
  if (disposed.length === 0) {
    log(`  · ${engine.name}/${modelOf(engine, opts.config || {})} ranked nothing usable — heuristic beam`);
    return heuristic;
  }
  log(`  · ${engine.name} ranked ${disposed.length} path(s); first ${graphKey(disposed[0])}`);
  return disposed;
}
