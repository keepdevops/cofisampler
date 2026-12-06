// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { setNarrationVoice, addPresenterTake } from './profile-edit.mjs';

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

// Finding 1 (fix round 1): a same-named key NESTED inside the narration block
// (e.g. `asr: { provider: ... }`) is not `narration.provider`. A flat regex
// scan finds whichever textual match comes first regardless of nesting, which
// silently rewrites the nested field, leaves the real depth-0 key untouched,
// and reports success. Both halves must be asserted, in both orders, so the
// bug cannot hide behind "it happened to scan the real key first".
test('a nested key of the same name does not shadow the real depth-0 key (nested first)', () => {
  const src = wrap("    presenter: { provider: 'nested' },\n    provider: 'local',\n");
  const out = setNarrationVoice(src, { provider: 'cloud' });
  assert.match(out.source, /presenter: \{ provider: 'nested' \}/); // untouched
  assert.match(out.source, /\n {4}provider: 'cloud',\n/); // the real key, rewritten
  assert.doesNotMatch(out.source, /provider: 'local'/);
});

test('a nested key of the same name does not shadow the real depth-0 key (nested after)', () => {
  const src = wrap("    provider: 'local',\n    presenter: { provider: 'nested' },\n");
  const out = setNarrationVoice(src, { provider: 'cloud' });
  assert.match(out.source, /presenter: \{ provider: 'nested' \}/); // untouched
  assert.match(out.source, /\n {4}provider: 'cloud',\n/); // the real key, rewritten
  assert.doesNotMatch(out.source, /provider: 'local'/);
});

test('a key that exists only nested is refused, not guessed as missing', () => {
  // If the only textual match is inside a nested object, inserting a new
  // depth-0 key would create two same-named keys and is a guess, not a fix.
  const src = wrap("    asr: { provider: 'local' },\n");
  const out = setNarrationVoice(src, { provider: 'cloud' });
  assert.equal(out.source, undefined);
  assert.match(out.refuse, /provider/);
  assert.match(out.refuse, /provider: 'cloud'/);
});

// Finding 2 (fix round 1): inserting a missing key into a CRLF file must not
// leave the file with mixed line endings.
test('inserting a missing key into a CRLF file matches its line endings', () => {
  const src = "export default {\r\n  name: 'x',\r\n  narration: {\r\n"
    + "    enabled: true,\r\n    provider: 'local',\r\n  },\r\n};\r\n";
  const out = setNarrationVoice(src, { voice: 'af_heart' });
  assert.match(out.source, /provider: 'local',\r\n {4}voice: 'af_heart',\r\n/);
  assert.doesNotMatch(out.source, /[^\r]\n/); // no bare LF anywhere
});

// ── clearing a key, which is not the same as leaving it alone ───────────────
//
// `undefined` means "this run says nothing about that key" and `null` means
// "this run says it should not be set". Collapsing the two is what let a
// Kokoro voice name stay pinned beside a cloud provider — see voiceToSave in
// compute/writing/voice.mjs for the failure that made the distinction necessary.

test('null removes the key, leaving the rest of the block intact', () => {
  const out = setNarrationVoice(
    wrap("    enabled: true,\n    provider: 'local',\n    voice: 'af_heart',\n    rate: 170,\n"),
    { provider: 'cloud', voice: null });
  assert.match(out.source, /provider: 'cloud'/);
  assert.doesNotMatch(out.source, /voice:/);
  // Its neighbours survive, and nothing is left dangling where it stood.
  assert.match(out.source, /enabled: true,/);
  assert.match(out.source, /rate: 170,/);
  assert.doesNotMatch(out.source, /,\s*,/);
});

test('the file still parses after a removal', async () => {
  const out = setNarrationVoice(
    wrap("    provider: 'local',\n    voice: 'af_heart',\n"), { voice: null });
  const path = `/tmp/cleared-${Date.now()}.mjs`;
  writeFileSync(path, out.source);
  const mod = await import(path);
  assert.equal(mod.default.narration.provider, 'local');
  assert.equal(mod.default.narration.voice, undefined);
});

test('clearing a key that is not there is a no-op success', () => {
  const src = wrap("    provider: 'local',\n");
  const out = setNarrationVoice(src, { voice: null });
  assert.equal(out.refuse, undefined);
  assert.equal(out.source, src);
});

