// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * `agent --films`: films that improve lap by lap.
 *
 * Each lap, for every film not yet finished: cut (from the saved walk), write
 * (the team), save, capture with repair, score, keep the best. Walking happens
 * once, and again only when a film is starved for screens. Every side effect is
 * injected (`deps`) — cli.mjs supplies the real walk, cut, save and capture — so
 * the loop's decisions are tested without a browser or a model.
 */

import { filmNames, selectScreens } from './films.mjs';
import { scoreLap } from '../agent/agent-score.mjs';
import { initFilm, recordLap, recordBlocked, filmEvidence, effectKey } from '../../data/film-state.mjs';
import { renderRun } from '../../ui/cli/scripts-report.mjs';
import { tightLines } from '../plan/word-budget.mjs';

const DEFAULT_LAPS = 3;
const MAX_REWALK_SCREENS = 80;

/**
 * `90s`, `30m`, `1h` → ms; refuses anything else.
 * @param {unknown} s
 */
export function parseBudget(s) {
  if (s == null || s === '') return Infinity;
  const m = /^(\d+)(s|m|h)$/.exec(String(s).trim());
  if (!m) throw new Error(`--budget: "${s}" — a duration like 90s, 30m or 1h`);
  return Number(m[1]) * { s: 1e3, m: 6e4, h: 3.6e6 }[/** @type {'s'|'m'|'h'} */ (m[2])];
}

/**
 * A walk loaded from a saved map, as the loop uses it — keeping the DRIVER it
 * was walked with, so a re-cut is scaffolded for the app that was walked.
 * @param {any} doc  loadWalk's result @param {any} flags
 */
export function walkFromMap(doc, flags = {}) {
  return { ...doc.walk, name: flags.name || doc.app, kind: doc.kind, driver: doc.driver };
}

/** The best lap's chosen lines, laid onto a fresh cut by beat id. @param {any[]} beats @param {Record<string, any>} chosen */
function applyChosen(beats, chosen = {}) {
  return beats.map((b) => {
    const c = chosen[b.id];
    if (!c) return b;
    const out = { ...b };
    for (const f of ['caption', 'narration']) if (c[f] !== undefined) out[f] = c[f];
    return out;
  });
}

