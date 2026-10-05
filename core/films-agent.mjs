// @ts-check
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
import { scoreLap } from './agent-score.mjs';
import { initFilm, recordLap, recordBlocked, filmEvidence } from './film-state.mjs';
import { renderRun } from './scripts-report.mjs';
import { tightLines } from './word-budget.mjs';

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

  for (lap = 1; lap <= laps; lap += 1) {
    if (over()) { stopped = 'budget reached'; lap -= 1; break; }
    const open = names.filter((n) => state[n].status === 'open' && !skipped[n]);
    if (open.length === 0) { stopped = 'no film left open'; lap -= 1; break; }
    log(`▸ lap ${lap}: ${open.join(', ')}`);

    for (const film of open) {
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
      const out = await deps.cut({ ...walk, screens: picked.screens }, film, flags);
      const pass = await deps.write(out, film);
      if (pass) out.beats = pass.beats;
      const dir = await deps.save(out, film);
      const shot = await deps.capture(dir);
      if (!shot.ok) {
        state[film] = recordBlocked(state[film], shot.why || 'capture failed');
        log(`  ✗ ${film}: blocked — ${state[film].why}`);
        continue;
      }
      const ev = filmEvidence({
        timeline: shot.timeline, effects: shot.effects, dropped: out.dropped || 0,
        tight: tightLines(out.beats, out.pacing || {}).length, echoes: 0, seen: state[film].seen,
      });
      const prev = state[film].laps.at(-1);
      const { score, breakdown } = /** @type {{ score: number, breakdown: { what: string, points: number }[] }} */ (
        /** @type {unknown} */ (scoreLap(ev)));
      state[film] = recordLap(state[film], {
        lap, score, breakdown, failures: ev.captureFailures, out, pass, tight: ev.tight,
        chapters: [...new Set((shot.timeline?.beats || []).map((/** @type {any} */ b) => b.chapter).filter(Boolean))],
        dialogueClean: !pass || pass.frozen || (ev.tight === 0 && ev.echoes === 0),
        // Improved = fewer lines over budget than last lap (or the first lap).
        dialogueImproved: !prev || ev.tight < (prev.tight ?? Infinity),
      });
      const parts = breakdown.map((b) => `${b.points >= 0 ? '+' : ''}${b.points} ${b.what}`).join(', ');
      log(`  ${film}  lap ${lap}  ${score >= 0 ? '+' : ''}${score} (${parts})  ${state[film].status}`);
    }
    if (stopped === 'budget reached') break;
  }
  if (lap > laps) lap = laps;
  if (names.every((n) => state[n].status !== 'open' || skipped[n]) && !stopped.startsWith('budget')) {
    stopped = names.every((n) => state[n].status === 'finished' || skipped[n]) ? 'every film finished' : 'no film left open';
  }

  // Each film ends at its best version: a worse last lap is written back over.
  for (const n of names) {
    const s = state[n];
    if (s.best && s.laps.length && s.laps[s.laps.length - 1].lap !== s.best.lap) {
      log(`  · ${n}: lap ${s.laps.at(-1).lap} was worse than lap ${s.best.lap} — keeping lap ${s.best.lap}`);
      await deps.save(s.best.out, n);
    }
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
