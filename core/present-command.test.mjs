/**
 * `cofisample present` from the command line's side: three modes, and the paths a
 * take lands on.
 *
 * Nothing here touches a camera — the point is the routing and the defaults.
 * Both are quietly expensive to get wrong: a take that never reaches
 * presenter.source is a performance overlay never finds, and --check that
 * records anyway asks someone to perform for a test.
 *
 *   node --test core/present-command.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { cameraSize, presentCommand, stampClipPath } from './present-command.mjs';

const PROFILE = {
  dir: '/p/demo',
  dist: '/p/demo/dist',
  presenter: { source: '/p/demo/capture/presenter.mp4' },
};

const DEVICES = {
  video: [{ index: 0, name: 'FaceTime HD Camera' }, { index: 1, name: 'Capture screen 0' }],
  audio: [{ index: 0, name: 'MacBook Pro Microphone' }],
};

/** Run the command with every hardware-touching dependency stood in for. */
async function run(flags, { verdict = 'ok', profile = PROFILE } = {}) {
  const calls = { present: [], check: [], devices: 0 };
  const lines = [];
  await presentCommand({
    profile, flags, work: '/p/demo/work', log: (m) => lines.push(m),
    deps: {
      runPresent: async (o) => { calls.present.push(o); return { out: o.out }; },
      listDevices: () => { calls.devices++; return DEVICES; },
      resolveDevices: (camera, mic) => ({
        cam: { index: camera ?? 0, name: 'cam' },
        mic: { index: mic ?? 0, name: 'mic' },
      }),
      runCheck: (cam, mic, o) => {
        calls.check.push({ cam, mic, opts: o });
        return { level: -20, verdict: { level: verdict, message: `level is ${verdict}` } };
      },
    },
  });
  return { calls, out: lines.join('\n'), take: calls.present[0] };
}

// ── --camera-size ───────────────────────────────────────────────────────────

test('a camera size parses to numbers, not to the string it was written as', () => {
  assert.deepEqual(cameraSize({ 'camera-size': '1920x1080' }), { width: 1920, height: 1080 });
});

test('no camera size is undefined, so the recorder keeps its own default', () => {
  assert.equal(cameraSize({}), undefined);
});

test('a malformed camera size is refused rather than silently ignored', () => {
  // Ignoring it would record 1280x720 while the presenter believed they had
  // asked for 1080p, and the take is not repeatable after the fact.
  for (const raw of ['1920', '1920*1080', 'big', '1920x', 'x1080']) {
    assert.throws(() => cameraSize({ 'camera-size': raw }), /wants WxH/, `accepted "${raw}"`);
  }
});

// ── --devices ───────────────────────────────────────────────────────────────

test('--devices lists both kinds with the indices the other flags take', async () => {
  const { out } = await run({ devices: true });
  assert.match(out, /video:\n {2}\[0\] FaceTime HD Camera/);
  assert.match(out, /audio:\n {2}\[0\] MacBook Pro Microphone/);
});

test('--devices records nothing and checks nothing', async () => {
  const { calls } = await run({ devices: true });
  assert.equal(calls.present.length, 0);
  assert.equal(calls.check.length, 0);
});

// ── --check ─────────────────────────────────────────────────────────────────

test('--check samples the devices and stops, without asking anyone to perform', async () => {
  const { calls, out } = await run({ check: true });
  assert.equal(calls.check.length, 1);
  assert.equal(calls.present.length, 0);
  assert.match(out, /ready to record/);
});

test('--check writes the frame and report the web panel renders', async () => {
  const { calls } = await run({ check: true });
  assert.equal(calls.check[0].opts.framePath, join('/p/demo/work', 'preflight.jpg'));
  assert.equal(calls.check[0].opts.reportPath, join('/p/demo/work', 'preflight.json'));
});

test('a dead microphone fails --check, so a script treats it as the failure it is', async () => {
  await assert.rejects(run({ check: true }, { verdict: 'silent' }), /level is silent/);
});

test('the failing check still left its evidence behind before throwing', async () => {
  // A check that fails without writing the frame and the level tells you
  // nothing about what to fix.
  const calls = [];
  await assert.rejects(presentCommand({
    profile: PROFILE, flags: { check: true }, work: '/w', log: () => {},
    deps: {
      resolveDevices: () => ({ cam: { index: 0 }, mic: { index: 0 } }),
      runCheck: (cam, mic, o) => {
        calls.push(o);
        return { level: -91, verdict: { level: 'silent', message: 'heard nothing' } };
      },
    },
  }));
  assert.equal(calls[0].reportPath, join('/w', 'preflight.json'));
});

