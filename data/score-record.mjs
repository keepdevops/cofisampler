// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Last demo score for a profile, and the last-good baseline it is judged against.
 *
 * `agent-score.mjs` is the arithmetic. This file is where a number becomes
 * something the next run can be worse than: a JSON next to the profile, not a
 * global, and not work/ — work/ is wiped by the next recut.
 *
 * Baseline rule (last-good):
 *   first run is stored even if it failed, so there is something to compare;
 *   later runs overwrite it only when they pass AND score strictly higher.
 * A pass is captureFailures === 0, and for an agent lap also payoffs >= 1.
 * Scripted builds never invent a payoff.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { FIELDS, scoreLap } from '../compute/agent/agent-score.mjs';

export const BASELINE_NAME = 'score-baseline.json';
export const LAST_NAME = 'work/score.json';

/** Actions that demonstrate a control, not a wait or a title card. */
const PRESS = new Set([
  'click', 'type', 'check', 'uncheck', 'choose', 'selectOption',
  'connect', 'press', 'toggle', 'drag',
]);

const COMPARE = ['payoffs', 'captureFailures', 'screens', 'presses'];

export function passOf(evidence = {}, kind = 'agent') {
  const misses = Number(evidence.captureFailures || 0);
  if (misses !== 0) return false;
  if (kind === 'agent') return Number(evidence.payoffs || 0) >= 1;
  return true;
}

function evidenceOf(raw = {}) {
  const out = {};
  for (const field of Object.keys(FIELDS)) {
    if (raw[field] == null) continue;
    out[field] = raw[field];
  }
  return out;
}

function stamp(rec) {
  return { ...rec, at: rec.at || new Date().toISOString() };
}

/** A scored record from agent evidence. Unknown fields are dropped, not scored. */
export function recordFromEvidence(evidence, o = {}) {
  const kind = o.kind || 'agent';
  const ev = evidenceOf(evidence);
  const { score, breakdown } = scoreLap(ev);
  const failures = (o.failures || []).map((f) => f.id || f).filter(Boolean);
  return stamp({
    kind,
    score,
    breakdown,
    evidence: ev,
    failures,
    pass: passOf(ev, kind),
  });
}

/**
 * Cheap read-only summary of a scripted capture. Chapters stand in for screens
 * because beats.json does not have to name a screen; payoffs are omitted so a
 * build cannot look like an agent lap that reached Launch.
 */
export function recordFromTimeline(timeline = {}) {
  const beats = timeline.beats || [];
  const chapters = new Set(beats.map((b) => b.chapter).filter(Boolean));
  const failures = (timeline.failures || []).map((f) => f.id || f).filter(Boolean);
  const evidence = {
    screens: chapters.size,
    presses: beats.filter((b) => PRESS.has(b.action)).length,
    captureFailures: failures.length,
  };
  return recordFromEvidence(evidence, { kind: 'build', failures });
}

export function compare(run, baseline) {
  const a = run?.evidence || {};
  const b = baseline?.evidence || {};
  const out = {};
  for (const k of COMPARE) {
    out[k] = Number(a[k] || 0) - Number(b[k] || 0);
  }
  out.failures = (run?.failures || []).length - (baseline?.failures || []).length;
  return out;
}

/**
 * Last-good: a failing take never replaces a better one; a pass replaces a
 * failing baseline; two passes keep the higher score (ties keep the existing).
 */
export function shouldReplace(run, baseline) {
  if (!baseline) return true;
  if (!run?.pass) return false;
  if (!baseline.pass) return true;
  return Number(run.score) > Number(baseline.score);
}

function readJson(path) {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    console.error(`score: ${path} is unreadable — ${err.message}`);
    return null;
  }
}

function writeJson(path, body) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(body, null, 2)}\n`);
}

/** Persist a scripted-build score from work/timeline.json, if a capture left one. */
export function rememberFromWork(dir) {
  const t = readJson(join(dir, 'work', 'timeline.json'));
  if (!t) return null;
  return rememberScore(dir, recordFromTimeline(t));
}

export function rememberScore(dir, rec) {
  if (!dir) {
    throw new Error('score: no profile directory to remember against — pass --profile');
  }
  const run = stamp(rec);
  writeJson(join(dir, LAST_NAME), run);
  const existing = readJson(join(dir, BASELINE_NAME));
  if (!existing) {
    const first = { ...run, origin: 'first' };
    writeJson(join(dir, BASELINE_NAME), first);
    return { run, baseline: first, vs: null, role: 'first', updatedBaseline: true };
  }
  const updated = shouldReplace(run, existing);
  const baseline = updated ? run : existing;
  if (updated) writeJson(join(dir, BASELINE_NAME), run);
  return {
    run,
    baseline,
    vs: compare(run, existing),
    role: 'compared',
    updatedBaseline: updated,
  };
}

function timelineOf(dir) {
  return readJson(join(dir, 'work', 'timeline.json'));
}

/**
 * What the status panel shows. Never writes: a GET must not decide a baseline.
 *
 * `role: 'unsaved'` is a synthesized build score from the timeline, shown so a
 * tab that never went through rememberScore still has numbers, without quietly
 * minting a baseline.
 */
export function viewScore(dir) {
  if (!dir) return null;
  const written = readJson(join(dir, LAST_NAME));
  const timeline = timelineOf(dir);
  const run = written || (timeline ? recordFromTimeline(timeline) : null);
  if (!run) return null;
  const baseline = readJson(join(dir, BASELINE_NAME));
  if (!written) {
    return {
      run,
      baseline,
      vs: baseline ? compare(run, baseline) : null,
      role: baseline ? 'compared' : 'unsaved',
      updatedBaseline: false,
    };
  }
  if (!baseline || (baseline.origin === 'first' && baseline.at === run.at)) {
    return { run, baseline: baseline || null, vs: null, role: 'first', updatedBaseline: false };
  }
  return {
    run,
    baseline,
    vs: compare(run, baseline),
    role: 'compared',
    updatedBaseline: false,
  };
}
