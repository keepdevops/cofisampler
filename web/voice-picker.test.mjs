/**
 * Turning /api/voices' roster into options for the provider/voice pickers.
 *
 * The two cases that must never look alike: a provider that is not installed
 * (disabled, with the fix in the label) and a provider that IS installed but
 * cannot enumerate its own roster (enabled, but asking for a typed name).
 * voiceReport conflates neither, and this must not either.
 *
 *   node --test web/voice-picker.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { voiceOptions, filterVoices, genderState, voiceLabel, selectedVoiceId, pickedVoice, pickedRate } from './voice-picker.js';

test('an unavailable provider is offered but marked, with its reason', () => {
  const out = voiceOptions({ providers: [
    { name: 'local', available: false, reason: 'pip install kokoro-onnx', voices: [] },
    { name: 'say', available: true, reason: '', voices: ['Daniel'] },
  ] });
  const local = out.find((o) => o.value === 'local');
  assert.equal(local.disabled, true);
  assert.match(local.label, /kokoro-onnx/);
});

test('an available engine that lists no voices asks for a typed name', () => {
  // voicesFor returns [] for an engine that cannot enumerate — ElevenLabs ids,
  // for one. That is "type a name", never "this engine has no voices".
  const out = voiceOptions({ providers: [{ name: 'cloud', available: true, reason: '', voices: [] }] });
  assert.equal(out.find((o) => o.value === 'cloud').freeText, true);
});

test('an engine that lists a roster is not free-text and keeps its voices', () => {
  const out = voiceOptions({ providers: [
    { name: 'say', available: true, reason: '', voices: ['Daniel', 'Samantha'] },
  ] });
  const say = out.find((o) => o.value === 'say');
  assert.equal(say.disabled, false);
  assert.equal(say.freeText, false);
  assert.deepEqual(say.voices, ['Daniel', 'Samantha']);
});

test('a missing report is an empty picker, not a throw', () => {
  assert.deepEqual(voiceOptions({}), []);
  assert.deepEqual(voiceOptions(undefined), []);
});

test('voiceOptions carries the provider default voice through', () => {
  const out = voiceOptions({ providers: [
    { name: 'say', available: true, reason: '', voices: ['Daniel', 'Samantha'], defaultVoice: 'Samantha' },
    { name: 'cloud', available: true, reason: '', voices: [], defaultVoice: 'alloy' },
  ] });
  assert.equal(out.find((o) => o.value === 'say').defaultVoice, 'Samantha');
  assert.equal(out.find((o) => o.value === 'cloud').defaultVoice, 'alloy');
});

test('voiceOptions defaults to null when the report carries no default', () => {
  const out = voiceOptions({ providers: [{ name: 'say', available: true, reason: '', voices: [] }] });
  assert.equal(out[0].defaultVoice, null);
});

test('selectedVoiceId prefers the engine default over the first entry', () => {
  // This is the regression itself: preselecting shown[0] instead of the
  // provider's own default silently swapped a `say` narration from
  // Samantha to whichever installed voice sorts first (Albert).
  const roster = [
    { id: 'Albert', gender: 'unknown', locale: 'en-US' },
    { id: 'Samantha', gender: 'unknown', locale: 'en-US' },
  ];
  assert.equal(selectedVoiceId(roster, 'Samantha'), 'Samantha');
});

test('selectedVoiceId picks nothing when the default is absent, not a guess', () => {
  const roster = [{ id: 'Albert', gender: 'unknown', locale: 'en-US' }];
  assert.equal(selectedVoiceId(roster, 'Samantha'), null);
  assert.equal(selectedVoiceId(roster, null), null);
  assert.equal(selectedVoiceId([], 'Samantha'), null);
});

const V = [
  { id: 'af_heart', gender: 'female', locale: 'en-US' },
  { id: 'am_michael', gender: 'male', locale: 'en-US' },
  { id: 'qq_new', gender: 'unknown', locale: null },
];

test('filtering narrows to the chosen gender', () => {
  assert.deepEqual(filterVoices(V, 'female').map((v) => v.id), ['af_heart']);
  assert.deepEqual(filterVoices(V, 'male').map((v) => v.id), ['am_michael']);
});

test('Any keeps everything, including the unknown one', () => {
  assert.equal(filterVoices(V, 'any').length, 3);
  assert.equal(filterVoices(V, '').length, 3);
});

test('an engine that publishes no genders makes the control inert, not empty', () => {
  // Selecting "female" on say must never empty a list of 184 perfectly usable
  // voices while looking like it worked.
  const unknowns = [{ id: 'Albert', gender: 'unknown', locale: 'en-US' }];
  const state = genderState(unknowns);
  assert.equal(state.inert, true);
  assert.match(state.reason, /does not publish/i);
  // And filtering is a no-op there rather than a wipe.
  assert.equal(filterVoices(unknowns, 'female').length, 1);
});

test('a mixed roster is not inert', () => {
  assert.equal(genderState(V).inert, false);
  assert.equal(genderState(V).reason, null);
});

test('an empty roster is inert without pretending to know why', () => {
  // Empty means "this engine cannot enumerate its voices at all" — a
  // different fact than "publishes no genders", which is the reason a
  // roster like say's 184 unknowns gets. Conflating the two is what put a
  // false claim beside ElevenLabs' free-text input.
  const state = genderState([]);
  assert.equal(state.inert, true);
  assert.equal(state.reason, null);
});

test('voiceLabel states gender and locale, never hiding an unknown', () => {
  assert.equal(voiceLabel({ id: 'af_heart', gender: 'female', locale: 'en-US' }), 'af_heart — female, en-US');
  assert.equal(voiceLabel({ id: 'Albert', gender: 'unknown', locale: 'en-US' }), 'Albert — unknown, en-US');
});

test('voiceLabel without a locale still states the gender', () => {
  assert.equal(voiceLabel({ id: 'qq_new', gender: 'unknown', locale: null }), 'qq_new — unknown');
});

test('voiceLabel with no gender field at all falls back to unknown, not undefined', () => {
  assert.equal(voiceLabel({ id: 'x', locale: null }), 'x — unknown');
});

test('the chosen voice comes from whichever control is visible', () => {
  // syncVoice() toggles `hidden` on exactly one of the two — never both shown.
  // Reading the wrong one sends the stale value of a control nobody can see,
  // which is how a free-text engine would silently get a select's id.
  const picked = pickedVoice({
    provider: { value: 'say' },
    select: { hidden: false, value: 'Samantha' },
    input: { hidden: true, value: 'left over' },
  });
  assert.deepEqual(picked, { provider: 'say', voice: 'Samantha' });
});

test('a typed voice is used when the engine cannot list a roster', () => {
  const picked = pickedVoice({
    provider: { value: 'cloud' },
    select: { hidden: true, value: '' },
    input: { hidden: false, value: '  21m00Tcm4TlvDq8ikWAM  ' },
  });
  assert.deepEqual(picked, { provider: 'cloud', voice: '21m00Tcm4TlvDq8ikWAM' });
});

test('choosing nothing is a null voice, not an empty string', () => {
  // Empty means "let the engine decide" — see selectedVoiceId. An '' would be
  // written into profile.mjs as a pinned voice belonging to no engine.
  const picked = pickedVoice({
    provider: { value: 'local' },
    select: { hidden: false, value: '' },
    input: { hidden: true, value: '' },
  });
  assert.deepEqual(picked, { provider: 'local', voice: null });
});

test('a missing picker is no choice at all, not a crash', () => {
  // The connect dialog can be opened on a page whose voice panel never
  // loaded (/api/voices down). That must scaffold the stock profile, not
  // take the connect button down with it.
  assert.deepEqual(pickedVoice({}), { provider: null, voice: null });
});

test('a blank or junk speed is the profile speed, not 0 or NaN', () => {
  assert.equal(pickedRate({ value: '' }), null);
  assert.equal(pickedRate({ value: '  ' }), null);
  assert.equal(pickedRate({ value: 'fast' }), null);
  assert.equal(pickedRate({ value: '172.5' }), null);
  assert.equal(pickedRate(null), null);
  assert.equal(pickedRate({ value: '160' }), 160);
});

// ── the two panels are one panel drawn twice, and must read like it ──────────

/**
 * `voice-picker.js` already draws both — Re-voice in Advanced, and the connect
 * dialog — from one module, so the CONTROLS cannot drift. The markup around
 * them can, and did: connect's three controls sit in a named disclosure with a
 * sentence saying what choosing one does, while Advanced's sat flat among the
 * stage buttons with nothing but a provider label to say what they were for.
 *
 * No test in this repo executes DOM code (see the header above), so this reads
 * index.html as text — the same way core/collectors.test.mjs pins the in-page
 * collectors it cannot run.
 */
