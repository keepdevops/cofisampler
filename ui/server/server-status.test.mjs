// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What the web UI is told about a profile.
 *
 * Everything here reads files that another process is writing, which is why the
 * rule under test is mostly about absence: a stage that has not run, a report
 * caught half-written, a take whose file was moved afterwards. Each of those has
 * to arrive as a distinct answer, because "no narration yet" and "narration.json
 * is corrupt" call for completely different things from whoever is looking.
 *
 *   node --test ui/server/server-status.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { statusFor } from './server-status.mjs';

/** A profile directory holding whatever reports a test needs. */
function profile(reports = {}, files = []) {
  const dir = mkdtempSync(join(tmpdir(), 'cofisample-status-'));
  mkdirSync(join(dir, 'work'), { recursive: true });
  mkdirSync(join(dir, 'dist'), { recursive: true });
  for (const [name, body] of Object.entries(reports)) {
    writeFileSync(join(dir, 'work', name),
      typeof body === 'string' ? body : JSON.stringify(body));
  }
  for (const f of files) {
    mkdirSync(join(dir, f.split('/').slice(0, -1).join('/')), { recursive: true });
    writeFileSync(join(dir, f), 'x');
  }
  return { dir, clean: () => rmSync(dir, { recursive: true, force: true }) };
}

// ── an empty profile ────────────────────────────────────────────────────────

test('a profile that has run nothing reports absence, not zeroes', () => {
  const p = profile();
  const s = statusFor(p.dir);
  // null and 0 are different answers: "no take" versus "a take of no length".
  assert.equal(s.timeline, null);
  assert.equal(s.score, null);
  assert.equal(s.narration, null);
  assert.equal(s.present, null);
  assert.equal(s.preflight, null);
  assert.equal(Object.values(s.files).every((v) => v === false), true);
  p.clean();
});

test('a directory that does not exist is answered rather than thrown at', () => {
  // The browser can ask about a profile that has just been moved or deleted.
  const s = statusFor(join(tmpdir(), 'cofisample-nope-does-not-exist'));
  assert.equal(s.timeline, null);
  assert.equal(s.files.mp4, false);
});

// ── unreadable reports ──────────────────────────────────────────────────────

test('a half-written report reads as absent instead of taking out the status route', () => {
  // A status call can land in the middle of a stage writing its file.
  const p = profile({ 'present.json': '{"out": "/p/me.mp4"' });
  assert.doesNotThrow(() => statusFor(p.dir));
  assert.equal(statusFor(p.dir).present, null);
  p.clean();
});

test('one corrupt report does not hide the others', () => {
  const p = profile({
    'timeline.json': 'not json at all',
    'narration.json': { provider: 'kokoro', voice: 'am_michael', cues: [1, 2] },
  });
  const s = statusFor(p.dir);
  assert.equal(s.timeline, null);
  assert.equal(s.narration.provider, 'kokoro');
  p.clean();
});

// ── the timeline ────────────────────────────────────────────────────────────

test('the timeline reduces to the numbers the status row shows', () => {
  const p = profile({
    'timeline.json': {
      beats: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      duration: 36.25,
      degapped: true,
      gaps: [{ from: 1, to: 3 }, { from: 10, to: 14.5 }],
      failures: [{ id: 'b', why: 'selector never appeared' }],
    },
  });
  const s = statusFor(p.dir).timeline;
  assert.equal(s.beats, 3);
  assert.equal(s.duration, 36.25);
  assert.equal(s.degapped, true);
  assert.equal(s.gaps, 2);
  assert.equal(s.deadAir, 6.5);
  assert.deepEqual(s.failures, ['b']);
  p.clean();
});

test('degapped is the flag itself, not any truthy leftover', () => {
  // 'yes' or 1 in an older report must not read as a cut that already happened —
  // degapping twice re-times every beat onto a timeline it no longer matches.
  const p = profile({ 'timeline.json': { beats: [], degapped: 'yes' } });
  assert.equal(statusFor(p.dir).timeline.degapped, false);
  p.clean();
});

test('a timeline with no gaps has no dead air, rather than NaN', () => {
  const p = profile({ 'timeline.json': { beats: [{ id: 'a' }] } });
  const s = statusFor(p.dir).timeline;
  assert.equal(s.deadAir, 0);
  assert.equal(s.gaps, 0);
  p.clean();
});

test('the status payload carries this-run vs the last-good baseline', () => {
  const p = profile({
    'timeline.json': {
      beats: [
        { id: 'a', chapter: 'Home', action: 'click' },
        { id: 'b', chapter: 'Run', action: 'click' },
      ],
      failures: [],
    },
  });
  const s = statusFor(p.dir);
  assert.equal(s.score.run.kind, 'build');
  assert.equal(s.score.run.evidence.captureFailures, 0);
  assert.equal(s.score.run.evidence.screens, 2);
  assert.equal('payoffs' in s.score.run.evidence, false);
  assert.equal(s.score.role, 'unsaved');
  p.clean();
});

