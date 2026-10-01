// @ts-check
/**
 * Remembered path-beam candidates: merge, pick, lock.
 *
 * Pure. The learned store only persists the map; this file is the judgement.
 */
import { createHash } from 'node:crypto';
import { graphKey } from './path-graph.mjs';
import { PLATEAU_GAIN } from './agent-score.mjs';

export function attemptId(graph) {
  return createHash('sha256').update(graphKey(graph)).digest('hex').slice(0, 12);
}

function graphOf(graph) {
  return {
    wires: [...(graph.wires || [])],
    models: [...(graph.models || [])],
  };
}

function record(graph, extra = {}) {
  const { graph: _g, ...rest } = extra;
  const key = graphKey(graph);
  return {
    score: 0,
    breakdown: [],
    run: null,
    beatIds: [],
    locked: false,
    seen: 1,
    lastSeen: null,
    lost: false,
    ...rest,
    id: attemptId(graph),
    graphKey: key,
    graph: graphOf(graph),
  };
}

export function mergeAttempt(store = {}, extra = {}) {
  const graph = extra.graph || { wires: [], models: [] };
  const key = graphKey(graph);
  const prev = store[key];
  const next = { ...store };
  if (!prev) {
    next[key] = record(graph, extra);
    return next;
  }
  const seen = (prev.seen || 0) + 1;
  if (prev.locked) {
    next[key] = { ...prev, seen, lastSeen: extra.lastSeen ?? prev.lastSeen };
    return next;
  }
  const score = extra.score ?? prev.score;
  const better = extra.score != null && extra.score > (prev.score ?? 0);
  next[key] = {
    ...prev,
    seen,
    lastSeen: extra.lastSeen ?? prev.lastSeen,
    ...(better ? {
      score,
      breakdown: extra.breakdown ?? prev.breakdown,
      run: extra.run ?? prev.run,
      beatIds: extra.beatIds ?? prev.beatIds,
    } : {}),
    lost: extra.lost ?? prev.lost,
  };
  return next;
}

export function markLost(store = {}, graphKeyStr) {
  const rec = store[graphKeyStr];
  if (!rec) return store;
  return { ...store, [graphKeyStr]: { ...rec, lost: true } };
}

export function lockAttempt(store = {}, id) {
  const valid = Object.values(store).map((r) => r.id).filter(Boolean);
  const hit = Object.values(store).find((r) => r.id === id);
  if (!hit) {
    throw new Error(
      `--prefer-attempt: ${id} is not an attempt — valid: ${valid.join(', ') || '(none)'}`);
  }
  const next = {};
  for (const [k, rec] of Object.entries(store)) {
    next[k] = { ...rec, locked: rec.id === id };
  }
  return next;
}

export function pickCandidate(store = {}) {
  const rows = Object.values(store);
  const locked = rows.find((r) => r.locked);
  if (locked) return locked;
  const live = rows.filter((r) => !r.lost);
  if (live.length === 0) {
    return record({ wires: [], models: [] });
  }
  const unseen = live.filter((r) => (r.seen || 0) === 0);
  const pool = unseen.length ? unseen : live;
  return pool.reduce((best, r) => ((r.score ?? 0) > (best.score ?? 0) ? r : best));
}

export function rememberCandidate(store = {}, graph) {
  const key = graphKey(graph);
  if (store[key]) return store;
  return { ...store, [key]: record(graph, { seen: 0, score: 0 }) };
}

export function rememberBeam(store = {}, beam = []) {
  let next = store;
  for (const g of beam) next = rememberCandidate(next, g);
  return next;
}

export function hasUnseen(store = {}) {
  return Object.values(store).some((r) => !r.lost && (r.seen || 0) === 0);
}

export function probeFromScreens(screens = []) {
  return {
    ports: screens.flatMap((s) => s.probe?.ports || []),
    selects: screens.flatMap((s) => s.probe?.selects || []),
  };
}

export function pathCounts({ build, beats = [], effects = [], echoes = 0 } = {}) {
  // Wires and model picks are on the beat list whether a camera ran.
  // Effects and echoes are take-only — they do not exist without --build.
  const wires = new Set(
    beats.filter((b) => b.action === 'connect')
      .map((b) => `${b.fromLabel || b.from}\0${b.toLabel || b.to}`),
  ).size;
  const models = new Set(
    beats.filter((b) => b.action === 'selectOption' || b.action === 'choose')
      .map((b) => String(b.option || b.text || '')),
  ).size;
  const fx = build ? (effects || []).filter((e) => e != null && e !== false).length : 0;
  return { wires, models, effects: fx, echoes: build ? Number(echoes || 0) : 0 };
}

export function isPathLoser(progress, counts = {}, graph = {}) {
  const claimed = (graph.wires || []).length + (graph.models || []).length;
  const path = Number(counts.wires || 0) + Number(counts.models || 0) + Number(counts.effects || 0);
  return claimed > 0 && progress < PLATEAU_GAIN && path === 0;
}

