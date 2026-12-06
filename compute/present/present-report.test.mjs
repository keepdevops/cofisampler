// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What a take says about itself afterwards.
 *
 * Both failures this covers are silent ones: a take aligned by the wall clock
 * plays perfectly and is half a second out of step with every caption built from
 * it, and a take cut short by a recording that ended first simply has no last
 * words. Neither is visible in the mp4, so both have to be said here.
 *
 *   node --test compute/present/present-report.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { takeEstimate, takeReport, writeTakeReport, summarise } from './present-report.mjs';

const CAM = { index: 0, name: 'FaceTime HD Camera' };
const MIC = { index: 1, name: 'MacBook Pro Microphone' };
const BEEP = { source: 'beep', at: 2.31, drift: 0.04 };
const CLOCK = { source: 'estimate', at: 2.0, drift: 0 };

/** Collect the log a call emits. */
function logged(fn) {
  const lines = [];
  fn((m) => lines.push(m));
  return lines.join('\n');
}

// ── the estimate handed to the beep search ──────────────────────────────────

test('the estimate is the gap between the recorder starting and playback starting', () => {
  assert.equal(takeEstimate(11_500, 10_000), 1.5);
});

test('a start that precedes the recorder clamps to zero — there is no lead-in before the file', () => {
  // Clock skew or a restart replaying an older timestamp must not produce a
  // negative seek, which ffmpeg reads as "from the end".
  assert.equal(takeEstimate(9_000, 10_000), 0);
});

// ── the record on disk ──────────────────────────────────────────────────────

test('the report names the devices, so a bad take can be traced to what recorded it', () => {
  const r = takeReport({
    out: '/p/me.mp4', duration: 36.1, attempts: 2, sync: BEEP,
    cam: CAM, mic: MIC, check: null, at: 1234,
  });
  assert.equal(r.camera.name, 'FaceTime HD Camera');
  assert.equal(r.mic.index, 1);
  assert.equal(r.attempts, 2);
  assert.equal(r.sync.source, 'beep');
  assert.equal(r.at, 1234);
});

test('no pre-flight is recorded as null rather than as a check that passed', () => {
  const r = takeReport({
    out: '/p/me.mp4', duration: 1, attempts: 1, sync: BEEP,
    cam: CAM, mic: MIC, check: null, at: 0,
  });
  assert.equal(r.check, null);
});

test('a pre-flight is carried into the report with its level and verdict', () => {
  const r = takeReport({
    out: '/p/me.mp4', duration: 1, attempts: 1, sync: BEEP, cam: CAM, mic: MIC, at: 0,
    check: { level: -22.5, framePath: '/w/preflight.jpg', verdict: { level: 'ok', message: 'fine' } },
  });
  assert.equal(r.check.level, -22.5);
  assert.equal(r.check.verdict.level, 'ok');
});

test('the report is written as JSON the web panel can read back', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cofisample-report-'));
  const path = join(dir, 'present.json');
  assert.equal(writeTakeReport(path, { out: '/p/me.mp4', duration: 36.1 }), true);
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).duration, 36.1);
  rmSync(dir, { recursive: true, force: true });
});

test('an unwritable report is logged and survived — the take is already on disk', () => {
  // Losing the note about a good performance is not worth throwing the
  // performance away.
  let ok = true;
  const out = logged((log) => {
    ok = writeTakeReport('/nope/nowhere/present.json', { a: 1 }, log);
  });
  assert.equal(ok, false);
  assert.match(out, /could not write/);
});

// ── the summary ─────────────────────────────────────────────────────────────

test('a clean take reports its length and says nothing alarming', () => {
  const out = logged((log) => summarise({
    out: '/p/me.mp4', got: 36.10, wanted: 36.25, sync: BEEP, attempts: 1, log,
  }));
  assert.match(out, /36\.10s, aligned by beep/);
  assert.equal(/⚠/.test(out), false);
  assert.match(out, /cofisample narrate/);
});

test('a take that needed retries says which one was kept', () => {
  const out = logged((log) => summarise({
    out: '/p/me.mp4', got: 36.1, wanted: 36.25, sync: BEEP, attempts: 3, log,
  }));
  assert.match(out, /take 3/);
});

test('a short take is called out — ffmpeg stopping early is not an error it reports', () => {
  const out = logged((log) => summarise({
    out: '/p/me.mp4', got: 34.75, wanted: 36.25, sync: BEEP, attempts: 1, log,
  }));
  assert.match(out, /⚠ the take is 1\.50s shorter/);
  assert.match(out, /last words are missing/);
});

test('a fraction of a second short is not worth a warning', () => {
  const out = logged((log) => summarise({
    out: '/p/me.mp4', got: 36.15, wanted: 36.25, sync: BEEP, attempts: 1, log,
  }));
  assert.equal(/shorter than the video/.test(out), false);
});

test('a take aligned by the wall clock warns — captions built from it may be ~0.5s out', () => {
  const out = logged((log) => summarise({
    out: '/p/me.mp4', got: 36.2, wanted: 36.25, sync: CLOCK, attempts: 1, log,
  }));
  assert.match(out, /aligned by the wall clock/);
});
