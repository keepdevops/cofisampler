// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Which voice a profile actually speaks in — one answer, for every door.
 *
 * There are two places a voice can be chosen: the profile's narration block,
 * which is committed and describes the app, and .cofisample-voice, which the
 * wizard writes as a per-machine override. Both are legitimate. What is not
 * legitimate is two answers: `./scripts/cofisample ui` honoured the override
 * and `cofisample build --profile P` ignored it, so the same profile spoke
 * differently depending on which door you came through, and nothing said so.
 *
 *   node --test compute/writing/voice.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVoiceOverride, resolveVoice, voiceToSave, collapsesCast } from './voice.mjs';

const narration = { provider: 'local', voice: 'af_heart', rate: 170 };

test('the wizard file is read in the shape the wizard writes', () => {
  const o = parseVoiceOverride('# a comment\nprovider=cloud\nvoice=nova\nrate=180\n');
  assert.deepEqual(o, { provider: 'cloud', voice: 'nova', rate: 180 });
});

test('a voice with spaces survives — say ships several', () => {
  // "Grandma (English (UK))" is a real macOS voice. Anything that word-splits
  // or over-validates a name passes a broken one to the engine.
  const o = parseVoiceOverride('voice=Grandma (English (UK))\n');
  assert.equal(o.voice, 'Grandma (English (UK))');
});

test('a value that would arrive as a flag is refused, and the file with it', () => {
  // The same rule the browser allowlist enforces: a `-`-leading value must
  // never reach argv. Refused WHOLE, because half-applying an override ships a
  // video in a voice nobody chose.
  assert.equal(parseVoiceOverride('provider=cloud\nvoice=--profile\n'), null);
});

test('an unparseable or empty file is nothing, not a crash', () => {
  assert.equal(parseVoiceOverride(''), null);
  assert.equal(parseVoiceOverride('# only comments\n'), null);
  assert.equal(parseVoiceOverride('rate=notanumber\n'), null);
});

test('a rate outside what stays intelligible is refused', () => {
  assert.equal(parseVoiceOverride('rate=5\n'), null);
  assert.equal(parseVoiceOverride('rate=9000\n'), null);
});

test('with nothing else, the profile decides — and says so', () => {
  const r = resolveVoice({ narration, override: null, flags: {} });
  assert.equal(r.provider, 'local');
  assert.equal(r.voice, 'af_heart');
  assert.match(r.source, /profile/i);
});

test('the wizard override beats the profile', () => {
  const r = resolveVoice({
    narration, override: { provider: 'cloud', voice: 'nova' }, flags: {},
  });
  assert.equal(r.provider, 'cloud');
  assert.equal(r.voice, 'nova');
  assert.match(r.source, /\.cofisample-voice/);
});

test('an explicit flag beats both — typing it is the loudest thing you can do', () => {
  const r = resolveVoice({
    narration, override: { provider: 'cloud', voice: 'nova' },
    flags: { provider: 'say', voice: 'Daniel' },
  });
  assert.equal(r.provider, 'say');
  assert.equal(r.voice, 'Daniel');
  assert.match(r.source, /flag/i);
});

test('an override may set only one key, and the rest still come from the profile', () => {
  const r = resolveVoice({ narration, override: { voice: 'nova' }, flags: {} });
  assert.equal(r.provider, 'local');    // still the profile's
  assert.equal(r.voice, 'nova');
});

test('the source names every layer in play, because doctor prints it', () => {
  const r = resolveVoice({
    narration, override: { voice: 'nova' }, flags: { provider: 'say' },
  });
  assert.match(r.source, /flag/i);
  assert.match(r.source, /\.cofisample-voice/);
});

test('a voice that is only the profile\'s standing answer is marked as such', () => {
  // narrate must resolve that one itself, from the config where the chosen
  // provider is known — a name from the old engine means nothing to the new.
  const a = resolveVoice({ narration, override: { provider: 'cloud' }, flags: {} });
  assert.equal(a.voiceFromProfile, true);

  const b = resolveVoice({ narration, override: { voice: 'nova' }, flags: {} });
  assert.equal(b.voiceFromProfile, false);

  const c = resolveVoice({ narration, override: null, flags: { voice: 'Daniel' } });
  assert.equal(c.voiceFromProfile, false);
});

// `revoice --save` bugs found in review: it passed the raw --provider/--voice
// flags to setNarrationVoice instead of resolveVoice()'s resolved `chosen`.
// These test the decision (what voiceToSave hands back for a given `chosen`)
// rather than a full revoice, which needs a real render — see the report.
test('voiceToSave: a sidecar-only --save (no flags typed) still saves the resolved pair', () => {
  // `--save` with a `.cofisample-voice` present and no --provider/--voice on
  // the command line — the case that used to write {provider: undefined,
  // voice: undefined} and silently no-op while still logging "✓ saved".
  const chosen = resolveVoice({ narration, override: { provider: 'cloud', voice: 'nova' }, flags: {} });
  assert.deepEqual(voiceToSave(chosen), { provider: 'cloud', voice: 'nova' });
});