const HTML = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'index.html'), 'utf8',
);

/** One <details> block, from its opening tag to the end of the file. */
const box = (id) => {
  const at = HTML.indexOf(`id="${id}"`);
  assert.notEqual(at, -1, `index.html has no #${id}`);
  return HTML.slice(HTML.lastIndexOf('<details', at));
};

test('both voice panels are a named disclosure, not a bare row', () => {
  for (const id of ['connectvoicebox', 'voicebox']) {
    assert.match(box(id), /<summary>[^<]*[Vv]oice[^<]*<\/summary>/,
      `#${id} is not a disclosure that names itself`);
  }
});

test('the Advanced voice controls live inside that disclosure', () => {
  // The controls themselves, not a second copy of them: one #voicerow, moved.
  assert.match(box('voicebox'), /id="voicerow"/,
    'the Re-voice controls are still outside their own disclosure');
  assert.equal(HTML.match(/id="voicerow"/g).length, 1);
});

test('both voice panels say in plain language what choosing one does', () => {
  // Connect's paragraph is why its panel reads as an offer rather than a row of
  // knobs. Advanced had only #voicenote, which is where ERRORS go — empty until
  // something breaks, so the panel explained itself never.
  for (const id of ['connectvoicebox', 'voicebox']) {
    assert.match(box(id), /<p class="muted small">(?!<)/,
      `#${id} has no explanation of its own`);
  }
});