// ── the narration take ──────────────────────────────────────────────────────

test('the take reports how it was aligned — the fact that exists nowhere else', () => {
  const p = profile({
    'present.json': {
      at: 1, out: '/gone/me.mp4', duration: 36.1, attempts: 2,
      sync: { source: 'estimate', at: 2.0, drift: 0.4 },
      camera: { name: 'FaceTime HD Camera' }, mic: { name: 'MacBook Pro Microphone' },
    },
  });
  const s = statusFor(p.dir).present;
  // Half a second out is invisible in the mp4 and gone from the log; every
  // caption built from the take inherits it.
  assert.equal(s.sync, 'estimate');
  assert.equal(s.drift, 0.4);
  assert.equal(s.attempts, 2);
  assert.equal(s.mic, 'MacBook Pro Microphone');
  p.clean();
});

test('a take whose file has since been moved is reported as missing', () => {
  // The report existing only means a take was made once.
  const p = profile({ 'present.json': { out: '/gone/me.mp4', duration: 36.1 } });
  assert.equal(statusFor(p.dir).present.exists, false);
  p.clean();
});

test('a take whose file is still there is reported as present', () => {
  const p = profile({}, ['capture/presenter.mp4']);
  writeFileSync(join(p.dir, 'work', 'present.json'), JSON.stringify({
    out: join(p.dir, 'capture', 'presenter.mp4'), duration: 36.1,
  }));
  assert.equal(statusFor(p.dir).present.exists, true);
  p.clean();
});

test('a report with no out path says unknown rather than claiming the take is gone', () => {
  const p = profile({ 'present.json': { duration: 36.1 } });
  assert.equal(statusFor(p.dir).present.exists, null);
  p.clean();
});

// ── the pre-flight ──────────────────────────────────────────────────────────

test('the checked frame is inlined, so no route has to serve paths out of work/', () => {
  const p = profile({
    'preflight.json': { frame: 'preflight.jpg', verdict: { level: 'ok', message: 'fine' } },
    'preflight.jpg': 'JPEGBYTES',
  });
  const s = statusFor(p.dir).preflight;
  assert.match(s.frame, /^data:image\/jpeg;base64,/);
  assert.equal(Buffer.from(s.frame.split(',')[1], 'base64').toString(), 'JPEGBYTES');
  p.clean();
});

test('a report naming a frame that is not there still carries the level', () => {
  // Losing the picture should not cost the reading — the level is the half that
  // can refuse a take.
  const p = profile({
    'preflight.json': {
      frame: 'preflight.jpg', level: { max: -22.5 },
      verdict: { level: 'ok', message: 'fine' },
    },
  });
  const s = statusFor(p.dir).preflight;
  assert.equal(s.frame, null);
  assert.equal(s.level.max, -22.5);
  assert.equal(s.verdict.level, 'ok');
  p.clean();
});

test('a frame path that tries to leave work/ is refused, not inlined', () => {
  // This route turns a path named in a file into bytes in an HTTP response.
  const p = profile({
    'preflight.json': { frame: '../../../../etc/passwd', verdict: { level: 'ok' } },
  });
  assert.equal(statusFor(p.dir).preflight.frame, null);
  p.clean();
});

test('a check with no frame at all is a null frame, not a broken image', () => {
  const p = profile({ 'preflight.json': { verdict: { level: 'silent', message: 'nothing' } } });
  const s = statusFor(p.dir).preflight;
  assert.equal(s.frame, null);
  assert.equal(s.verdict.level, 'silent');
  p.clean();
});

// ── what is on disk ─────────────────────────────────────────────────────────

test('each artefact is reported on its own, never inferred from another', () => {
  // `render --no-audio` leaves the narration track on disk beside a deliberately
  // silent encode, and subtitles are written even when the audio is not wanted.
  const p = profile({}, ['dist/hero.mp4', 'work/narration.m4a', 'dist/hero.vtt']);
  const f = statusFor(p.dir).files;
  assert.equal(f.mp4, true);
  assert.equal(f.narration, true);
  assert.equal(f.vtt, true);
  assert.equal(f.webm, false);
  assert.equal(f.srt, false);
  assert.equal(f.manifest, false);
  p.clean();
});

test('the optional AV1 cut and the manifest are reported, not assumed', () => {
  const p = profile({}, ['dist/hero.webm', 'dist/manifest.json']);
  const f = statusFor(p.dir).files;
  assert.equal(f.webm, true);
  assert.equal(f.manifest, true);
  // libsvtav1 is not everywhere; a viewer needs to know which encodes exist
  // rather than assuming webm is the smallest on offer.
  assert.equal(f.av1, false);
  p.clean();
});
