# Two Speakers In One Video — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a beat name *who says it*, so one video can hold a conversation between a narrator and a second voice drawn from any installed engine.

**Architecture:** A **cast** lives in `profile.mjs` under `narration.cast`, mapping role names to `{provider, voice}`. A beat carries `"voice": "<role>"`. A new pure module `core/cast.mjs` turns those two facts into a speaker per cue; `narrate` groups cues by provider and drives each engine once. Because roles may span engines — which disagree about level by up to 5.7 dB — clips are levelled to a measured target gain before mixing, but only on runs that actually mix voices.

**Tech Stack:** Node ≥ 18, `node:test` + `node:assert/strict`, ffmpeg/ffprobe (`ebur128`, `atempo`, `volume`, `loudnorm`), no new dependencies.

**Spec:** `docs/superpowers/specs/2026-09-02-multi-voice-narration-design.md`

## Global Constraints

- **Never duplicate a list that already exists.** Role names, provider names and refusal lists have exactly one home each.
- **No stage after capture reads `beats.json`.** A new beat field is invisible to `narrate` unless it is added to `TIMELINE` in `core/beats-schema.mjs`.
- **Resolve before writing.** Every provider a run needs is resolved before the first clip is synthesised, so a run that will fail on a missing API key fails having produced nothing.
- **Refuse, naming the fix.** Never fall back silently. An unknown role, an unavailable engine and a missing voice id are all errors whose message says what to do.
- **Files stay near 300 LOC.** `core/narrate.mjs` is at 302 today; logic added for the cast belongs in `core/cast.mjs`.
- **Single-voice output must not change.** Every guard added here is gated so a profile without a `cast` produces byte-identical audio.
- **Tests are `node --test`**, run from the repo root. Full suite: `npm test` (1618 tests today). Types: `npm run typecheck`.
- **Commit only what the task names.** Default branch is `main-1`; do not push.

---

### Task 1: `core/cast.mjs` — the pure core

The whole role→engine decision, with no I/O, so what a public video sounds like is assertable from plain values.

**Files:**
- Create: `core/cast.mjs`
- Test: `core/cast.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `resolveCast(narration)` → `{ fallback: {provider, voice}, roles: Map<string, {provider, voice}>, size: number }`
  - `speakerFor(cue, cast)` → `{ provider, voice }`, throws on an unknown role
  - `collapseCast(cast, speaker)` → a cast whose fallback and every role are `speaker`
  - `castSummary(cast)` → `'local/af_heart + say/Daniel'`
  - `isMixed(speakers)` → `boolean`, true when the array holds more than one distinct `provider|voice`

- [ ] **Step 1: Write the failing tests**

Create `core/cast.test.mjs`:

```javascript
/**
 * Who speaks each line.
 *
 * Pure by design — the role→engine decision is what a published video
 * sounds like, so it is asserted from plain values rather than from a
 * render. Same reasoning as core/fit.mjs and core/refusals.mjs.
 *
 *   node --test core/cast.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveCast, speakerFor, collapseCast, castSummary, isMixed } from './cast.mjs';

const NARRATION = {
  provider: 'local',
  voice: 'af_heart',
  cast: {
    customer: { provider: 'say', voice: 'Daniel' },
    expert: { voice: 'am_michael' },
  },
};

test('a profile with no cast resolves to the voice it already had', () => {
  // The whole feature is additive: an existing profile must produce exactly
  // the speaker it produces today, and a cast of zero.
  const cast = resolveCast({ provider: 'local', voice: 'af_heart' });
  assert.deepEqual(cast.fallback, { provider: 'local', voice: 'af_heart' });
  assert.equal(cast.size, 0);
});

test('a cast member may omit its provider and inherit the profile default', () => {
  // Repeating provider: 'local' on every member invites the two lines to
  // drift apart, and the common case is two voices from one engine.
  const cast = resolveCast(NARRATION);
  assert.deepEqual(cast.roles.get('expert'), { provider: 'local', voice: 'am_michael' });
});

test('a cast member may name its own engine', () => {
  const cast = resolveCast(NARRATION);
  assert.deepEqual(cast.roles.get('customer'), { provider: 'say', voice: 'Daniel' });
});

test('a cue with no role speaks in the profile voice', () => {
  const cast = resolveCast(NARRATION);
  assert.deepEqual(speakerFor({ id: '01-open', voice: null }, cast),
    { provider: 'local', voice: 'af_heart' });
});

test('a cue naming a role speaks in that role', () => {
  const cast = resolveCast(NARRATION);
  assert.deepEqual(speakerFor({ id: '30-ask', voice: 'customer' }, cast),
    { provider: 'say', voice: 'Daniel' });
});

test('an unknown role is refused, naming the beat and the roles that exist', () => {
  // Never narrated by the default: a silently substituted voice on a public
  // render is what core/tts refuses everywhere else.
  const cast = resolveCast(NARRATION);
  assert.throws(() => speakerFor({ id: '30-ask', voice: 'custmer' }, cast),
    /30-ask.*"custmer".*customer, expert/s);
});

test('a role named on a profile with no cast at all says so', () => {
  // The message must not read "roles that exist: " with nothing after it.
  const cast = resolveCast({ provider: 'local', voice: 'af_heart' });
  assert.throws(() => speakerFor({ id: '30-ask', voice: 'customer' }, cast),
    /no cast/);
});

test('collapsing maps the fallback and every role to one speaker', () => {
  const one = { provider: 'say', voice: 'Samantha' };
  const flat = collapseCast(resolveCast(NARRATION), one);
  assert.deepEqual(flat.fallback, one);
  assert.deepEqual(flat.roles.get('customer'), one);
  assert.deepEqual(flat.roles.get('expert'), one);
});

test('the summary names every distinct speaker for the log line', () => {
  assert.equal(castSummary(resolveCast(NARRATION)),
    'local/af_heart + say/Daniel + local/am_michael');
});

test('one speaker is not a mix, two are', () => {
  // This is the gate on per-clip levelling: a single-voice run must keep
  // exactly today's audio.
  const one = { provider: 'local', voice: 'af_heart' };
  assert.equal(isMixed([one, { ...one }]), false);
  assert.equal(isMixed([one, { provider: 'say', voice: 'Daniel' }]), true);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test core/cast.test.mjs`
Expected: FAIL — `Cannot find module './cast.mjs'`.

- [ ] **Step 3: Write the implementation**

Create `core/cast.mjs`:

```javascript
/**
 * Who speaks each line.
 *
 * A video may hold a conversation: `narration.cast` in profile.mjs names the
 * roles, and a beat says `"voice": "customer"`. Beats name a ROLE, never an
 * engine's voice id — beats.json is the script, and it has to survive being
 * rendered on a machine where Kokoro is not installed, and to survive
 * `--provider say` collapsing the cast to one voice.
 *
 * Pure — no filesystem, like fit.mjs and refusals.mjs. This module decides
 * what a published video sounds like, so it is testable from plain values
 * without ffmpeg, a browser or an API key.
 */

