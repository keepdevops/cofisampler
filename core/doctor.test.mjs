/**
 * doctor's whole job is to cost a second instead of a take. The cases here are
 * the ones where passing quietly would be worse than failing: a voice that is
 * configured but cannot speak, and a profile that would have been fine.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { narrationCheck, llmCheck, doctor } from './doctor.mjs';
import { available as sayAvailable } from './tts/say.mjs';

const LLM_KEYS = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'COFISAMPLE_LLM_URL', 'COFISAMPLE_LLM_MODEL', 'COFISAMPLE_LLM_KEY'];

/** Run with a known-empty LLM environment, so a real key cannot skew a test. */
function bareLlm(fn) {
  const saved = {};
  for (const k of LLM_KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  try { return fn(); } finally {
    for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v;
  }
}

const profile = (narration) => ({ name: 'p', narration: { enabled: false, ...narration } });

/**
 * A profile fixture minimal enough for doctor() to run start to finish
 * without touching a real browser or a real narration/presenter setup —
 * doctor is meant to work with none of that configured.
 */
const fullProfile = (overrides = {}) => ({
  name: 'p',
  dir: '.',
  beatsPath: 'beats.json',
  spec: { beats: [], video: { url: 'http://x' } },
  work: 'work',
  dist: 'dist',
  themeTokens: null,
  ready: null,
  assertSelectors: null,
  preflight: null,
  actions: {},
  fingerprint: null,
  storageState: null,
  startup: [],
  ...overrides,
});

/** Run doctor() and return every logged line, regardless of whether it threw —
 *  doctor throws once problems accumulate, but what this suite cares about is
 *  what got REPORTED, and a driver.mjs/ffmpeg/action problem unrelated to the
 *  driver-name check must not make these assertions flaky. */
async function loggedLines(profileOverrides, flags) {
  const lines = [];
  try {
    await doctor(fullProfile(profileOverrides), flags, (m) => lines.push(m));
  } catch (err) {
    // Expected whenever doctor found ANY problem — including ffmpeg being
    // absent on this machine, which has nothing to do with driver names.
    assert.match(err.message, /problem\(s\) found/);
  }
  return lines.join('\n');
}

/* ── --driver, and doctor.mjs:117-139's four cases ─────────────────────────
 *
 * This exact branch has regressed twice in two review rounds — first by
 * silently skipping native checks for an unregistered name, then by
 * mistaking the documented 'auto' value for one. Every case it must
 * distinguish gets its own test so a third regression fails here instead of
 * on a live run. */

test('no --driver and no profile driver: silent, the browser default', async () => {
  const out = await loggedLines({}, {});
  assert.doesNotMatch(out, /unknown driver/);
});

test("--driver auto is the documented 'choose by availability' value, not a name to look up", async () => {
  // resolveDriver and walkKindFor both treat 'auto' as "not a name"; doctor
  // reporting "unknown driver auto" on every ordinary run was the regression
  // fix round 2 exists to close.
  const out = await loggedLines({}, { driver: 'auto' });
  assert.doesNotMatch(out, /unknown driver/);
});

test('a registered driver name (cdp) is never reported as unknown', async () => {
  const out = await loggedLines({}, { driver: 'cdp' });
  assert.doesNotMatch(out, /unknown driver/);
});

test('a registered driver name (imgui) is never reported as unknown', async () => {
  // imgui.observe() is live native preflight. With no port it must not touch
  // ffmpeg/avfoundation (see imgui-preflight observe()); a leftover
  // COFISAMPLE_BRIDGE_PORT would still probe a real bridge. This assertion is
  // only that the name is registered, so keep the environment from inventing
  // a port the fixture never set.
  const prev = process.env.COFISAMPLE_BRIDGE_PORT;
  delete process.env.COFISAMPLE_BRIDGE_PORT;
  try {
    const out = await loggedLines({}, { driver: 'imgui' });
    assert.doesNotMatch(out, /unknown driver/);
  } finally {
    if (prev !== undefined) process.env.COFISAMPLE_BRIDGE_PORT = prev;
  }
});

test('a real typo in --driver is reported, naming the drivers that do exist', async () => {
  // The regression this whole branch exists to prevent: a typo silently
  // skipping every native check instead of costing a second here.
  const out = await loggedLines({}, { driver: 'imgiu' });
  assert.match(out, /unknown driver "imgiu"/);
  assert.match(out, /cdp/);
  assert.match(out, /imgui/);
});

test('a voice that is enabled but cannot speak is a problem, not a note', () => {
  // This is the whole point of aiming high. An unusable voice otherwise fails
  // partway through `build` — after the capture, which is the expensive part —
  // and the run looks like it worked right up until it does not.
  const out = narrationCheck(profile({
    enabled: true, provider: 'local', command: 'cofisample-no-such-tts-binary {out}',
  }));
  assert.ok(out.problem, 'must fail doctor, not merely be reported');
  assert.match(out.line, /UNUSABLE/);
});

test('the reason names the fix, not just the fault', () => {
  // "not usable here" tells someone nothing they can act on. The binary or the
  // install command has to be in the message.
  const out = narrationCheck(profile({
    enabled: true, provider: 'local', command: 'cofisample-no-such-tts-binary {out}',
  }));
  assert.match(out.problem, /cofisample-no-such-tts-binary/);
  assert.doesNotMatch(out.line, /^tts:/, 'the registry prefix is noise to a reader');
});

test('an unknown provider name is a problem rather than a silent fallback', () => {
  // Falling back would ship a public video in a voice nobody chose.
  const out = narrationCheck(profile({ enabled: true, provider: 'kokoro' }));
  assert.ok(out.problem);
  assert.match(out.line, /UNUSABLE/);
});

test('narration switched off is reported and never a problem', () => {
  // Every profile written before narration existed. Silence is a valid video.
  const out = narrationCheck(profile({ enabled: false }));
  assert.equal(out.problem, undefined);
  assert.match(out.line, /off/);
});

test('a usable voice reports what it will actually say it with', {
  // `say` needs no model or key, so this is the one engine that is safe to
  // assert on any machine that HAS it — but it is macOS-only (core/tts/say.mjs),
  // so a Linux runner (this repo's own CI included) must skip it rather than
  // fail on a fact the code already reports correctly.
  skip: sayAvailable() ? false : `"say" is macOS-only and unavailable on ${process.platform}`,
}, () => {
  const out = narrationCheck(profile({ enabled: true, provider: 'say' }));
  assert.equal(out.problem, undefined);
  assert.match(out.line, /say\//, `expected an engine/voice line, got "${out.line}"`);
});

// ── llm: opt-in only, since most profiles never touch one ──────────────────

test('no --llm* flags: no llm line, and doctor is unaffected', async () => {
  await bareLlm(async () => {
    const out = await loggedLines({}, {});
    assert.doesNotMatch(out, /\bllm\s/);
  });
});

test('--llm-url with no model is UNUSABLE and a problem', () => {
  bareLlm(() => {
    const out = llmCheck({ 'llm-url': 'http://127.0.0.1:9/v1' });
    assert.match(out.line, /UNUSABLE/);
    assert.ok(out.problem);
  });
});

test('a working --llm compatible + url + model is clean, no problem', () => {
  bareLlm(() => {
    const out = llmCheck({
      llm: 'compatible',
      'llm-url': 'http://127.0.0.1:9/v1',
      'llm-model': 'm',
    });
    assert.equal(out.problem, undefined);
    assert.match(out.line, /compatible\/m/);
  });
});
