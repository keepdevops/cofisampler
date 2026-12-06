// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Demo score persistence: last run vs a profile-scoped last-good baseline.
 *
 *   node --test data/score-record.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scoreLap } from '../compute/agent/agent-score.mjs';
import {
  BASELINE_NAME, LAST_NAME,
  passOf, recordFromEvidence, recordFromTimeline,
  compare, shouldReplace,   rememberScore, rememberFromWork, viewScore,
} from './score-record.mjs';

function profile() {
  const dir = mkdtempSync(join(tmpdir(), 'cofisample-score-'));
  mkdirSync(join(dir, 'work'), { recursive: true });
  return { dir, clean: () => rmSync(dir, { recursive: true, force: true }) };
}

const agentOk = { screens: 4, presses: 2, payoffs: 1, captureFailures: 0 };

function agentRec(extra = {}) {
  return recordFromEvidence({ ...agentOk, ...extra.evidence }, {
    kind: 'agent',
    failures: extra.failures || [],
  });
}

// ── pass ────────────────────────────────────────────────────────────────────

test('an agent pass is a clean take that reached a payoff', () => {
  assert.equal(passOf(agentOk, 'agent'), true);
  assert.equal(passOf({ ...agentOk, payoffs: 0 }, 'agent'), false);
  assert.equal(passOf({ ...agentOk, captureFailures: 1 }, 'agent'), false);
});

test('a scripted build pass is a clean take — payoffs are not invented', () => {
  assert.equal(passOf({ screens: 3, presses: 5, captureFailures: 0 }, 'build'), true);
  assert.equal(passOf({ screens: 3, presses: 5, captureFailures: 1 }, 'build'), false);
  const rec = recordFromTimeline({
    beats: [
      { id: 'a', chapter: 'Home', action: 'hold' },
      { id: 'b', chapter: 'Home', action: 'click' },
      { id: 'c', chapter: 'Run', action: 'click' },
    ],
    failures: [],
  });
  assert.equal(rec.kind, 'build');
  assert.equal('payoffs' in rec.evidence, false);
  assert.equal(rec.evidence.screens, 2);
  assert.equal(rec.evidence.presses, 2);
  assert.equal(rec.evidence.captureFailures, 0);
  assert.equal(rec.pass, true);
});

test('timeline failures become captureFailures and stay named', () => {
  const rec = recordFromTimeline({
    beats: [{ id: 'a', chapter: 'Home', action: 'click' }],
    failures: [{ id: 'a', why: 'gone' }],
  });
  assert.equal(rec.evidence.captureFailures, 1);
  assert.deepEqual(rec.failures, ['a']);
  assert.equal(rec.pass, false);
});

test('an agent record keeps scoreLap arithmetic', () => {
  const rec = agentRec();
  assert.equal(rec.kind, 'agent');
  assert.equal(rec.pass, true);
  assert.equal(rec.score, scoreLap(agentOk).score);
  assert.ok(rec.breakdown.some((b) => b.what === 'payoffs'));
});

// ── compare ─────────────────────────────────────────────────────────────────

test('compare is this-run minus baseline on the fields the UI shows', () => {
  const a = agentRec();
  const b = agentRec({
    evidence: { screens: 3, presses: 4, payoffs: 0, captureFailures: 2 },
    failures: ['x', 'y'],
  });
  assert.deepEqual(compare(a, b), {
    payoffs: 1,
    captureFailures: -2,
    screens: 1,
    presses: -2,
    failures: -2,
  });
});

test('a missing count on one side compares as zero, not NaN', () => {
  const build = recordFromTimeline({
    beats: [{ id: 'a', chapter: 'Home', action: 'click' }],
    failures: [],
  });
  const agent = agentRec();
  const vs = compare(build, agent);
  assert.equal(vs.payoffs, -1);
  assert.equal(Number.isFinite(vs.payoffs), true);
});

// ── last-good ───────────────────────────────────────────────────────────────

test('the first run is stored as the baseline even when it failed', () => {
  const p = profile();
  const rec = agentRec({ evidence: { captureFailures: 1, payoffs: 0 }, failures: ['a'] });
  const out = rememberScore(p.dir, rec);
  assert.equal(out.role, 'first');
  assert.equal(out.updatedBaseline, true);
  assert.equal(out.vs, null);
  assert.equal(existsSync(join(p.dir, BASELINE_NAME)), true);
  assert.equal(existsSync(join(p.dir, LAST_NAME)), true);
  assert.equal(JSON.parse(readFileSync(join(p.dir, BASELINE_NAME), 'utf8')).pass, false);
  p.clean();
});