/**
 * The cast, with every member's engine filled in.
 *
 * `fallback` is the unnamed speaker: the profile's own provider/voice, which
 * is what every profile in this repo already has. There is deliberately no
 * reserved `narrator` role — inventing one would give an existing profile a
 * cast of one and change what `castSummary` reports about it.
 */
export function resolveCast(narration = {}) {
  const fallback = {
    provider: narration.provider ?? null,
    voice: narration.voice ?? null,
  };
  const roles = new Map();
  for (const [name, member] of Object.entries(narration.cast || {})) {
    roles.set(name, {
      // A member may omit provider and inherit the profile's. The common case
      // is two voices from one engine, and repeating it invites the two lines
      // to drift apart.
      provider: member?.provider ?? fallback.provider,
      voice: member?.voice ?? null,
    });
  }
  return { fallback, roles, size: roles.size };
}

/**
 * The speaker for one cue.
 *
 * An unknown role is refused rather than narrated by the default. A beat that
 * says "customer" and is read by the narrator is a video that no longer holds
 * a conversation, and nothing would have said so.
 */
export function speakerFor(cue, cast) {
  const role = cue?.voice;
  if (!role) return cast.fallback;
  const found = cast.roles.get(role);
  if (found) return found;
  const known = [...cast.roles.keys()].join(', ');
  throw new Error(
    `narrate: beat "${cue.id}" asks for the voice "${role}", but the profile has `
    + (known
      ? `no such role. Roles it defines: ${known}.`
      : 'no cast at all.')
    + '\n  Add it to narration.cast in profile.mjs:'
    + `\n      cast: { ${role}: { voice: 'af_heart' } }`);
}

/** Every role mapped to one speaker — what an explicit --voice/--provider means. */
export function collapseCast(cast, speaker) {
  const roles = new Map();
  for (const name of cast.roles.keys()) roles.set(name, speaker);
  return { fallback: speaker, roles, size: roles.size };
}