test('voiceToSave: a lone --voice never writes a name beside the OLD provider', () => {
  // --voice nova --save with the sidecar/profile supplying provider: 'local'.
  // chosen.provider is the resolved 'local', so a save writes voice next to
  // the provider it actually just rendered with, not whatever was typed.
  const chosen = resolveVoice({ narration, override: null, flags: { voice: 'nova' } });
  assert.deepEqual(voiceToSave(chosen), { provider: 'local', voice: 'nova' });
});

test('voiceToSave: nothing overridden — the profile\'s own voice is left alone', () => {
  // --save with no flags and no sidecar at all: chosen is exactly what the
  // profile already says, on both provider and voice. Writing it back would be
  // a no-op, so voiceToSave must say "leave this key alone" (undefined), not
  // "clear it" (null) — those are different instructions to setNarrationVoice.
  const chosen = resolveVoice({ narration, override: null, flags: {} });
  assert.equal(chosen.voiceFromProfile, true);
  assert.equal(chosen.providerFromProfile, true);
  const saved = voiceToSave(chosen);
  assert.strictEqual(saved.voice, undefined);
  assert.strictEqual(saved.provider, 'local');
});

// Residual defect found in final review: `--provider cloud --save` against a
// profile pinning `voice: 'af_heart'` (a Kokoro name) used to leave the OLD
// voice sitting next to the NEW provider, because voiceFromProfile alone
// can't tell "nothing changed" apart from "the provider changed but the voice
// didn't". The saved profile then implied af_heart-on-cloud (it wasn't — cloud
// used its own default), and the NEXT plain `build` saw provider === provider
// and stopped treating it as overridden, so af_heart got handed to the cloud
// engine outright: the exact mispairing --save exists to prevent, one cycle
// later. voiceToSave must now CLEAR the key (null), not leave it (undefined).
test('voiceToSave: provider overridden, voice untouched — the OLD voice is cleared, not kept', () => {
  const chosen = resolveVoice({ narration, override: null, flags: { provider: 'cloud' } });
  assert.equal(chosen.voiceFromProfile, true);
  assert.equal(chosen.providerFromProfile, false);
  const saved = voiceToSave(chosen);
  assert.strictEqual(saved.provider, 'cloud');
  assert.strictEqual(saved.voice, null);
});

test('voiceToSave: the three outcomes for voice are genuinely distinct', () => {
  // loose equality (`==`) would pass null against undefined; this nails each
  // case to the exact value, and proves the three do not collapse to two.
  const chosenLiteral = voiceToSave(
    resolveVoice({ narration, override: null, flags: { voice: 'nova' } }));
  const chosenNoop = voiceToSave(
    resolveVoice({ narration, override: null, flags: {} }));
  const chosenClear = voiceToSave(
    resolveVoice({ narration, override: null, flags: { provider: 'cloud' } }));
  assert.strictEqual(chosenLiteral.voice, 'nova');
  assert.strictEqual(chosenNoop.voice, undefined);
  assert.strictEqual(chosenClear.voice, null);
  assert.notStrictEqual(chosenNoop.voice, chosenClear.voice);
});

test('an explicit --voice collapses the cast', () => {
  // "Give me the single-voice version" — the fast comparison revoice exists
  // for. It must be a decision, not an accident, which is why narrate says it
  // out loud when it happens.
  assert.equal(collapsesCast({ voice: 'Samantha' }, { provider: 'local', voice: 'af_heart' }), true);
});

test('--provider onto a different engine collapses the cast', () => {
  // A cast of Kokoro voices means nothing to `say`; the same reasoning that
  // makes resolveVoice drop the profile's voice on an engine swap.
  assert.equal(collapsesCast({ provider: 'say' }, { provider: 'local', voice: 'af_heart' }), true);
});

test('a plain run keeps the cast', () => {
  assert.equal(collapsesCast({}, { provider: 'local', voice: 'af_heart' }), false);
  assert.equal(collapsesCast({ provider: 'local' }, { provider: 'local' }), false);
});

test('--provider auto is not a choice of engine', () => {
  // 'auto' is the default the CLI passes when nothing was typed; reading it
  // as an override would collapse every cast on every plain build.
  assert.equal(collapsesCast({ provider: 'auto' }, { provider: 'local', voice: 'af_heart' }), false);
});

test('--provider collapses the cast even when the profile names no provider at all', () => {
  // Found in review: requiring narration.provider to be truthy meant a
  // profile that only sets narration.cast (no top-level provider) never
  // collapsed under --provider, so resolveProvider then threw about the
  // cast's own engine on a machine where the user had just asked for a
  // different one.
  assert.equal(collapsesCast({ provider: 'say' }, {}), true);
  assert.equal(
    collapsesCast({ provider: 'say' }, { cast: { customer: { voice: 'Daniel' } } }),
    true);
});