/** @param {{ flags: any, deps: any, log?: (m: string) => void, now?: () => number, cap?: { used: number, limit: number } }} o */
export async function filmsAgent(o) {
  const log = o.log || ((m) => process.stdout.write(`${m}\n`));
  const now = o.now || (() => Date.now());
  const { flags, deps } = o;
  const names = filmNames(flags.films);
  const laps = flags.laps == null ? DEFAULT_LAPS : Number(flags.laps);
  const deadline = now() + parseBudget(flags.budget);
  const over = () => now() >= deadline;

  let walk = await deps.walk(flags);
  let rewalked = false;
  /** @type {Record<string, any>} */
  const state = Object.fromEntries(names.map((n) => [n, initFilm(n)]));
  /** @type {Record<string, string>} */
  const skipped = {};
  let stopped = `out of laps (${laps})`;
  let lap = 0;
  /** @type {Record<string, number>} the lap whose cut is on disk now, per film */
  const lastSaved = {};

  for (lap = 1; lap <= laps; lap += 1) {
    if (over()) { stopped = 'budget reached'; lap -= 1; break; }
    const open = names.filter((n) => state[n].status === 'open' && !skipped[n]);
    if (open.length === 0) { stopped = 'no film left open'; lap -= 1; break; }
    log(`▸ lap ${lap}: ${open.join(', ')}`);

    // Worst dialogue first: if the cap runs out mid-lap, it was spent where the
    // most lines were over budget.
    const order = [...open].sort((x, y) => (state[y].laps.at(-1)?.tight ?? 0) - (state[x].laps.at(-1)?.tight ?? 0));
    for (const film of order) {
      if (over()) { stopped = 'budget reached'; break; }
      const picked = selectScreens(film, walk.screens, flags.aim || null);
      if ('refused' in picked) {
        // Starved: walk again, once, with more room — then give up by name.
        if (!rewalked && (walk.skipped || []).some((/** @type {string} */ s) => /stopped at --max-screens/.test(s))) {
          rewalked = true;
          const more = Math.min(MAX_REWALK_SCREENS, Number(flags['max-screens'] || 40) * 2);
          log(`  · ${film}: ${picked.refused} — walking again with --max-screens ${more}`);
          walk = await deps.walk({ ...flags, 'max-screens': more });
          continue;
        }
        skipped[film] = picked.refused;
        log(`  · ${film}: skipped — ${picked.refused}`);
        continue;
      }
      // One film's error is that film's, not the run's: it is blocked (and
      // retried once), the others go on, and the report is still written.
      try {
        const out = await deps.cut({ ...walk, screens: picked.screens }, film, flags);
        // Dialogue already done: carry the best lap's lines onto the new cut —
        // no model calls spent on a film that no longer needs them.
        const reuse = state[film].dialogueDone ? state[film].best?.pass ?? null : null;
        const pass = reuse || await deps.write(out, film);
        if (reuse) out.beats = applyChosen(out.beats, reuse.chosen);
        else if (pass) out.beats = pass.beats;
        const dir = await deps.save(out, film);
        lastSaved[film] = lap;
        const shot = await deps.capture(dir);
        if (!shot.ok) {
          state[film] = recordBlocked(state[film], shot.why || 'capture failed');
          log(`  ✗ ${film}: blocked — ${state[film].why}`);
          continue;
        }
        // beats.json AS CAPTURED — `capture --repair` may have rewritten it,
        // and those repairs are part of what this lap's score is for.
        const snap = deps.snapshot ? await deps.snapshot(dir) : null;
        const ev = filmEvidence({
          timeline: shot.timeline, effects: shot.effects, dropped: out.dropped || 0,
          tight: tightLines(out.beats, out.pacing || {}).length, echoes: 0,
          seen: state[film].seen, seenEffects: state[film].seenEffects,
        });
        const prev = state[film].laps.at(-1);
        const scored = (/** @type {any} */ e) => /** @type {{ score: number, breakdown: { what: string, points: number }[] }} */ (
          /** @type {unknown} */ (scoreLap(e)));
        const { score, breakdown } = scored(ev);
        // Laps are compared on a score that is the same kind of number every
        // lap: first discovery (newScreens) is only ever earned once.
        const rank = scored({ ...ev, newScreens: 0 }).score;
        state[film] = recordLap(state[film], {
          lap, score, rank, breakdown, failures: ev.captureFailures, out, pass, tight: ev.tight, dir, snap,
          chapters: [...new Set((shot.timeline?.beats || []).map((/** @type {any} */ x) => x.chapter).filter(Boolean))],
          effectKeys: (shot.effects || []).map(effectKey),
          dialogueClean: !pass || pass.frozen || (ev.tight === 0 && ev.echoes === 0),
          // Improved = fewer lines over budget than last lap (or the first lap).
          dialogueImproved: !prev || ev.tight < (prev.tight ?? Infinity),
        });
        const parts = breakdown.map((x) => `${x.points >= 0 ? '+' : ''}${x.points} ${x.what}`).join(', ');
        log(`  ${film}  lap ${lap}  ${score >= 0 ? '+' : ''}${score} (${parts})  ${state[film].status}`);
      } catch (err) {
        const why = String(/** @type {Error} */ (err).message || err).split('\n')[0];
        state[film] = recordBlocked(state[film], why);
        log(`  ✗ ${film}: blocked — ${why}`);
      }
    }
    if (stopped === 'budget reached') break;
  }
  if (lap > laps) lap = laps;
  if (names.every((n) => state[n].status !== 'open' || skipped[n]) && !stopped.startsWith('budget')) {
    stopped = names.every((n) => state[n].status === 'finished' || skipped[n]) ? 'every film finished' : 'no film left open';
  }

  // Each film ends at its best version. What is on disk is the last lap that
  // was SAVED — captured or not — so a worse lap and a blocked lap are both
  // put back to the best lap's beats.json as it was captured (repairs and all).
  for (const n of names) {
    const s = state[n];
    if (!s.best || lastSaved[n] === undefined || lastSaved[n] === s.best.lap) continue;
    log(`  · ${n}: lap ${lastSaved[n]} is not the best — restoring lap ${s.best.lap}`);
    if (deps.restore && s.best.snap) await deps.restore(s.best.dir, s.best.snap);
    else await deps.save(s.best.out, n);
  }

  const films = names.map((n) => ({
    name: n,
    status: skipped[n] ? 'skipped'
      : state[n].status === 'open' ? (stopped === 'budget reached' ? 'open (budget)' : 'out of laps')
        : state[n].status,
    why: skipped[n] || state[n].why,
    bestLap: state[n].best?.lap ?? null,
    history: state[n].laps.map((/** @type {any} */ l) => ({ lap: l.lap, score: l.score, failures: l.failures })),
    credit: state[n].laps.reduce((/** @type {Record<string, number>} */ acc, /** @type {any} */ l) => {
      for (const [w, c] of Object.entries(l.pass?.credit || {})) acc[w] = (acc[w] || 0) + Number(c);
      return acc;
    }, {}),
    // Beside the film's beats.json — work/ is shed on every re-cut.
    scriptsPath: state[n].laps.some((/** @type {any} */ l) => l.pass) ? `${walk.name}-${n}/scripts.md` : null,
  }));
  const report = {
    app: walk.name, laps: lap, stopped,
    cap: o.cap ? { used: o.cap.used, limit: o.cap.limit } : { used: 0, limit: 0 },
    films,
  };
  deps.writeFile(deps.mapPath(walk.name).replace(/\.map\.json$/, '.agent.md'), renderRun(report));
  const exitCode = films.some((f) => f.status === 'blocked') ? 1 : 0;
  return { ...report, exitCode };
}