test('clearing a non-literal value refuses, exactly as replacing one does', () => {
  // `voice: process.env.COFISAMPLE_VOICE` is legitimate configuration. Silently
  // deleting it would be as bad as silently overwriting it.
  const out = setNarrationVoice(
    wrap("    voice: process.env.COFISAMPLE_VOICE,\n"), { voice: null });
  assert.equal(out.source, undefined);
  assert.match(out.refuse, /not a plain string/i);
});

test('undefined still means leave it alone — the distinction is the point', () => {
  const src = wrap("    provider: 'local',\n    voice: 'af_heart',\n");
  const out = setNarrationVoice(src, { provider: 'cloud', voice: undefined });
  assert.match(out.source, /voice: 'af_heart'/);
});

test('the whole point, end to end: a provider swap clears the old engine\'s voice', () => {
  const out = setNarrationVoice(
    wrap("    provider: 'local',\n    voice: 'af_heart',\n"),
    { provider: 'cloud', voice: null });
  assert.match(out.source, /provider: 'cloud',/);
  assert.doesNotMatch(out.source, /af_heart/);
});


/* ── the presenter block a take needs, which stock profiles do not have ──────
 *
 * `present` records a take, writes it, and nothing composites it: `scaffold`
 * ships the presenter block COMMENTED OUT, so `profile.presenter.enabled` is
 * false and `source` is null, and presenterConfig in cli.mjs only turns it on
 * for an explicit `--presenter FILE`. Four takes sat in one profile's capture/
 * with no configuration pointing at any of them.
 *
 * So a successful take writes the block. Insertion, not replacement — there is
 * nothing there to replace — and refusing whenever a live block already exists,
 * because that is the user's own configuration and this module does not guess.
 */

const bare = (body = "  name: 'x',\n") => `export default {\n${body}};\n`;

test('a take adds a presenter block to a profile that has none', () => {
  const out = addPresenterTake(bare(), { clip: './capture/presenter.mp4' });
  assert.ok(out.source, out.refuse);
  assert.match(out.source, /presenter: \{[^}]*enabled: true/);
  assert.match(out.source, /source: '\.\/capture\/presenter\.mp4'/);
});

test('the commented-out stock block is prose, not configuration', () => {
  // Every scaffolded profile carries `// presenter: { enabled: true, source:
  // './capture/me.mp4', ... }` in a comment. Reading that as an existing block
  // means refusing every profile cofisample itself wrote.
  const src = bare("  name: 'x',\n  // presenter: { enabled: true, source: './capture/me.mp4',\n"
    + "  //              corner: 'bottom-right', size: 0.22 },\n");
  const out = addPresenterTake(src, { clip: './capture/presenter.mp4' });
  assert.ok(out.source, out.refuse);
  assert.match(out.source, /^\s*presenter: \{/m);
  assert.match(out.source, /me\.mp4/, 'the comment must survive untouched');
});

test('a profile that already configures a presenter is left alone', () => {
  // Their block, their decision. Refusing costs them one line; overwriting
  // could drop a corner, a size or a shape they chose deliberately.
  const src = bare("  name: 'x',\n  presenter: { enabled: false, corner: 'top-left' },\n");
  const out = addPresenterTake(src, { clip: './capture/presenter.mp4' });
  assert.ok(!out.source, 'must not edit a live presenter block');
  assert.match(out.refuse, /presenter/);
  assert.match(out.refuse, /capture\/presenter\.mp4/, 'the refusal has to name the fix');
});

test('the result is still the file it was, plus one key', () => {
  // The paranoia this module is built on: a profile is hand-written JS with
  // long comment blocks and optional hooks after the last key.
  const src = bare("  name: 'x',\n  narration: { enabled: true },\n"
    + '  // async preflight({ url, log }) { /* throw to abort */ },\n');
  const out = addPresenterTake(src, { clip: './capture/presenter.mp4' });
  assert.ok(out.source, out.refuse);
  assert.match(out.source, /name: 'x',/);
  assert.match(out.source, /narration: \{ enabled: true \},/);
  assert.match(out.source, /async preflight/);
  assert.ok(out.source.trimEnd().endsWith('};'), 'the export must still close');
});

test('a clip path with a quote in it is refused, not escaped into the file', () => {
  // This writes JS. A path is user data — it arrives from --out — and the one
  // thing that must never happen is a profile that no longer parses.
  const out = addPresenterTake(bare(), { clip: "./capture/it's.mp4" });
  assert.ok(!out.source, 'a quote in the path must not reach the file');
  assert.match(out.refuse, /quote/i);
});
