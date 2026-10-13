// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Rows for the demo-score strip. Pure: the server already compared this run
 * to the profile's last-good baseline; this only decides how to say it.
 */

const DELTA_KEYS = [
  ['payoffs', 'payoffs'],
  ['captureFailures', 'missed'],
  ['screens', 'screens'],
  ['presses', 'presses'],
];

function signed(n) {
  if (n > 0) return `+${n}`;
  return String(n);
}

/** Lower captureFailures is better; everything else, higher is better. */
function deltaClass(key, n) {
  if (n === 0) return 'muted';
  const better = key === 'captureFailures' ? n < 0 : n > 0;
  return better ? 'good' : 'bad';
}

function misses(run) {
  const ids = run.failures || [];
  if (ids.length) return ids.join(', ');
  return String(run.evidence?.captureFailures ?? 0);
}

export function formatScore(view) {
  const run = view?.run;
  if (!run) return [];
  const rows = [];
  const pass = !!run.pass;
  rows.push({
    k: 'demo',
    v: `${pass ? 'pass' : 'fail'} ${run.score}`,
    cls: pass ? 'good' : 'bad',
  });

  if (view.role === 'first') {
    rows.push({ k: 'baseline', v: 'first run — saved as baseline', cls: 'muted' });
  } else if (view.role === 'unsaved') {
    rows.push({ k: 'baseline', v: 'not stored yet — run Make video or Walk', cls: 'warn' });
  }

  const vs = view.vs;
  for (const [field, label] of DELTA_KEYS) {
    const now = field === 'captureFailures' ? misses(run) : String(run.evidence?.[field] ?? 0);
    if (!vs) {
      rows.push({ k: label, v: now, cls: field === 'captureFailures' && run.evidence?.captureFailures ? 'bad' : null });
      continue;
    }
    const d = vs[field] ?? 0;
    rows.push({
      k: label,
      v: d === 0 ? `${now} · baseline` : `${now} (${signed(d)})`,
      cls: deltaClass(field, d),
    });
  }
  return rows;
}
