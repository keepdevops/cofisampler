import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setNarrationVoice } from './profile-edit.mjs';

const wrap = (block) => `export default {\n  name: 'x',\n  narration: {\n${block}  },\n};\n`;

test('it replaces provider and voice inside the narration block', () => {
  const out = setNarrationVoice(
    wrap("    enabled: true,\n    provider: 'local',\n    voice: 'af_heart',\n"),
    { provider: 'cloud', voice: 'nova' });
  assert.match(out.source, /provider: 'cloud'/);
  assert.match(out.source, /voice: 'nova'/);
  assert.doesNotMatch(out.source, /af_heart/);
});

test('prose that mentions provider is not code and must not be rewritten', () => {
  // The stock profile's narration comment discusses `provider` and `voice` at
  // length. A regex that does not know comments hits this before the code.
  const src = wrap(
    "    // Voices, worst to best: 'say' is free; set provider: 'cloud' for the\n"
    + "    // paid one. A voice name means nothing outside its provider.\n"
    + "    provider: 'local',\n");
  const out = setNarrationVoice(src, { provider: 'cloud' });
  assert.match(out.source, /provider: 'cloud',/);
  // The sentence is untouched, quotes and all.
  assert.match(out.source, /set provider: 'cloud' for the/);
  assert.equal(out.source.match(/provider: 'cloud'/g).length, 2); // one prose, one code
});

test('a block-comment mention is skipped too', () => {
  const src = wrap("    /* provider: 'cloud' is the paid one */\n    provider: 'local',\n");
  const out = setNarrationVoice(src, { provider: 'say' });
  assert.match(out.source, /provider: 'say',/);
  assert.match(out.source, /\/\* provider: 'cloud' is the paid one \*\//);
});

test('an absent voice key is inserted after provider — the common case', () => {
  // The stock profile deliberately pins no voice, so insertion is normal.
  const out = setNarrationVoice(
    wrap("    enabled: true,\n    provider: 'local',\n"), { voice: 'af_heart' });
  assert.match(out.source, /provider: 'local',\n\s*voice: 'af_heart',/);
});

test('a non-literal value is refused, never clobbered', () => {
  const out = setNarrationVoice(
    wrap("    provider: process.env.COFISAMPLE_PROVIDER,\n"), { provider: 'cloud' });
  assert.equal(out.source, undefined);
  assert.match(out.refuse, /not a plain string/i);
  assert.match(out.refuse, /provider: 'cloud'/); // names what to paste
});

test('no narration block is refused with the lines to paste', () => {
  const out = setNarrationVoice("export default { name: 'x' };\n", { voice: 'nova' });
  assert.equal(out.source, undefined);
  assert.match(out.refuse, /narration/);
  assert.match(out.refuse, /voice: 'nova'/);
});

test('nested braces inside the block do not end it early', () => {
  const src = wrap("    asr: { model: 'base' },\n    provider: 'local',\n");
  const out = setNarrationVoice(src, { provider: 'cloud' });
  assert.match(out.source, /provider: 'cloud'/);
  assert.match(out.source, /asr: \{ model: 'base' \}/);
});

test('a provider key outside the narration block is left alone', () => {
  const src = "export default {\n  presenter: { provider: 'camera' },\n"
    + "  narration: {\n    provider: 'local',\n  },\n};\n";
  const out = setNarrationVoice(src, { provider: 'cloud' });
  assert.match(out.source, /presenter: \{ provider: 'camera' \}/);
  assert.match(out.source, /narration: \{\n\s*provider: 'cloud'/);
});