test('a quiet input warns and still declares itself ready — only a dead one fails', async () => {
  const { out } = await run({ check: true }, { verdict: 'quiet' });
  assert.match(out, /⚠ level is quiet/);
  assert.match(out, /ready to record/);
});

test('--check samples at the size that was asked for', async () => {
  const { calls } = await run({ check: true, 'camera-size': '1920x1080' });
  assert.equal(calls.check[0].opts.width, 1920);
  assert.equal(calls.check[0].opts.height, 1080);
});

// ── recording: where the take comes from and goes ───────────────────────────

test('the take is recorded against the profile\'s finished cut', async () => {
  const { take } = await run({});
  assert.equal(take.video, join('/p/demo/dist', 'hero.mp4'));
});

test('a stamped clip name is the stem, the local date, then the time', () => {
  // Local Date(y, m, d, h, min, s) so the test is not timezone-dependent.
  const now = new Date(2026, 7, 19, 9, 13, 5);
  assert.equal(
    stampClipPath('/p/demo/capture/presenter.mp4', now),
    join('/p/demo/capture', 'presenter-2026-08-19-091305.mp4'));
});

test('the take lands on a unique stamped path, not the same file as the last take', async () => {
  const { take } = await run({});
  assert.match(take.out, /presenter-\d{4}-\d{2}-\d{2}-\d{6}\.mp4$/);
  assert.equal(take.latest, '/p/demo/capture/presenter.mp4');
});

test('a profile with no presenter source stamps a file in its capture directory', async () => {
  const { take } = await run({}, { profile: { ...PROFILE, presenter: {} } });
  assert.match(take.out, /[/\\]capture[/\\]presenter-\d{4}-\d{2}-\d{2}-\d{6}\.mp4$/);
  assert.equal(take.latest, join('/p/demo', 'capture', 'presenter.mp4'));
});

test('the stamped take is also copied to presenter.source, where overlay already looks', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cofisample-present-'));
  const capture = join(dir, 'capture');
  mkdirSync(capture);
  const canonical = join(capture, 'presenter.mp4');
  try {
    await presentCommand({
      profile: { dir, dist: join(dir, 'dist'), presenter: { source: canonical } },
      flags: {}, work: join(dir, 'work'), log: () => {},
      deps: {
        runPresent: async (o) => {
          writeFileSync(o.out, 'take-bytes');
          return { out: o.out };
        },
      },
    });
    assert.equal(readFileSync(canonical, 'utf8'), 'take-bytes');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--video and --out override both ends', async () => {
  const { take } = await run({ video: '/elsewhere/cut.mp4', out: '/elsewhere/me.mp4' });
  assert.match(take.video, /cut\.mp4$/);
  assert.match(take.out, /me\.mp4$/);
});

test('--dist moves the cut without moving the take', async () => {
  const { take } = await run({ dist: '/other/dist' });
  assert.match(take.video, /hero\.mp4$/);
  assert.match(take.video, /other[/\\]dist/);
  assert.match(take.out, /presenter-\d{4}-\d{2}-\d{2}-\d{6}\.mp4$/);
});

// ── recording: the flags that reach the take ────────────────────────────────

test('the pre-flight is on by default', async () => {
  const { take } = await run({});
  assert.equal(take.check, true);
});

test('--no-check turns the pre-flight off, and nothing else', async () => {
  const { take } = await run({ 'no-check': true });
  assert.equal(take.check, false);
  assert.equal(take.report, join('/p/demo/work', 'present.json'));
});

test('the countdown, the retries and the camera size are passed through', async () => {
  const { take } = await run({ countdown: 5, takes: 5, 'camera-size': '1920x1080' });
  assert.equal(take.countdown, 5);
  assert.equal(take.takes, 5);
  assert.equal(take.width, 1920);
  assert.equal(take.height, 1080);
});

test('--no-prompter records with an empty prompter rather than none at all', async () => {
  // An empty cue list is a page with no prompter; undefined would be the
  // page's own default, which is not the same decision.
  const { take } = await run({ 'no-prompter': true });
  assert.deepEqual(take.prompter, []);
});

test('without a readable timeline the prompter is empty, and the take still runs', async () => {
  // /p/demo/work does not exist. A prompter is an aid; refusing to record
  // because one could not be built would be the worse trade.
  const { take, calls } = await run({});
  assert.deepEqual(take.prompter, []);
  assert.equal(calls.present.length, 1);
});