test('a worse take does not overwrite a better baseline', () => {
  const p = profile();
  rememberScore(p.dir, agentRec());
  const worse = agentRec({
    evidence: { screens: 1, presses: 0, payoffs: 0, captureFailures: 2 },
    failures: ['a', 'b'],
  });
  const out = rememberScore(p.dir, worse);
  assert.equal(out.role, 'compared');
  assert.equal(out.updatedBaseline, false);
  assert.equal(shouldReplace(worse, out.baseline), false);
  assert.equal(JSON.parse(readFileSync(join(p.dir, BASELINE_NAME), 'utf8')).score,
    agentRec().score);
  assert.equal(out.vs.captureFailures, 2);
  assert.equal(out.vs.payoffs, -1);
  p.clean();
});

test('a later pass replaces a failing first-run baseline', () => {
  const p = profile();
  rememberScore(p.dir, agentRec({
    evidence: { captureFailures: 1, payoffs: 0, screens: 1, presses: 0 },
    failures: ['a'],
  }));
  const ok = agentRec();
  const out = rememberScore(p.dir, ok);
  assert.equal(out.updatedBaseline, true);
  assert.equal(out.baseline.pass, true);
  assert.equal(out.baseline.score, ok.score);
  p.clean();
});

test('a later pass replaces a passing baseline only when the score is higher', () => {
  const p = profile();
  rememberScore(p.dir, agentRec());
  const same = agentRec();
  assert.equal(rememberScore(p.dir, same).updatedBaseline, false);
  const better = agentRec({ evidence: { screens: 9 } });
  assert.equal(rememberScore(p.dir, better).updatedBaseline, true);
  p.clean();
});

test('a clean scripted build does not replace an agent baseline that scored a payoff', () => {
  const p = profile();
  rememberScore(p.dir, agentRec());
  const build = recordFromTimeline({
    beats: [
      { id: 'a', chapter: 'Home', action: 'click' },
      { id: 'b', chapter: 'Run', action: 'click' },
    ],
    failures: [],
  });
  const out = rememberScore(p.dir, build);
  assert.equal(build.pass, true);
  assert.equal(out.updatedBaseline, false);
  assert.equal(out.baseline.kind, 'agent');
  p.clean();
});

// ── view for the UI ─────────────────────────────────────────────────────────

test('viewScore prefers the last written run over a synthesized timeline', () => {
  const p = profile();
  rememberScore(p.dir, agentRec());
  writeFileSync(join(p.dir, 'work', 'timeline.json'), JSON.stringify({
    beats: [{ id: 'z', chapter: 'Other', action: 'hold' }],
    failures: [{ id: 'z' }],
  }));
  const v = viewScore(p.dir);
  assert.equal(v.run.kind, 'agent');
  assert.equal(v.run.pass, true);
  assert.equal(v.role, 'first');
  assert.equal(v.vs, null);
  p.clean();
});

test('with no last write, viewScore synthesizes a build score from the timeline', () => {
  const p = profile();
  writeFileSync(join(p.dir, 'work', 'timeline.json'), JSON.stringify({
    beats: [{ id: 'a', chapter: 'Home', action: 'click' }],
    failures: [],
  }));
  const v = viewScore(p.dir);
  assert.equal(v.run.kind, 'build');
  assert.equal(v.run.evidence.captureFailures, 0);
  assert.equal(v.role, 'unsaved');
  assert.equal(v.baseline, null);
  p.clean();
});

test('rememberFromWork scores the capture the pipeline just wrote', () => {
  const p = profile();
  writeFileSync(join(p.dir, 'work', 'timeline.json'), JSON.stringify({
    beats: [{ id: 'a', chapter: 'Home', action: 'click' }],
    failures: [],
  }));
  const out = rememberFromWork(p.dir);
  assert.equal(out.role, 'first');
  assert.equal(out.run.kind, 'build');
  assert.equal(existsSync(join(p.dir, BASELINE_NAME)), true);
  p.clean();
});

test('nothing recorded is null, not a zeroed score', () => {
  const p = profile();
  assert.equal(viewScore(p.dir), null);
  p.clean();
});
