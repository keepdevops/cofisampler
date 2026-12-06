// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitToTarget } from './fit.mjs';
import { HOLD_CEILING, HOLD_FLOOR } from './duration.mjs';

// `pacing.maxHold` — how long fit may stretch a hold. At the fixed 3.5s a beat
// had room for about nine spoken words, and three voice briefs (dry, punchy,
// feature → benefit) all came back as one-clause actions: "Launch the swarm to
// start processing." A sales pitch says what a step does AND what it gets you,
// which needs fifteen words or more. Longer holds are a choice about the
// video's pace, so they belong to the profile; the 3.5s default is unchanged.

const beats = Array.from({ length: 8 }, (_, i) => ({
  id: `b${i}`, action: i % 2 ? 'hold' : 'click', selector: `#b${i}`, hold: 2.5, caption: 'x',
}));
const longest = (out) => Math.max(...out.beats.map((b) => Number(b.hold)));

// ── refusals ────────────────────────────────────────────────────────────────

test('a ceiling below the floor is refused, naming both', () => {
  assert.throws(() => fitToTarget({ beats, pacing: { maxHold: 1 }, target: 60 }),
    new RegExp(`maxHold.*${HOLD_FLOOR}`));
});

test('a ceiling past 15s is refused — a held frame that long is not a beat', () => {
  assert.throws(() => fitToTarget({ beats, pacing: { maxHold: 30 }, target: 60 }), /maxHold.*15/);
});

test('a ceiling that is not a number is refused, not ignored', () => {
  assert.throws(() => fitToTarget({ beats, pacing: { maxHold: 'long' }, target: 60 }), /maxHold/);
});

// ── the arithmetic ──────────────────────────────────────────────────────────

test('with no maxHold the ceiling is the measured default', () => {
  const out = fitToTarget({ beats, pacing: {}, target: 120 });
  assert.equal(longest(out), HOLD_CEILING);
});

test('a longer ceiling lets fit stretch holds further toward a long target', () => {
  const out = fitToTarget({ beats, pacing: { maxHold: 7 }, target: 120 });
  assert.ok(longest(out) > HOLD_CEILING, `stretched past ${HOLD_CEILING}s`);
  assert.ok(longest(out) <= 7, 'never past the ceiling asked for');
});

test('the "still short" note names the ceiling actually in force', () => {
  const out = fitToTarget({ beats, pacing: { maxHold: 5 }, target: 600 });
  assert.ok(out.notes.some((n) => /at its 5s ceiling/.test(n)), out.notes.join('\n'));
});

// ── getting it into a profile ───────────────────────────────────────────────

test('tour accepts --max-hold', async () => {
  // args.mjs keeps values as strings, as for --max-screens; tour-command
  // converts, and holdCeiling refuses anything that is not a finite number.
  const { parseArgs } = await import('../../ui/cli/args.mjs');
  const out = parseArgs(['node', 'cli.mjs', 'tour', '--url', 'http://localhost:3000', '--max-hold', '6.5']);
  assert.equal(out.flags['max-hold'], '6.5');
  assert.throws(() => fitToTarget({ beats, pacing: { maxHold: Number('six') }, target: 60 }), /maxHold/);
});

test('the scaffold writes maxHold into beats.json pacing, so a later fit keeps it', async () => {
  const { mkdtempSync, readFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { scaffoldProfile } = await import('../../data/scaffold.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'maxhold-'));
  try {
    scaffoldProfile({ dir, name: 'p', pacing: { maxHold: 6.5 },
      probe: { url: 'http://localhost:3000', ready: '#root', title: 'App', copy: { title: 'App', nav: [] },
        buttons: [{ selector: 'button.go', text: 'Go now', tag: 'button' }] } });
    const spec = JSON.parse(readFileSync(join(dir, 'beats.json'), 'utf8'));
    assert.equal(spec.pacing.maxHold, 6.5);
    assert.equal(spec.pacing.settle, 0.45, 'the rest of pacing is untouched');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('doctor knows pacing.maxHold — no "does nothing" warning', async () => {
  const { validateBeats } = await import('../../data/beats-validate.mjs');
  const { warnings } = validateBeats({ video: { url: 'http://x' }, pacing: { maxHold: 6 },
    beats: [{ id: 'a', action: 'hold', hold: 3 }] });
  assert.deepEqual(warnings.filter((w) => /maxHold/.test(w)), []);
});
