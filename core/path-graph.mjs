// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Candidate agent graphs for the path beam (spec: agent-path-beam).
 *
 * Pure: a probe's ports and selects in, a short list of { wires, models } out.
 * The agent films one per lap; this module does not talk to an LLM.
 */
export const BEAM_CAP = 8;
export const MODEL_OPTION_CAP = 3;
export const EMPTY_KEY = '∅';

const MODELISH = /model|llm|gguf/i;

function usable(ports = []) {
  return ports.filter((p) => p.selector && !p.disabled && !p.covered);
}

function wirePairs(ports) {
  const u = usable(ports);
  const sources = u.filter((p) => p.side === 'source');
  const targets = u.filter((p) => p.side === 'target');
  const out = [];
  const seen = new Set();
  const add = (from, to) => {
    const a = from.node || from.text || from.selector;
    const b = to.node || to.text || to.selector;
    if (!a || !b || a === b) return;
    const key = `${a}\0${b}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ from: a, to: b });
  };
  for (const from of sources) {
    for (const to of targets) add(from, to);
  }
  if (out.length === 0 && u.length >= 2) {
    const [first] = u;
    for (const other of u) {
      if (other !== first) add(first, other);
    }
  }
  return out;
}

function modelPicks(selects = []) {
  const sel = selects.find((s) => MODELISH.test(String(s.text || s.label || '')));
  if (!sel) return [];
  const field = sel.text || sel.label || 'model';
  const opts = (sel.options || []).map((o) => (typeof o === 'string' ? o : o?.text)).filter(Boolean);
  return opts.slice(0, MODEL_OPTION_CAP).map((value) => ({ field, value }));
}

/** Stable id for merge in the learned store. */
export function graphKey(graph = {}) {
  const wires = [...(graph.wires || [])]
    .map((w) => `${w.from}→${w.to}`)
    .sort();
  const models = [...(graph.models || [])]
    .map((m) => `${m.field}=${m.value}`)
    .sort();
  if (wires.length === 0 && models.length === 0) return EMPTY_KEY;
  return [...wires, ...models].join('|');
}

/**
 * @param probe {{ ports?: object[], selects?: object[] }}
 * @returns {{ wires: object[], models: object[] }[]}
 */
export function proposeBeam(probe = {}) {
  const wires = wirePairs(probe.ports || []);
  const models = modelPicks(probe.selects || []);
  /** @type {{ wires: object[], models: object[] }[]} */
  const beam = [];

  if (wires.length && models.length) {
    for (const w of wires) {
      for (const m of models) {
        beam.push({ wires: [w], models: [m] });
        if (beam.length >= BEAM_CAP) return beam;
      }
    }
    return beam;
  }
  if (wires.length) {
    for (const w of wires) {
      beam.push({ wires: [w], models: [] });
      if (beam.length >= BEAM_CAP) return beam;
    }
    return beam;
  }
  if (models.length) {
    return models.slice(0, BEAM_CAP).map((m) => ({ wires: [], models: [m] }));
  }
  return [{ wires: [], models: [] }];
}
