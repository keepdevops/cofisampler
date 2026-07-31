/**
 * What the browser is allowed to turn into argv.
 *
 * This is a security boundary before it is a feature: the values here reach
 * `spawn`, so the test is as much about what is refused as about what is passed
 * through. It is also where the panel and the CLI are held to the same story —
 * a stage that accepts a flag it does nothing with is a UI promising a setting
 * it does not have.
 *
 *   node --test core/server-run.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STAGES, stageArgs } from './server-run.mjs';

const PRESENT = STAGES.present.opts;
const CHECK = STAGES.check.opts;

// ── devices ─────────────────────────────────────────────────────────────────

test('a camera and mic become their flags, by index or by name', () => {
  assert.deepEqual(stageArgs(PRESENT, { camera: '1', mic: 'MacBook' }),
    ['--camera', '1', '--mic', 'MacBook']);
});

test('nothing chosen is no flags — herocap picks its own defaults', () => {
  assert.deepEqual(stageArgs(PRESENT, {}), []);
  assert.deepEqual(stageArgs(PRESENT, { camera: '', mic: null }), []);
});

test('a value that could read as a flag is refused, never passed to spawn', () => {
  // "--camera --profile /etc" is the shape this exists to stop.
  assert.throws(() => stageArgs(PRESENT, { camera: '--profile' }), /device index or name/);
  assert.throws(() => stageArgs(PRESENT, { mic: '-rf' }), /device index or name/);
});

test('a non-string device is refused rather than coerced', () => {
  assert.throws(() => stageArgs(PRESENT, { camera: 1 }), /device index or name/);
  assert.throws(() => stageArgs(PRESENT, { camera: ['1'] }), /device index or name/);
});

// ── capture size ────────────────────────────────────────────────────────────

test('a capture size passes through in the form the CLI parses', () => {
  assert.deepEqual(stageArgs(PRESENT, { 'camera-size': '1920x1080' }),
    ['--camera-size', '1920x1080']);
});

test('a malformed capture size is refused, not silently dropped', () => {
  for (const v of ['1920', '1920*1080', 'huge', '99999x1080', '-1x-1']) {
    assert.throws(() => stageArgs(PRESENT, { 'camera-size': v }), /wants WxH/, `accepted "${v}"`);
  }
});

// ── countdown and retries ───────────────────────────────────────────────────

test('the countdown and the retry budget become numeric flags', () => {
  assert.deepEqual(stageArgs(PRESENT, { countdown: 5, takes: 2 }),
    ['--countdown', '5', '--takes', '2']);
});

test('a zero countdown reaches the CLI — it is a choice, not an empty field', () => {
  // The empty-value guard skips '' and null. A 0 that fell through it would be
  // read as "unset" and silently become the default 3.
  assert.deepEqual(stageArgs(PRESENT, { countdown: 0 }), ['--countdown', '0']);
});

test('a countdown outside the range is refused rather than clamped', () => {
  // Clamping would start a take under a setting nobody chose, and the value is
  // spent standing in front of a camera.
  assert.throws(() => stageArgs(PRESENT, { countdown: 300 }), /0–30/);
  assert.throws(() => stageArgs(PRESENT, { countdown: -1 }), /0–30/);
  assert.throws(() => stageArgs(PRESENT, { countdown: 2.5 }), /whole number/);
  assert.throws(() => stageArgs(PRESENT, { countdown: '5' }), /whole number/);
});

test('a retry budget outside the range is refused', () => {
  assert.throws(() => stageArgs(PRESENT, { takes: 0 }), /1–10/);
  assert.throws(() => stageArgs(PRESENT, { takes: 100 }), /1–10/);
});

// ── the boolean flags ───────────────────────────────────────────────────────

test('the boolean flags carry no value, and only appear when on', () => {
  assert.deepEqual(stageArgs(PRESENT, { 'no-prompter': true }), ['--no-prompter']);
  assert.deepEqual(stageArgs(PRESENT, { 'no-check': true }), ['--no-check']);
  assert.deepEqual(stageArgs(PRESENT, { 'no-check': false }), []);
});

test('a truthy string is not a boolean — "false" would have turned the check off', () => {
  assert.throws(() => stageArgs(PRESENT, { 'no-check': 'false' }), /true or false/);
  assert.throws(() => stageArgs(PRESENT, { 'no-check': 1 }), /true or false/);
});

// ── which stage takes what ──────────────────────────────────────────────────

test('the check takes the settings that change what it samples', () => {
  assert.deepEqual(stageArgs(CHECK, { camera: '0', 'camera-size': '1280x720' }),
    ['--camera', '0', '--camera-size', '1280x720']);
});

test('the check refuses take settings it would do nothing with', () => {
  // Accepting them would let the panel offer a countdown on a run that never
  // counts down.
  assert.throws(() => stageArgs(CHECK, { countdown: 5 }), /not an option for this stage/);
  assert.throws(() => stageArgs(CHECK, { takes: 2 }), /not an option for this stage/);
  assert.throws(() => stageArgs(CHECK, { 'no-check': true }), /not an option for this stage/);
});

test('a stage with no options at all refuses every one of them', () => {
  assert.deepEqual(stageArgs(STAGES.render.opts, {}), []);
  assert.throws(() => stageArgs(STAGES.render.opts, { camera: '0' }),
    /not an option for this stage/);
});

test('an option this server does not implement is refused, not ignored', () => {
  // Silence would let a UI ship a control that appears to work.
  assert.throws(() => stageArgs(PRESENT, { profile: '/etc' }), /not an option for this stage/);
  assert.throws(() => stageArgs(PRESENT, { out: '/tmp/x.mp4' }), /not an option for this stage/);
});

// ── the table itself ────────────────────────────────────────────────────────

test('every stage the browser can run is a herocap command, not a shell string', () => {
  for (const [name, spec] of Object.entries(STAGES)) {
    assert.equal(Array.isArray(spec.argv), true, `${name} has no argv`);
    for (const a of spec.argv) {
      assert.equal(typeof a, 'string');
      assert.equal(/[;&|`$]/.test(a), false, `${name} argv contains shell metacharacters`);
    }
  }
});

test('the camera-facing stages are the only ones that take options', () => {
  const withOpts = Object.entries(STAGES).filter(([, s]) => s.opts).map(([n]) => n);
  assert.deepEqual(withOpts.sort(), ['check', 'present']);
});
