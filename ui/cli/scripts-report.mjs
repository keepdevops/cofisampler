// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What the writing team wrote, shown: one table per film and lap with every
 * writer's EDITED line per beat and the one chosen, plus what the checkers
 * struck — and the run's report across films. Markdown, so it reads in an
 * editor and on GitHub alike.
 */

/** @param {unknown} t */
const cell = (t) => String(t ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
/** @param {Record<string, number>} [credit] */
const creditLine = (credit = {}) => Object.entries(credit).sort((a, b) => b[1] - a[1])
  .map(([w, n]) => `${w} ${n}`).join(', ') || '—';

/**
 * @param {string} film @param {number} lap @param {any} pass
 * @param {{ tight?: number, echoes?: number }} [score]
 */
export function renderScripts(film, lap, pass, score = {}) {
  /** @type {string[]} */
  const writers = pass.scripts.map((/** @type {any} */ s) => s.writer);
  const struck = new Map(pass.struck.filter((/** @type {any} */ s) => s.field === 'narration')
    .map((/** @type {any} */ s) => [s.id, s.text]));
  const out = [`## ${film} — lap ${lap}`, '',
    `| beat | ${writers.join(' | ')} | chosen |`, `|---|${writers.map(() => '---').join('|')}|---|`];
  for (const b of pass.beats) {
    const lines = pass.scripts.map((/** @type {any} */ s) => s.edited.find((/** @type {any} */ x) => x.id === b.id)?.narration);
    const from = pass.scripts.find((/** @type {any} */ s, /** @type {number} */ i) => lines[i] === b.narration)?.writer ?? '—';
    const cells = lines.map((/** @type {any} */ t) => (t && struck.get(b.id) === t ? `~~${cell(t)}~~ ✗` : cell(t)));
    out.push(`| ${b.id} | ${cells.join(' | ')} | ${from} |`);
  }
  out.push('');
  for (const s of pass.struck) out.push(`Struck: ${s.id} ${s.field} — ${s.why}`);
  for (const u of pass.ungrounded) out.push(`Ungrounded (kept, no grounded alternative): ${u.id} ${u.field}`);
  for (const n of pass.notes) out.push(`Note: ${n}`);
  out.push(`Score: tight ${score.tight ?? 0} · echo ${score.echoes ?? 0}${pass.frozen ? ' · dialogue frozen' : ''}`);
  out.push(`Writer credit: ${creditLine(pass.credit)} · model calls ${pass.calls}`, '');
  return out.join('\n');
}

/** @param {any} r */
export function renderRun(r) {
  const out = [`# ${r.app} — films agent`, '',
    `Stopped: ${r.stopped} · laps ${r.laps} · narration calls ${r.cap.used}/${r.cap.limit}`, '',
    '| film | status | score | failed beats | writer credit | scripts |', '|---|---|---|---|---|---|'];
  for (const f of r.films) {
    const h = f.history;
    /** @param {string} k */
    const span = (k) => (h.length ? `${h[0][k]} → ${h[h.length - 1][k]}` : '—');
    const status = f.why ? `${f.status} — ${cell(f.why)}` : f.status;
    out.push(`| ${f.name} | ${status} | ${span('score')} | ${span('failures')} | ${creditLine(f.credit)} | ${f.scriptsPath ?? '—'} |`);
  }
  return `${out.join('\n')}\n`;
}
