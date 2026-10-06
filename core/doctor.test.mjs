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
async function loggedLines(profileOverrides, flags, robotsTxt = null) {
  const lines = [];
  // Every doctor call is fenced off from the network. A third-party profile
  // fetches robots.txt, and a test suite that must pass with no network at all
  // may not be the thing that discovers the machine is offline. `robotsTxt`
  // null means "the request fails", which is the default a test should get.
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    if (robotsTxt === null) throw new Error('stubbed: no network in tests');
    return { ok: true, status: 200, text: async () => robotsTxt };
  };
  try {
    await doctor(fullProfile(profileOverrides), flags, (m) => lines.push(m));
  } catch (err) {
    // Expected whenever doctor found ANY problem — including ffmpeg being
    // absent on this machine, which has nothing to do with driver names.
    assert.match(err.message, /problem\(s\) found/);
  } finally {
    globalThis.fetch = realFetch;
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

/* ── kind ─────────────────────────────────────────────────────────────────── */

test('doctor names the kind, and a third-party profile gets no startup nag', async () => {
  // "bring this application up first" is nonsense advice for a site someone
  // else runs, and the kind is the line that answers "what will this press?"
  // before a walk that cannot be taken back.
  const own = await loggedLines({ startup: ['npm run dev'] });
  assert.match(own, /^kind\s+own-app$/m);
  assert.match(own, /to bring this application up first/);

  const third = await loggedLines({ kind: 'third-party', startup: ['npm run dev'] });
  assert.match(third, /^kind\s+third-party\s+·\s+a site we do not own/m);
  assert.doesNotMatch(third, /to bring this application up first/);
});

/* ── robots.txt ───────────────────────────────────────────────────────────── */

const listings = {
  kind: 'third-party',
  spec: {
    video: { url: 'https://x.test/austin' },
    beats: [{ id: 'g', action: 'goto', url: '/homedetails/9', hold: 1 }],
  },
};

test('a beat pointing at a disallowed path is a problem, naming it', async () => {
  const out = await loggedLines(listings, {}, 'User-agent: *\nDisallow: /homedetails\n');
  assert.match(out, /robots\.txt disallows \/homedetails\/9/);
  assert.match(out, /Remove those beats, or pick another route/);
});

test('a permissive robots.txt refuses nothing', async () => {
  const out = await loggedLines(listings, {}, 'User-agent: *\nDisallow:\n');
  assert.doesNotMatch(out, /robots\.txt disallows/);
});

test('an unreachable robots.txt is reported and refuses nothing', async () => {
  // "I could not read it" and "I read it and it was fine" must not look the
  // same, but neither is a reason to refuse a tour.
  const out = await loggedLines(listings, {});
  assert.match(out, /could not read https:\/\/x\.test\/robots\.txt/);
  assert.doesNotMatch(out, /robots\.txt disallows/);
});

test('an own-app profile never asks a site about robots.txt', async () => {
  // The stub throws on any fetch; own-app must not make one at all.
  const out = await loggedLines({ spec: listings.spec });
  assert.doesNotMatch(out, /robots\.txt/);
});

/* ── narration.cast ───────────────────────────────────────────────────────── */

// These four use `say` because its roster is enumerable and needs no model or
// key — and it is macOS-only, so on Linux narrationCheck stops at "say is not
// usable" before reaching the cast. Skipped there, like the test above.
const SAY_ONLY = {
  skip: sayAvailable() ? false : `"say" is macOS-only and unavailable on ${process.platform}`,
};

test('the narration line names the whole cast', SAY_ONLY, () => {
  const { line } = narrationCheck({ narration: {
    enabled: true, provider: 'say', voice: 'Samantha',
    cast: { customer: { voice: 'Daniel' } },
  }, spec: { beats: [] } });
  assert.match(line, /say\/Samantha/);
  assert.match(line, /say\/Daniel/);
});

test('a beat naming a role the cast lacks is a problem, before any capture', SAY_ONLY, () => {
  // Caught here it costs a second. Caught at narrate it costs the recording.
  const { problem } = narrationCheck({
    narration: { enabled: true, provider: 'say', voice: 'Samantha', cast: { customer: { voice: 'Daniel' } } },
    spec: { beats: [{ id: '30-ask', action: 'hold', voice: 'custmer' }] },
  });
  assert.match(problem, /30-ask/);
  assert.match(problem, /customer/);
});

test('a cast voice missing from an enumerable roster is a problem', SAY_ONLY, () => {
  // The trap run-cofisample/SKILL.md already records against the demo
  // profile's pinned Kokoro voice, multiplied by the size of the cast.
  const { problem } = narrationCheck({
    narration: { enabled: true, provider: 'say', voice: 'Samantha', cast: { customer: { voice: 'Nonesuch' } } },
    spec: { beats: [] },
  });
  assert.match(problem, /Nonesuch/);
});

test('a profile with no cast reports exactly what it reported before', SAY_ONLY, () => {
  const { line, problem } = narrationCheck({
    narration: { enabled: true, provider: 'say', voice: 'Samantha' },
    spec: { beats: [] },
  });
  assert.equal(problem, undefined);
  assert.match(line, /^say\/Samantha at 170 wpm$/);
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

/* ── serve ────────────────────────────────────────────────────────────────── */

test('doctor reports an app that is already answering, and starts nothing', async () => {
  // robotsTxt non-null makes the stubbed fetch succeed, which is what
  // serve-app's reuse probe asks. The command below would fail loudly if it
  // were ever spawned, which is the assertion.
  const out = await loggedLines({
    serve: { argv: ['definitely-not-a-real-binary'], url: 'http://127.0.0.1:5050/', timeoutMs: 500, reuse: true, cwd: null },
  }, {}, 'User-agent: *\n');
  assert.match(out, /^serve\s+definitely-not-a-real-binary → http:\/\/127\.0\.0\.1:5050\//m);
  assert.match(out, /already answering/);
});

test('--no-serve leaves the app alone entirely', async () => {
  const out = await loggedLines({
    serve: { argv: ['definitely-not-a-real-binary'], url: 'http://127.0.0.1:5050/', timeoutMs: 500, reuse: true, cwd: null },
  }, { 'no-serve': true }, 'User-agent: *\n');
  assert.doesNotMatch(out, /^serve\s/m);
});