/** `local/af_heart + say/Daniel` — the log line's cast list, fallback first. */
export function castSummary(cast) {
  const all = [cast.fallback, ...cast.roles.values()];
  const seen = new Set();
  const out = [];
  for (const s of all) {
    const key = `${s.provider ?? 'default'}/${s.voice ?? 'default'}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out.join(' + ');
}

/** Whether a run actually uses more than one speaker — the levelling gate. */
export function isMixed(speakers = []) {
  return new Set(speakers.map((s) => `${s.provider}|${s.voice}`)).size > 1;
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test core/cast.test.mjs`
Expected: PASS, 10 tests.

- [ ] **Step 5: Commit**

```bash
git add core/cast.mjs core/cast.test.mjs
git commit -m "feat: a pure cast — which voice speaks which beat

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01TZvpgauR3V5QkoxJoTAD5s"
```

---

### Task 2: `voice` survives capture

**No stage after capture reads `beats.json`.** A field missing from `TIMELINE` is a documented feature with no effect — which is exactly how `narration` shipped once.

**Files:**
- Modify: `core/beats-schema.mjs` (the `COMMON` table, and `TIMELINE`)
- Test: `core/beats-validate.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces: `TIMELINE.voice === 'when-set'`, and `voice` accepted as a beat field by `validateBeats`.

- [ ] **Step 1: Write the failing tests**

Append to `core/beats-validate.test.mjs`:

```javascript
test('a beat may name the voice that speaks it', () => {
  // Without this the schema rejects the field and every cast profile is
  // "unknown field: voice" at doctor time.
  const { problems } = validateBeats({
    video: { url: 'http://x' },
    beats: [{ id: '30-ask', action: 'hold', caption: 'Can it read my Postgres?', voice: 'customer' }],
  });
  assert.deepEqual(problems, []);
});

test('voice reaches the timeline, or narrate can never see it', () => {
  // core/beats-schema.mjs's own comment: narration was added to beats.json
  // and not to this list, and silently did nothing — "a documented feature
  // with no effect". Absent must stay different from a role name, so
  // when-set, not always.
  assert.equal(TIMELINE.voice, 'when-set');
});
```

Add `TIMELINE` to that file's import from `./beats-schema.mjs` if it is not already imported.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test core/beats-validate.test.mjs`
Expected: FAIL — the first on an "unknown field" problem, the second on `undefined !== 'when-set'`.

- [ ] **Step 3: Write the implementation**

In `core/beats-schema.mjs`, in `COMMON`, immediately after the `narration` line:

```javascript
  voice: str('which cast role speaks this beat; absent is the profile voice — see narration.cast'),
```

and in `TIMELINE`, after the `narration` entry:

```javascript
  // Absent means "the profile's own voice"; a string names a role in
  // narration.cast. An unconditional copy would write `undefined` and make
  // "no role" indistinguishable from a role that failed to resolve.
  voice: 'when-set',
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test core/beats-validate.test.mjs && node --test core/collectors.test.mjs`
Expected: PASS. `collectors.test.mjs` reads the capture copy lists as text and is the guard against one collector growing a field the others lack — if it fails, the copy list has more than one home and the failure names it.

- [ ] **Step 5: Commit**

```bash
git add core/beats-schema.mjs core/beats-validate.test.mjs
git commit -m "feat: a beat may carry a voice role, and it reaches the timeline

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01TZvpgauR3V5QkoxJoTAD5s"
```

---

### Task 3: Cues carry the role

**Files:**
- Modify: `core/subtitles.mjs` (`cuesFromTimeline`)
- Test: `core/subtitles.test.mjs`

**Interfaces:**
- Consumes: Task 2's `TIMELINE.voice`.
- Produces: `cuesFromTimeline(timeline)` → `[{ id, start, end, text, voice }]`, `voice` being the role name or `null`.

- [ ] **Step 1: Write the failing tests**

Append to `core/subtitles.test.mjs`:

```javascript
test('a cue carries the role that speaks it', () => {
  const cues = cuesFromTimeline({ beats: [
    { id: '30-ask', start: 1, end: 4, caption: 'Can it read my Postgres?', voice: 'customer' },
  ] });
  assert.equal(cues[0].voice, 'customer');
});

test('a cue with no role carries null, not undefined', () => {
  // null is "the profile voice"; undefined would survive a JSON round-trip
  // as an absent key and read the same, but every consumer here compares
  // against null and a mixed representation is how the two drift apart.
  const cues = cuesFromTimeline({ beats: [
    { id: '01-open', start: 0, end: 3, caption: 'Meet Ledgerly' },
  ] });
  assert.equal(cues[0].voice, null);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test core/subtitles.test.mjs`
Expected: FAIL — `undefined !== 'customer'`.

- [ ] **Step 3: Write the implementation**

In `core/subtitles.mjs`, in `cuesFromTimeline`, change the push to:

```javascript
    // The role that speaks this line, or null for the profile's own voice.
    // Carried on the cue rather than looked up later because narrate keys its
    // clip cache on the resolved voice, and the cue is what it iterates.
    cues.push({ id: beat.id, start, end, text, voice: beat.voice ?? null });
```

Update the JSDoc above `cuesFromTimeline` from `` `{ id, start, end, text }` `` to `` `{ id, start, end, text, voice }` ``.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test core/subtitles.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add core/subtitles.mjs core/subtitles.test.mjs
git commit -m "feat: cues carry the role that speaks them

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01TZvpgauR3V5QkoxJoTAD5s"
```

---

### Task 4: Collapse, and the `--save` refusal

**Files:**
- Modify: `core/voice.mjs` (add `collapsesCast`)
- Modify: `cli.mjs` (the `revoice --save` branch, around line 687)
- Test: `core/voice.test.mjs`

**Interfaces:**
- Consumes: `resolveCast` from Task 1.
- Produces: `collapsesCast(opts, narration)` → `boolean`, used by `core/narrate.mjs` (Task 5).

- [ ] **Step 1: Write the failing tests**

Append to `core/voice.test.mjs`:

```javascript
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
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test core/voice.test.mjs`
Expected: FAIL — `collapsesCast is not exported`.

- [ ] **Step 3: Write the implementation**

In `core/voice.mjs`:

```javascript
/**
 * Whether this run's flags flatten a cast to a single voice.
 *
 * Mirrors the `overridden` test in core/narrate.mjs's own resolveVoice, and
 * for the same reason: a voice name belongs to an engine, and a cast of
 * Kokoro roles means nothing once the run is `say`. Typing a flag is the
 * loudest thing you can do, so it wins outright — but narrate reports the
 * collapse, because a conversation silently becoming a monologue is exactly
 * the class of silent mismatch this module exists to prevent.
 */
export function collapsesCast(opts = {}, narration = {}) {
  if (opts.voice) return true;
  return Boolean(opts.provider && opts.provider !== 'auto'
    && narration.provider && opts.provider !== narration.provider);
}
```

In `cli.mjs`, at the top of the `if (flags.save) {` branch (before `setNarrationVoice` is called):

```javascript
      // A cast cannot be saved away by accident. `--save` writes ONE resolved
      // voice into the narration block; doing that after a collapse would
      // leave narration.cast in the file, outranked and unused, and the next
      // build would quietly be a monologue. Five seconds of hand-editing beats
      // a video that stopped holding a conversation without saying so.
      if (profile.narration?.cast && Object.keys(profile.narration.cast).length > 0) {
        throw new Error(
          'revoice --save refuses to write over a cast: this profile defines '
          + `${Object.keys(profile.narration.cast).join(', ')} in narration.cast, and --save `
          + 'would leave them unused.\n'
          + '  Re-voice without --save to hear it, then edit narration.cast in profile.mjs.');
      }
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test core/voice.test.mjs && node --test core/cli.test.mjs && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add core/voice.mjs core/voice.test.mjs cli.mjs
git commit -m "feat: an explicit voice collapses the cast, and --save refuses to bury one

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01TZvpgauR3V5QkoxJoTAD5s"
```

---

### Task 5: `narrate` speaks the cast

The load-bearing task. Every provider the run needs is resolved before the first clip is written, and each engine is driven once.

**Files:**
- Modify: `core/narrate.mjs` (`clipName`, `synthesizeAll`, `runNarrate`)
- Test: `core/narrate.test.mjs`

**Interfaces:**
- Consumes: `resolveCast`, `speakerFor`, `castSummary` from Task 1; `cue.voice` from Task 3.
- Produces:
  - `clipName(cue, speaker, rate)` — note the signature change: `(cue, voice, rate, providerName)` becomes `(cue, {provider, voice}, rate)`
  - `planSpeakers(cues, cast)` → `[{ cue, speaker }]`, throwing on the first unknown role
  - `work/narration.json` entries gain `provider` and `voice`

- [ ] **Step 1: Write the failing tests**

Append to `core/narrate.test.mjs`:

```javascript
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
```

Extend that file's imports:

```javascript
import { DEFAULTS, resolveVoice, clipName, planSpeakers } from './narrate.mjs';
import { resolveCast } from './cast.mjs';
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test core/narrate.test.mjs`
Expected: FAIL — `clipName` and `planSpeakers` are not exported.

- [ ] **Step 3: Write the implementation**

In `core/narrate.mjs`, add to the imports:

```javascript
import { resolveCast, speakerFor, collapseCast, castSummary, isMixed } from './cast.mjs';
```

Replace `clipName` with:

```javascript
/**
 * Cache key: re-synthesising an unchanged line is a needless API call.
 *
 * Keyed on the SPEAKER, not on the run's single voice — with a cast, moving a
 * line from the narrator to the customer must re-synthesise it rather than
 * silently reuse the narrator's audio.
 */
export function clipName(cue, speaker, rate) {
  const h = createHash('sha1')
    .update(`${cue.text} ${speaker.voice ?? ''} ${rate} ${speaker.provider ?? ''}`)
    .digest('hex').slice(0, 10);
  return `${cue.id}-${h}.wav`;
}

/**
 * Who speaks each cue, resolved in one pass before anything is written.
 *
 * One pass and not lazily per clip, so a typo in the last beat's role fails
 * the run having synthesised nothing — the same reason the providers are
 * resolved up front.
 */
export function planSpeakers(cues, cast) {
  return cues.map((cue) => ({ cue, speaker: speakerFor(cue, cast) }));
}
```

Replace `synthesizeAll` with:

```javascript
/**
 * Synthesise the missing clips, one pass per ENGINE.
 *
 * Grouped by provider because a provider that exposes synthesizeBatch pays
 * some large fixed cost per process — Kokoro builds a ~300MB ONNX graph — and
 * a cast of three Kokoro voices must still cost one process, not three.
 * `local.mjs`'s batch already takes a per-job voice; say and cloud are per
 * line anyway.
 *
 * @param jobs [{ cue, speaker, rawPath }]
 * @param providers Map<string, provider module>  resolved by the caller
 */
async function synthesizeAll(providers, jobs, opts) {
  const byProvider = new Map();
  for (const j of jobs) {
    // Always a real name: `planned` resolves every speaker's provider against
    // the run's before a job is built, so there is no empty bucket to guard.
    if (!byProvider.has(j.speaker.provider)) byProvider.set(j.speaker.provider, []);
    byProvider.get(j.speaker.provider).push(j);
  }
  for (const [name, group] of byProvider) {
    const provider = providers.get(name);
    if (typeof provider.synthesizeBatch === 'function') {
      await provider.synthesizeBatch(
        group.map((j) => ({ text: j.cue.text, voice: j.speaker.voice, outPath: j.rawPath })),
        opts);
      continue;
    }
    for (const j of group) {
      await provider.synthesize({
        text: j.cue.text, voice: j.speaker.voice, rate: opts.rate,
        outPath: j.rawPath, config: opts.config,
      });
    }
  }
}
```

In `runNarrate`, replace the block from `const provider = resolveProvider(...)` down to the `log('▸ voice: …')` line with:

```javascript
  const provider = resolveProvider(opts.provider ?? DEFAULTS.provider, config);

  const picked = resolveVoice(opts, config, provider);
  if (picked.dropped) {
    log(`  ▸ ignoring the profile's "${picked.dropped}" — that is a ${config.provider} voice, ` +
        `and this run is ${provider.name}`);
  }

  // The cast, or a cast of zero — a profile with no `cast` resolves to exactly
  // the single speaker it produces today.
  let cast = resolveCast({ ...config, provider: provider.name, voice: picked.voice });

  // An explicit --voice/--provider means "give me the single-voice version".
  // Said out loud: silently flattening a conversation is the failure this
  // whole module refuses elsewhere. See core/voice.mjs collapsesCast.
  if (cast.size > 0 && collapsesCast(opts, config)) {
    cast = collapseCast(cast, { provider: provider.name, voice: picked.voice });
    log(`  ▸ cast of ${cast.size} overridden — every line in ` +
        `${provider.name}/${picked.voice ?? 'default'}`);
  }

  const planned0 = planSpeakers(cues, cast);

  // Every engine the cast needs, resolved BEFORE anything is written — a run
  // that is going to fail on a missing API key must fail having synthesised
  // nothing, rather than leaving half its outputs for the next stage to pick
  // up as if they were whole.
  const providers = new Map([[provider.name, provider]]);
  for (const { speaker } of planned0) {
    const name = speaker.provider ?? provider.name;
    if (!providers.has(name)) providers.set(name, resolveProvider(name, config));
  }

  const voice = picked.voice;
  log(`▸ voice: ${castSummary(cast)} at ${rate} wpm, base ${duration.toFixed(3)}s`);
```

Add the collapse predicate from Task 4:

```javascript
import { collapsesCast } from './voice.mjs';
```

Replace the `planned` construction and the `missing`/`synthesizeAll` call with:

```javascript
  const planned = planned0.map(({ cue, speaker }) => {
    const resolved = { provider: speaker.provider ?? provider.name, voice: speaker.voice };
    const rawName = clipName(cue, resolved, rate);
    keep.add(rawName);
    return { cue, speaker: resolved, rawPath: join(clipDir, rawName) };
  });

  const missing = planned.filter((p) => !existsSync(p.rawPath));
  const cached = planned.length - missing.length;
  if (missing.length > 0) {
    log(`  synthesising ${missing.length} line(s)` + (cached ? `, ${cached} cached` : ''));
    await synthesizeAll(providers, missing, { rate, config });
  } else {
    log(`  all ${planned.length} line(s) unchanged — reusing cached audio`);
  }
```

In the `for (const [i, { cue, rawPath }] of planned.entries())` loop, destructure `speaker` too and add it to the report entry:

```javascript
    report.push({
      id: cue.id, start: cue.start, text: cue.text,
      // Who spoke it. The report is how a mixed cast is audited without
      // listening to the whole cut.
      provider: speaker.provider, voice: speaker.voice,
      spoken: Number(spoken.toFixed(3)), room: Number(room[i].toFixed(3)),
      tempo: fit.factor, overrun: fit.overrun,
    });
```

In the `--dry-run` branch, print the speaker so a dry run is worth running on a cast:

```javascript
    for (const [i, { cue, speaker }] of planned0.entries()) {
      log(`  ${String(cue.id).padEnd(12)} ${cue.start.toFixed(2)}s  ${room[i].toFixed(2)}s room  ` +
          `${speaker.provider ?? provider.name}/${speaker.voice ?? 'default'}  ` +
          `"${cue.text.slice(0, 52)}"`);
    }
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test core/narrate.test.mjs && npm test`
Expected: PASS. Then `wc -l core/narrate.mjs` — if it is over 300, move `planSpeakers` and `synthesizeAll` into `core/cast.mjs` and `core/narrate-synth.mjs` respectively rather than letting the file grow.

- [ ] **Step 5: Commit**

```bash
git add core/narrate.mjs core/narrate.test.mjs
git commit -m "feat: narrate speaks a cast, one pass per engine

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01TZvpgauR3V5QkoxJoTAD5s"
```

---

### Task 6: Level the clips, so two engines are one video

`mixGraph` loudnorms the finished mix, which sets the programme level and cannot bring two engines level with each other. Its own comment records Kokoro measuring 5.7 dB under macOS `say` on the same seven lines.

**Files:**
- Modify: `core/audio.mjs` (`applyTempo`, plus `TARGET_LUFS`, `gainFor`, `parseIntegratedLufs`, `measureLoudness`)
- Modify: `core/narrate.mjs` (measure and pass the gain, gated on `isMixed`)
- Create: `core/audio.test.mjs` — **there is no audio test file today**; `fitTempo` and `mixGraph` are tested from `core/narrate.test.mjs`. Leave those where they are; this new file covers the levelling arithmetic only.

**Interfaces:**
- Consumes: `isMixed` from Task 1; `planned` from Task 4.
- Produces:
  - `TARGET_LUFS` = `-16`
  - `gainFor(measuredLufs, target = TARGET_LUFS)` → `number` (dB, clamped to ±12, `0` when not finite)
  - `parseIntegratedLufs(stderr)` → `number | null`
  - `measureLoudness(path)` → `number | null`
  - `applyTempo(inPath, outPath, factor, gainDb = 0)`

- [ ] **Step 1: Write the failing tests**

Create `core/audio.test.mjs`:

```javascript
/**
 * Levelling one clip before the mix.
 *
 * loudnorm runs on the MIXED track (see mixGraph), so it sets the programme
 * level and cannot bring two engines level with each other — the arithmetic
 * that can is here, and it is pure so it needs no ffmpeg to assert.
 *
 *   node --test core/audio.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gainFor, parseIntegratedLufs } from './audio.mjs';

test('a quiet clip is brought up to the target', () => {
  // Kokoro measured 5.7 dB under say on the same lines. Without this, how
  // loud a speaker is depends on which engine their role was cast from.
  assert.equal(gainFor(-21.7, -16), 5.7);
});

test('a loud clip is brought down', () => {
  assert.equal(gainFor(-12, -16), -4);
});

test('a clip already at the target is left alone', () => {
  assert.equal(gainFor(-16, -16), 0);
});

test('silence is not amplified by 54 dB', () => {
  // ebur128 reports -70 LUFS (or -inf) for a clip with nothing in it. The
  // honest gain is enormous and the honest result is amplified room noise,
  // so the clamp is the answer rather than the arithmetic.
  assert.equal(gainFor(-70, -16), 12);
  assert.equal(gainFor(-Infinity, -16), 0);
  assert.equal(gainFor(null, -16), 0);
});

test('the integrated loudness is read from ffmpeg\'s summary', () => {
  // ebur128 prints a running I: for every window and once more in the
  // Summary. The LAST one is the integrated figure for the whole clip;
  // taking the first reads a fraction of a second of it.
  const stderr = [
    '[Parsed_ebur128_0 @ 0x1] t: 0.4 M: -22.1 S: -120.7 I: -30.0 LUFS',
    '[Parsed_ebur128_0 @ 0x1] t: 1.4 M: -19.8 S: -21.0 I: -21.7 LUFS',
    '[Parsed_ebur128_0 @ 0x1] Summary:',
    '  Integrated loudness:',
    '    I:         -21.7 LUFS',
    '    Threshold: -31.9 LUFS',
  ].join('\n');
  assert.equal(parseIntegratedLufs(stderr), -21.7);
});

test('unreadable ffmpeg output is null, never a guessed level', () => {
  assert.equal(parseIntegratedLufs(''), null);
  assert.equal(parseIntegratedLufs('ffmpeg: no such file'), null);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test core/audio.test.mjs`
Expected: FAIL — `gainFor is not exported`.

- [ ] **Step 3: Write the implementation**

In `core/audio.mjs`:

```javascript
/**
 * What a single clip is levelled to before the mix.
 *
 * The same figure LOUDNORM targets for the finished programme, so a levelled
 * mix of levelled clips is already at target and the final pass has almost
 * nothing left to do.
 */
export const TARGET_LUFS = -16;

/** Beyond this, a "correction" is amplified room noise. */
const MAX_GAIN_DB = 12;

/**
 * The flat gain that puts a measured clip at the target.
 *
 * A flat gain and not a per-clip `loudnorm`: single-pass loudnorm over a
 * two-second line is unreliable and compresses the delivery, while this is
 * arithmetic and therefore testable. Silence measures -70 LUFS (or -inf), for
 * which the honest gain is enormous and the honest result is noise — so it
 * clamps, and an unreadable measurement is 0 rather than a guess.
 */
export function gainFor(measuredLufs, target = TARGET_LUFS) {
  if (!Number.isFinite(measuredLufs)) return 0;
  const raw = target - measuredLufs;
  const clamped = Math.max(-MAX_GAIN_DB, Math.min(MAX_GAIN_DB, raw));
  return Number(clamped.toFixed(1));
}

/**
 * The integrated loudness in ffmpeg's ebur128 output.
 *
 * The LAST `I:` is the figure for the whole clip — ebur128 prints a running
 * one per window and repeats the final value in its Summary. Taking the first
 * would level every clip against its own opening syllable.
 */
export function parseIntegratedLufs(stderr) {
  const all = [...String(stderr || '').matchAll(/I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/g)];
  if (all.length === 0) return null;
  const last = Number.parseFloat(all.at(-1)[1]);
  return Number.isFinite(last) ? last : null;
}

/** Measure one clip. Returns null rather than throwing — see gainFor. */
export function measureLoudness(path) {
  const r = spawnSync('ffmpeg',
    ['-hide_banner', '-nostats', '-i', path, '-af', 'ebur128', '-f', 'null', '-'],
    { encoding: 'utf8' });
  if (r.error) throw new Error(`audio: could not run ffmpeg — ${r.error.message}`);
  return parseIntegratedLufs(r.stderr);
}
```

Replace `applyTempo` with:

```javascript
/**
 * @param gainDb  levelling for a mixed-cast run; 0 leaves the chain exactly
 *                as it was, so a single-voice video is byte-identical.
 */
export function applyTempo(inPath, outPath, factor, gainDb = 0) {
  const filters = [];
  if (factor !== 1) filters.push(`atempo=${factor}`);
  if (gainDb !== 0) filters.push(`volume=${gainDb}dB`);
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', inPath];
  if (filters.length > 0) args.push('-filter:a', filters.join(','));
  args.push('-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', outPath);
  const r = spawnSync('ffmpeg', args, { encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(
      `audio: atempo=${factor}${gainDb ? ` volume=${gainDb}dB` : ''} failed on ${inPath} ` +
      `— ${(r.stderr || '').trim()}`);
  }
  return outPath;
}
```

In `core/narrate.mjs`, add `measureLoudness, gainFor` to the `./audio.mjs` import, and inside the fitting loop, before `applyTempo`:

```javascript
    // Levelled only when the run actually mixes voices. Engines disagree
    // about level by a lot — the comment on LOUDNORM records Kokoro at 5.7 dB
    // under `say` — and loudnorm on the MIXED track cannot correct that,
    // because it moves the whole programme together. A single-voice run skips
    // this entirely and keeps exactly today's audio.
    const gain = mixed ? gainFor(measureLoudness(rawPath)) : 0;
    const fitName = `${basename(rawPath).replace(/\.wav$/, '')}@${fit.factor}` +
      `${gain ? `g${gain}` : ''}.wav`;
```

and change the call to `applyTempo(rawPath, fitPath, fit.factor, gain)`. Define `mixed` once, above the loop:

```javascript
  const mixed = isMixed(planned.map((p) => p.speaker));
  if (mixed) log('  ▸ levelling each line to -16 LUFS — this cut mixes voices');
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test core/audio.test.mjs && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add core/audio.mjs core/audio.test.mjs core/narrate.mjs
git commit -m "feat: level each line when a cut mixes voices

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01TZvpgauR3V5QkoxJoTAD5s"
```

---

### Task 7: `doctor` refuses a broken cast in a second

`doctor` exists so a bad selector or a missing binary costs a second rather than 40s into a recording. A pinned voice that is not installed fails at *narrate* — after the capture, the expensive part — and a cast multiplies the ways to reach that.

**Files:**
- Modify: `core/doctor.mjs` (`narrationCheck`, and its call site around line 120)
- Test: `core/doctor.test.mjs`

**Interfaces:**
- Consumes: `resolveCast` from Task 1; `voicesFor` from `core/tts/index.mjs`.
- Produces: `narrationCheck(profile)` → `{ line, problem? }` — same shape, now cast-aware. `problem` is what makes `doctor` exit non-zero.

- [ ] **Step 1: Write the failing tests**

Append to `core/doctor.test.mjs`:

```javascript
test('the narration line names the whole cast', () => {
  const { line } = narrationCheck({ narration: {
    enabled: true, provider: 'say', voice: 'Samantha',
    cast: { customer: { voice: 'Daniel' } },
  }, spec: { beats: [] } });
  assert.match(line, /say\/Samantha/);
  assert.match(line, /say\/Daniel/);
});

test('a beat naming a role the cast lacks is a problem, before any capture', () => {
  // Caught here it costs a second. Caught at narrate it costs the recording.
  const { problem } = narrationCheck({
    narration: { enabled: true, provider: 'say', voice: 'Samantha', cast: { customer: { voice: 'Daniel' } } },
    spec: { beats: [{ id: '30-ask', action: 'hold', voice: 'custmer' }] },
  });
  assert.match(problem, /30-ask/);
  assert.match(problem, /customer/);
});

test('a cast voice missing from an enumerable roster is a problem', () => {
  // The trap run-cofisample/SKILL.md already records against the demo
  // profile's pinned Kokoro voice, multiplied by the size of the cast.
  const { problem } = narrationCheck({
    narration: { enabled: true, provider: 'say', voice: 'Samantha', cast: { customer: { voice: 'Nonesuch' } } },
    spec: { beats: [] },
  });
  assert.match(problem, /Nonesuch/);
});

test('a profile with no cast reports exactly what it reported before', () => {
  const { line, problem } = narrationCheck({
    narration: { enabled: true, provider: 'say', voice: 'Samantha' },
    spec: { beats: [] },
  });
  assert.equal(problem, undefined);
  assert.match(line, /^say\/Samantha at 170 wpm$/);
});
```

If `core/doctor.test.mjs` does not already import `narrationCheck`, add it.

**Note for the implementer:** these tests call `say`, which exists only on macOS. If the suite must pass on Linux, guard the two `say`-specific tests with `{ skip: process.platform !== 'darwin' }` — the same accommodation `core/tts/voice-info.test.mjs` already makes.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test core/doctor.test.mjs`
Expected: FAIL — the line names one voice, and `problem` is `undefined` in the two refusal cases.

- [ ] **Step 3: Write the implementation**

In `core/doctor.mjs`, add to the imports:

```javascript
import { resolveCast, castSummary } from './cast.mjs';
import { voicesFor } from './tts/index.mjs';
```

Replace `narrationCheck` with:

```javascript
export function narrationCheck(profile) {
  const n = profile.narration || {};
  if (!n.enabled) return { line: 'off (set narration.enabled in profile.mjs)' };
  try {
    const provider = resolveProvider(n.provider ?? 'auto', n);
    const voice = n.voice || provider.DEFAULT_VOICE || 'default';
    const cast = resolveCast({ ...n, provider: provider.name, voice });
    const line = `${castSummary(cast)} at ${n.rate ?? 170} wpm`;
    if (cast.size === 0) return { line };
    // Every check below costs no browser and no recording, which is the whole
    // reason doctor runs first: a cast fault otherwise surfaces at narrate,
    // after the capture.
    const problem = castProblem(cast, profile.spec?.beats || [], n);
    return problem ? { line, problem } : { line };
  } catch (err) {
    // Strip the layers of "tts: provider X is not usable here —" so the fix
    // itself is the first thing read.
    const why = err.message
      .replace(/^tts: /, '')
      .replace(/^provider "[^"]*" is not usable here — /, '');
    return { line: `UNUSABLE — ${why}`, problem: `narration is enabled but ${why}` };
  }
}

/**
 * The first thing wrong with a cast, or null.
 *
 * Three faults, all of which fail at narrate today — after the capture, which
 * is the expensive part: an engine that is not installed here, a beat naming a
 * role that does not exist, and a voice id missing from a roster that can be
 * enumerated. A roster that comes back empty means the engine cannot list
 * itself (ElevenLabs ids), never "that voice is absent", so it is not checked.
 */
function castProblem(cast, beats, config) {
  for (const [role, speaker] of cast.roles) {
    let provider;
    try {
      provider = resolveProvider(speaker.provider ?? 'auto', config);
    } catch (err) {
      return `narration.cast.${role} wants ${speaker.provider}, but ${err.message
        .replace(/^tts: /, '')}`;
    }
    if (!speaker.voice) continue;
    const roster = voicesFor(provider, config);
    if (roster.length === 0) continue;
    if (!roster.some((v) => v.id === speaker.voice)) {
      return `narration.cast.${role} names the voice "${speaker.voice}", which `
        + `${provider.name} does not have installed here. `
        + `It would fail at narrate, after the capture.`;
    }
  }
  const known = new Set(cast.roles.keys());
  for (const b of beats) {
    if (b.voice && !known.has(b.voice)) {
      return `beat "${b.id}" asks for the voice "${b.voice}", which narration.cast does not `
        + `define. Roles it defines: ${[...known].join(', ')}.`;
    }
  }
  return null;
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test core/doctor.test.mjs && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add core/doctor.mjs core/doctor.test.mjs
git commit -m "feat: doctor refuses a broken cast before the capture, not after

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01TZvpgauR3V5QkoxJoTAD5s"
```

---

### Task 8: The role picker in the beats panel

**Files:**
- Modify: `core/server.mjs:178-182` (the `/api/voices` handler)
- Modify: `web/beats-fields.js`
- Modify: `web/index.html` (the beat row template) and `web/beats.js` (wiring)
- Test: `web/beats-fields.test.mjs`

**Interfaces:**
- Consumes: nothing from earlier tasks — this reads `narration.cast` through the API.
- Produces:
  - `GET /api/voices` → `{ providers: [...], cast: string[] }`
  - `readVoice(beat)` → `string` (`''` for the profile voice)
  - `writeVoice(beat, role)` — deletes the key for `''`, never writes an empty string

- [ ] **Step 1: Write the failing tests**

Append to `web/beats-fields.test.mjs`:

```javascript
test('a beat with no role reads as the profile voice, not as a role called ""', () => {
  assert.equal(readVoice({ id: '01-open' }), '');
});

test('a beat carrying a role reads it back', () => {
  assert.equal(readVoice({ id: '30-ask', voice: 'customer' }), 'customer');
});

test('choosing the profile voice deletes the key rather than writing an empty one', () => {
  // Same rule writeNarration follows: an empty string is a value, and
  // speakerFor would look up a role named "" and refuse the whole run.
  const beat = { id: '30-ask', voice: 'customer' };
  writeVoice(beat, '');
  assert.equal('voice' in beat, false);
});

test('a chosen role is written verbatim', () => {
  const beat = { id: '30-ask' };
  writeVoice(beat, 'customer');
  assert.equal(beat.voice, 'customer');
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test web/beats-fields.test.mjs`
Expected: FAIL — `readVoice`/`writeVoice` are not exported.

- [ ] **Step 3: Write the implementation**

In `web/beats-fields.js`:

```javascript
/**
 * Which cast role speaks a beat — a ROLE name, never an engine's voice id.
 * The picker offers what narration.cast defines, so beats.json stays
 * portable to a machine where that engine is not installed.
 *
 * '' means the profile's own voice, and it deletes the key. An empty string
 * written into beats.json is a role named "", which narrate refuses — the
 * same trap writeNarration avoids with an empty spoken line.
 */
export function readVoice(beat) {
  return typeof beat?.voice === 'string' ? beat.voice : '';
}

export function writeVoice(beat, role) {
  const name = String(role ?? '').trim();
  if (name) beat.voice = name;
  else delete beat.voice;
}
```

In `core/server.mjs`, change the `/api/voices` handler to carry the cast:

```javascript
  if (req.method === 'GET' && url.pathname === '/api/voices') {
    // voiceReport never throws and never invents: an engine that cannot
    // enumerate answers [], which the picker reads as "type a name".
    // The cast rides along because it is narration config too, and this is
    // the endpoint that already has the profile's narration block open. It
    // must NOT go on /api/beats: that route answers beats.json verbatim and
    // PUTs it straight back, so an extra key there would be written into the
    // user's script.
    const narration = await narrationConfigFor(q.get('profile'));
    return json(res, 200, {
      providers: voiceReport(narration),
      cast: Object.keys(narration?.cast || {}),
    });
  }
```

In `web/index.html`, inside the beat row template beside the narration field, add:

```html
          <label class="pick beatvoice" hidden>Voice
            <select class="voicerole" aria-label="Which cast role speaks this beat"></select>
          </label>
```

In `web/beats.js`, where each beat row is built, populate and wire it — and keep the whole control hidden when the profile has no cast, because a picker with one option is a control that cannot do anything:

```javascript
  // Hidden entirely on a profile with no cast: a select whose only option is
  // "the profile voice" is a control that does nothing, and a control that
  // does nothing reads as a broken one.
  const roles = state.cast || [];
  const voiceWrap = row.querySelector('.beatvoice');
  if (roles.length > 0) {
    const sel = row.querySelector('.voicerole');
    sel.innerHTML = '';
    for (const [value, label] of [['', 'the profile voice'], ...roles.map((r) => [r, r])]) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = label;
      sel.append(opt);
    }
    sel.value = readVoice(beat);
    sel.onchange = () => { writeVoice(beat, sel.value); markDirty(); };
    voiceWrap.hidden = false;
  }
```

Store the roster in `state.cast` where `loadVoicePicker` already reads `/api/voices` (`web/voice-picker.js`), so the beats panel and the voice panel share one fetch:

```javascript
    const report = await api(`/api/voices${qs}`);
    // Shared so the beats panel's role picker does not fetch this twice.
    if (ids.scoped !== false) state.cast = report.cast || [];
    options = voiceOptions(report);
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test web/beats-fields.test.mjs && npm test && npm run typecheck`
Expected: PASS.

Then drive it, because **no test in this repo executes the browser half**:

```bash
node .claude/skills/run-cofisample/driver.mjs ui
```

Open `out/web-ui.png` and confirm the beat rows show no Voice control against a profile with no cast.

- [ ] **Step 5: Commit**

```bash
git add core/server.mjs web/beats-fields.js web/beats-fields.test.mjs web/beats.js web/index.html web/voice-picker.js
git commit -m "feat: pick a beat's cast role in the beats panel

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01TZvpgauR3V5QkoxJoTAD5s"
```

---

### Task 9: Document it, and hear it

The docs are part of the feature here: `CLAUDE.md` is what the next agent reads instead of re-deriving the rules, and the loudness claim is only true if someone listens.

**Files:**
- Modify: `CLAUDE.md` (after the "Voice rosters include gender and locale" subsection)
- Modify: `core/scaffold.mjs` (the `narration` comment block)
- Test: a real two-engine render (manual, recorded in the commit message)

**Interfaces:**
- Consumes: everything above.
- Produces: no code interface.

- [ ] **Step 1: Build a two-voice profile and render it**

Against the bundled demo app, edit its `profile.mjs` narration block to:

```javascript
  narration: {
    enabled: true,
    provider: 'local',
    voice: 'af_heart',
    cast: { customer: { provider: 'say', voice: 'Daniel' } },
  },
```

Give two beats `"voice": "customer"` in its `beats.json`, then:

```bash
./scripts/cofisample doctor --profile profiles/demo-app
node .claude/skills/run-cofisample/driver.mjs pipeline
```

Expected: `doctor` prints a `narration` line naming both speakers; the narrate stage logs `▸ levelling each line to -16 LUFS — this cut mixes voices`; `work/narration.json` shows `provider`/`voice` per cue.

- [ ] **Step 2: Listen to it**

Play `dist/hero.mp4`. The two speakers must sit at the same level — that is the only check that proves Task 6 did anything. If one is quieter, `parseIntegratedLufs` is reading the wrong `I:` (the running one, not the Summary's) and Task 6's test for it is passing on synthetic input.

- [ ] **Step 3: Write the documentation**

In `CLAUDE.md`, after the gender/locale subsection:

```markdown
### A video can hold two speakers

`narration.cast` in a profile names roles — `{ customer: { provider: 'say',
voice: 'Daniel' } }` — and a beat says `"voice": "customer"`. Beats name a
**role, never a voice id**: `beats.json` is the script, and it has to survive
both a machine without Kokoro and a `--provider say` that collapses the cast.
A member may omit `provider` and inherit the profile's.

An unknown role is **refused**, never narrated by the default — `doctor`
catches it in a second rather than at narrate, after the capture. An explicit
`--voice`/`--provider` collapses the cast to one voice and says so;
`revoice --save` refuses while a cast exists, because it would leave
`narration.cast` in the file, outranked and unused.

Roles may span engines, and engines disagree about level by a lot — Kokoro
measured 5.7 dB under macOS `say`. `loudnorm` runs on the MIXED track, so it
moves the whole programme together and cannot correct that. Each clip is
therefore levelled to -16 LUFS with a measured flat gain, **only on a run that
mixes voices**, so a single-voice cut keeps exactly the audio it had.

Two speakers *inside one beat* is not supported: `narration` is a string, and
an array is the reserved second slice.
```

In `core/scaffold.mjs`, add to the `narration` comment block, before the closing of the comment:

```javascript
  // A second voice: `cast: { customer: { voice: 'am_michael' } }` here, and
  // `"voice": "customer"` on a beat. A cast member may name its own
  // `provider` too — `doctor` checks every role before anything is filmed.
```

- [ ] **Step 4: Verify**

Run: `npm test && npm run typecheck && node .claude/skills/run-cofisample/driver.mjs smoke`
Expected: PASS, exit 0.

- [ ] **Step 5: Commit**

```bash
git add CLAUDE.md core/scaffold.mjs
git commit -m "docs: two speakers in one video

Verified on a two-engine render: Kokoro narrator + say customer, both
at -16 LUFS in dist/hero.mp4.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01TZvpgauR3V5QkoxJoTAD5s"
```

---

## Spec coverage

| Spec section | Task |
|---|---|
| Data model (`narration.cast`, beat `voice`, inheritance, no default `narrator`) | 1, 2 |
| The chain, hops 1–5 | 2, 3, 1, 5, 5 |
| `narration.json` gains provider/voice | 5 |
| Loudness (`gainFor`, `measureLoudness`, `applyTempo` gain, the mixed gate) | 6 |
| Precedence and collapse | 4 (predicate), 5 (applied + logged) |
| `revoice --save` refused with a cast | 4 |
| Doctor's three refusals | 7 |
| Beats panel role select; cast authoring stays in `profile.mjs` | 8 |
| `core/script/apply.mjs` stays a four-field whitelist | *no task — the spec's decision is to change nothing* |
| The second slice (in-beat exchanges, `--cast-voice`, timbre) | *out of scope, documented in Task 9* |
