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
import { DEFAULTS, resolveVoice, clipName } from './narrate.mjs';
import { resolveCast, planSpeakers } from './cast.mjs';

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

test('the finished track is loudness-normalised, so the voice does not set volume', () => {
  // Measured: Kokoro ran 5.7 dB under macOS `say` on identical lines. Which
  // engine you picked should not decide how loud the published video is.
  const graph = mixGraph([{ start: 0, path: 'a' }]);
  assert.match(graph, /loudnorm=I=-16:TP=-1\.5/);
  // After the mix, before the pad: normalising per-clip would raise the noise
  // floor of the quiet ones, and padding first would measure the silence.
  assert.ok(graph.indexOf('amix') < graph.indexOf('loudnorm'));
  assert.ok(graph.indexOf('loudnorm') < graph.indexOf('apad'));
});

// ── Voice selection ─────────────────────────────────────────────────────────
// A voice name only means something to the engine it belongs to. Handing a
// macOS `say` voice to Kokoro is a hard failure, and this is where that is
// prevented — found by running it, not by reading it.

const SAY = { DEFAULT_VOICE: 'Samantha', name: 'say' };
const LOCAL = { DEFAULT_VOICE: 'af_heart', name: 'local' };
const PROFILE = { provider: 'say', voice: 'Samantha' };

test('the profile voice is used when the provider is the one it was written for', () => {
  assert.deepEqual(resolveVoice({ provider: 'say' }, PROFILE, SAY),
    { voice: 'Samantha', dropped: null });
});

test('--provider onto a different engine drops the profile voice, and says so', () => {
  assert.deepEqual(resolveVoice({ provider: 'local' }, PROFILE, LOCAL),
    { voice: 'af_heart', dropped: 'Samantha' });
});

test('an explicit --voice always wins, and is never reported as dropped', () => {
  assert.deepEqual(resolveVoice({ provider: 'local', voice: 'af_bella' }, PROFILE, LOCAL),
    { voice: 'af_bella', dropped: null });
});

test('auto is not an override, so a profile voice survives it', () => {
  assert.deepEqual(resolveVoice({ provider: 'auto' }, PROFILE, SAY),
    { voice: 'Samantha', dropped: null });
});

test('with nothing configured, the provider default is used', () => {
  assert.deepEqual(resolveVoice({}, {}, LOCAL), { voice: 'af_heart', dropped: null });
  assert.deepEqual(resolveVoice({}, {}, {}), { voice: null, dropped: null });
});

test('defaults are conservative: auto provider, sane rate, humane tempo cap', () => {
  assert.equal(DEFAULTS.provider, 'auto');
  assert.ok(DEFAULTS.rate >= 140 && DEFAULTS.rate <= 200);
  assert.ok(DEFAULTS.maxTempo > 1 && DEFAULTS.maxTempo <= 1.5);
  assert.ok(TAIL_GAP > 0 && TAIL_GAP < 0.5);
});

// ── Cast: who speaks each cue ───────────────────────────────────────────────

test('every cue is given a speaker, and an unknown role fails the whole run', () => {
  // Fails BEFORE anything is synthesised: a run that is going to fail should
  // fail having written nothing, the same invariant the provider resolution
  // above already keeps for a missing API key.
  const cast = resolveCast({ provider: 'local', voice: 'af_heart',
    cast: { customer: { provider: 'say', voice: 'Daniel' } } });
  const cues = [
    { id: '01-open', text: 'Meet Ledgerly', voice: null },
    { id: '30-ask', text: 'Can it read my Postgres?', voice: 'customer' },
  ];
  assert.deepEqual(planSpeakers(cues, cast).map((p) => p.speaker), [
    { provider: 'local', voice: 'af_heart' },
    { provider: 'say', voice: 'Daniel' },
  ]);
  assert.throws(() => planSpeakers([{ id: '99-out', text: 'bye', voice: 'ghost' }], cast),
    /99-out/);
});

test('two roles on one engine are two different clips', () => {
  // The cache key decides whether re-casting a beat re-synthesises it. Keyed
  // on text+rate alone, a line moved from the narrator to the customer would
  // silently reuse the narrator's audio.
  const cue = { id: '30-ask', text: 'Can it read my Postgres?' };
  const a = clipName(cue, { provider: 'local', voice: 'af_heart' }, 170);
  const b = clipName(cue, { provider: 'local', voice: 'am_michael' }, 170);
  assert.notEqual(a, b);
});

test('the same speaker on the same line is the same clip', () => {
  const cue = { id: '30-ask', text: 'Can it read my Postgres?' };
  assert.equal(
    clipName(cue, { provider: 'say', voice: 'Daniel' }, 170),
    clipName(cue, { provider: 'say', voice: 'Daniel' }, 170));
});
