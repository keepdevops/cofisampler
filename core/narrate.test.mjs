/**
 * The narration stage has one decision worth testing without ffmpeg or a voice:
 * how a line that is too long for its beat gets fitted. Getting that wrong is
 * invisible in the code and obvious in the finished video — either speech that
 * sounds panicked, or speech that overruns the caption it belongs to.
 *
 *   npm test        (node --test core/narrate.test.mjs)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitTempo, mixGraph, TAIL_GAP } from './audio.mjs';
import { DEFAULTS } from './narrate.mjs';

test('a line that already fits is left at its natural speed', () => {
  const fit = fitTempo(2.0, 3.4);
  assert.deepEqual(fit, { factor: 1, fits: true, overrun: 0 });
});

test('an over-long line is sped up exactly enough to fit', () => {
  const fit = fitTempo(4.0, 3.2);          // needs 1.25×, under the 1.35 clamp
  assert.equal(fit.factor, 1.25);
  assert.equal(fit.fits, true);
  assert.equal(fit.overrun, 0);
});

test('speed-up is clamped, and the residue is reported rather than squeezed', () => {
  const fit = fitTempo(8.0, 4.0, 1.35);    // needs 2.0×, far past the clamp
  assert.equal(fit.factor, 1.35);
  assert.equal(fit.fits, false);
  // 8.0 / 1.35 = 5.926s against a 4s window.
  assert.ok(Math.abs(fit.overrun - 1.926) < 0.01, `overrun was ${fit.overrun}`);
});

test('the clamp never exceeds ffmpeg single-pass atempo (2.0)', () => {
  const fit = fitTempo(100, 1, 99);
  assert.equal(fit.factor, 2.0);
  assert.equal(fit.fits, false);
});

test('a beat with no room at all is an overrun, not a divide-by-zero', () => {
  const fit = fitTempo(3.0, 0);
  assert.equal(fit.factor, 1);
  assert.equal(fit.fits, false);
  assert.equal(fit.overrun, 3.0);
});

test('an empty clip is a no-op rather than an error', () => {
  assert.deepEqual(fitTempo(0, 5), { factor: 1, fits: true, overrun: 0 });
});

test('the mix graph delays each clip to its own start and does not attenuate', () => {
  const graph = mixGraph([{ start: 0, path: 'a' }, { start: 1.42, path: 'b' }]);
  assert.match(graph, /\[0:a\]adelay=0:all=1\[d0\]/);
  assert.match(graph, /\[1:a\]adelay=1420:all=1\[d1\]/);
  // normalize=0 — the default divides by input count, silencing every line.
  assert.match(graph, /amix=inputs=2:normalize=0/);
  assert.match(graph, /apad\[aout\]$/);
});

test('defaults are conservative: auto provider, sane rate, humane tempo cap', () => {
  assert.equal(DEFAULTS.provider, 'auto');
  assert.ok(DEFAULTS.rate >= 140 && DEFAULTS.rate <= 200);
  assert.ok(DEFAULTS.maxTempo > 1 && DEFAULTS.maxTempo <= 1.5);
  assert.ok(TAIL_GAP > 0 && TAIL_GAP < 0.5);
});
