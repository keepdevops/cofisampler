# Gender-Aware Voice Roster Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a narration voice be chosen by gender, by teaching `core/tts/` what it can honestly know about each voice — and refusing to invent the rest.

**Architecture:** Each provider's `voices(config)` stops returning bare strings and returns `{ id, gender, locale }`. Gender is parsed from Kokoro's own id convention (54/54), reported `unknown` everywhere else, and never guessed from a name. Both existing consumers change in the same commit as the shape.

**Tech Stack:** Node >= 18 ESM, `node:test` + `node:assert/strict`, bash (the wizard's TSV heredoc), `playwright-core` for the browser half.

**Spec:** `docs/superpowers/specs/2026-09-02-voice-roster-gender-design.md`

## Global Constraints

- Node >= 18. ESM only. **No new npm dependencies.**
- `npm test` must pass with **no browser, no network, no API key, and no TTS engine installed**. It is currently **1584 passing, 0 failing**.
- `gender` is exactly `'female' | 'male' | 'unknown'`. `locale` is BCP-47 with a **hyphen** (`en-US`, never `en_US`) or `null` — never `''`. Absent and empty must not look alike.
- **Never guess gender from a name.** See the spec's own section; a test pins every `say` voice to `'unknown'`.
- An id matching no known pattern is still **listed**, reporting `unknown`/`null`. A future voice with a new prefix must remain selectable.
- Files stay near 250–300 LOC.
- Comments explain *why*, in each file's existing voice, which argues from real failures. Error messages name the fix.
- `web/*.js` is never executed by `npm test`. Confidence there means driving a browser.
- Do not push. Commit after each task, named paths only — **never `git add -A`**; a parallel session has uncommitted work in this tree.

### Files another session owns

`core/tts/*.mjs` and `scripts/cofisample-*.sh` carry that session's uncommitted edits. This plan **must** modify `core/tts/local.mjs`, `say.mjs`, `cloud.mjs`, `index.mjs` and `scripts/cofisample-voice.sh` — that was agreed before the spec was written. Rules:

- Read `git diff <file>` before touching one, so you know what must survive.
- Commit **only** your own hunks. If `git add <path>` would sweep their edits, stash theirs (`git stash push -- <paths>`), make your change, commit, `git stash pop`, then **verify their edits came back**.
- If a pop conflicts, STOP and report. `git stash list` still holds them.

### Two corrections to the spec, verified against the code

1. **OpenAI ships 10 voices, not 6.** `core/tts/cloud.mjs`'s `voices()` returns `alloy, ash, ballad, coral, echo, fable, nova, onyx, sage, shimmer`. The spec's table says 6. The count changes nothing about the design — all ten report `unknown` — but do not "fix" the list to match the spec.
2. **`say`'s locale is already parsed adjacent to the name.** `core/tts/say.mjs`'s `voices()` does `l.split(/\s{2,}/)[0]`; the locale is `[1]` of that same split. No new parsing strategy is needed, just a wider read of a split that already happens.

---

### Task 1: The parsers, pure and alone

No contract change yet — just the two functions that know how to read an id and a `say` line, so they can be tested exhaustively before anything depends on them.

**Files:**
- Create: `core/tts/voice-info.mjs`
- Create: `core/tts/voice-info.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces:
```js
kokoroVoiceInfo(id)   -> { id, gender, locale }
sayVoiceLine(line)    -> { id, gender: 'unknown', locale } | null   // null = not a voice line
UNKNOWN_VOICE          // { gender: 'unknown', locale: null }, for providers that know nothing
```

- [ ] **Step 1: Write the failing tests**

`core/tts/voice-info.test.mjs`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kokoroVoiceInfo, sayVoiceLine } from './voice-info.mjs';

test('every Kokoro prefix on this machine maps to a gender', () => {
  // The 17 prefixes actually present in voices-v1.0.bin. The second character
  // is the gender; the first is the language.
  const cases = {
    af_heart: ['female', 'en-US'], am_michael: ['male', 'en-US'],
    bf_alice: ['female', 'en-GB'], bm_george: ['male', 'en-GB'],
    ef_dora: ['female', 'es'], em_alex: ['male', 'es'],
    ff_siwis: ['female', 'fr-FR'],
    hf_alpha: ['female', 'hi'], hm_omega: ['male', 'hi'],
    if_sara: ['female', 'it'], im_nicola: ['male', 'it'],
    jf_alpha: ['female', 'ja'], jm_kumo: ['male', 'ja'],
    pf_dora: ['female', 'pt-BR'], pm_alex: ['male', 'pt-BR'],
    zf_xiaobei: ['female', 'zh'], zm_yunjian: ['male', 'zh'],
  };
  for (const [id, [gender, locale]] of Object.entries(cases)) {
    assert.deepEqual(kokoroVoiceInfo(id), { id, gender, locale }, id);
  }
});

test('an id matching no pattern is still listed, as unknown', () => {
  // A future Kokoro release with a new prefix must stay SELECTABLE. Dropping
  // it would make a voice that exists impossible to choose, which is worse
  // than not knowing its gender.
  assert.deepEqual(kokoroVoiceInfo('qq_newvoice'),
    { id: 'qq_newvoice', gender: 'unknown', locale: null });
  assert.deepEqual(kokoroVoiceInfo('nounderscore'),
    { id: 'nounderscore', gender: 'unknown', locale: null });
});

test('locale is BCP-47 with a hyphen, never an underscore', () => {
  assert.equal(kokoroVoiceInfo('af_heart').locale, 'en-US');
  assert.equal(sayVoiceLine('Albert              en_US    # Hello!').locale, 'en-US');
});

test('a say line yields a name and a locale, and never a gender', () => {
  assert.deepEqual(sayVoiceLine('Albert              en_US    # Hello! My name is Albert.'),
    { id: 'Albert', gender: 'unknown', locale: 'en-US' });
  // Names with spaces and parentheses are real: macOS ships them.
  assert.deepEqual(sayVoiceLine('Grandma (English (UK))    en_GB    # Hello!'),
    { id: 'Grandma (English (UK))', gender: 'unknown', locale: 'en-GB' });
});

test('a blank or malformed line is not a voice', () => {
  assert.equal(sayVoiceLine(''), null);
  assert.equal(sayVoiceLine('   '), null);
});

test('gender is never inferred from a first name', () => {
  // The rule the spec argues for at length. These are real macOS voices whose
  // names carry a strong Western prior in one direction or another; all of
  // them must come back unknown. If this test ever goes red because someone
  // added a name table, read the spec's "We do not guess" section first.
  for (const name of ['Alice', 'Albert', 'Soumya', 'Aman', 'Amira', 'Alva']) {
    assert.equal(sayVoiceLine(`${name}    en_US    # hi`).gender, 'unknown', name);
  }
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `node --test core/tts/voice-info.test.mjs`
Expected: FAIL — `ERR_MODULE_NOT_FOUND`.

- [ ] **Step 3: Implement `core/tts/voice-info.mjs`**

```js
/**
 * What can be known about a voice, and what deliberately cannot.
 *
 * Kokoro names its voices `<lang><gender>_<name>` — af_heart, zm_yunjian — so
 * both facts are readable from the id itself, for all 54 of them, using the
 * vendor's own convention rather than a list we maintain.
 *
 * macOS `say` publishes a locale and NO gender, and this module refuses to
 * infer one from the name. That would mean a 184-entry name→gender table
 * spanning dozens of locales, misgendering real people — Soumya, Aman, Amira
 * are not decidable from a Western prior — and it would be ACTED ON: a wrong
 * gender label is worse than an absent one, because the user filters on it and
 * never sees what it hid.
 *
 * Pure, so every rule here is testable from plain strings.
 */

/** What a provider that knows nothing about a voice reports. */
export const UNKNOWN_VOICE = { gender: 'unknown', locale: null };

// First character of a Kokoro id → BCP-47. The vendor's own prefixes.
const KOKORO_LANG = {
  a: 'en-US', b: 'en-GB', e: 'es', f: 'fr-FR', h: 'hi',
  i: 'it', j: 'ja', p: 'pt-BR', z: 'zh',
};

export function kokoroVoiceInfo(id) {
  const m = /^([a-z])([fm])_/.exec(String(id || ''));
  // Unmatched ids are still LISTED, not dropped — see the test.
  if (!m) return { id, ...UNKNOWN_VOICE };
  return {
    id,
    gender: m[2] === 'f' ? 'female' : 'male',
    locale: KOKORO_LANG[m[1]] || null,
  };
}

export function sayVoiceLine(line) {
  // `say -v '?'` prints `Albert              en_US    # Hello!` — the same
  // two-or-more-spaces split say.mjs already used to take the name; the locale
  // is simply the next field of it.
  const parts = String(line || '').split(/\s{2,}/);
  const id = (parts[0] || '').trim();
  if (!id) return null;
  const raw = (parts[1] || '').trim();
  // Hyphen, not underscore: two engines publish locales and disagree on the
  // separator, and normalising here is the difference between a consumer
  // filtering on one form and one that must know which engine produced it.
  const locale = /^[a-z]{2,3}[_-][A-Za-z0-9]+$/.test(raw) ? raw.replace('_', '-') : null;
  return { id, gender: 'unknown', locale };
}
```

- [ ] **Step 4: Run the tests**

Run: `node --test core/tts/voice-info.test.mjs`
Expected: PASS, 6/6.

- [ ] **Step 5: Full suite, then commit**

Run: `npm test` — expected 1584 + 6, 0 fail.

```bash
git add core/tts/voice-info.mjs core/tts/voice-info.test.mjs
git commit -m "feat: what can be known about a voice, and what cannot

Kokoro names its voices <lang><gender>_<name>, so both facts come from
the vendor's own convention. say publishes a locale and no gender, and
this refuses to infer one from a first name: that is a 184-entry table
that misgenders real people, and it would be acted on."
```

---

### Task 2: Flip the contract, and both consumers with it

One commit, because an object array reaching an unchanged consumer renders `[object Object]`.

**Files:**
- Modify: `core/tts/local.mjs` (its `voices()`), `core/tts/say.mjs` (its `voices()`), `core/tts/cloud.mjs` (its `voices()`)
- Modify: `scripts/cofisample-voice.sh` (the node heredoc at ~line 94)
- Modify: `web/voice-picker.js` (`voiceOptions`, and wherever `voices` fills the datalist)
- Test: `core/tts/voices.test.mjs`, `web/voice-picker.test.mjs`

**Interfaces:**
- Consumes: `kokoroVoiceInfo`, `sayVoiceLine`, `UNKNOWN_VOICE` from Task 1.
- Produces: every provider's `voices(config)` returns `{ id, gender, locale }[]`. `voiceReport(config)` passes them through unchanged — it needs no edit, only a test.

- [ ] **Step 1: Read the other session's diffs first**

Run: `git diff core/tts/local.mjs core/tts/say.mjs core/tts/cloud.mjs core/tts/index.mjs scripts/cofisample-voice.sh`
Note what must survive your commit. If any hunk overlaps the lines you are about to change, STOP and report rather than guessing.

- [ ] **Step 2: Write the failing tests**

Append to `core/tts/voices.test.mjs`:

```js
import { voiceReport } from './index.mjs';
import * as local from './local.mjs';
import * as say from './say.mjs';
import * as cloud from './cloud.mjs';

test('every provider reports voices as { id, gender, locale }', () => {
  // Runs on a machine with NO engine installed: an empty roster is a pass for
  // that provider, but anything it DOES return must carry all three keys.
  for (const p of [local, say, cloud]) {
    for (const v of p.voices({})) {
      assert.equal(typeof v.id, 'string', `${p.name} id`);
      assert.ok(['female', 'male', 'unknown'].includes(v.gender), `${p.name} ${v.id} gender`);
      assert.ok(v.locale === null || typeof v.locale === 'string', `${p.name} ${v.id} locale`);
      assert.doesNotMatch(String(v.locale), /_/, 'locale uses hyphens');
    }
  }
});

test('cloud knows neither fact for any of its voices', () => {
  const saved = process.env.OPENAI_API_KEY;
  try {
    process.env.OPENAI_API_KEY = 'sk-test';
    const list = cloud.voices({});
    assert.ok(list.length > 0);
    for (const v of list) {
      assert.equal(v.gender, 'unknown', v.id);
      assert.equal(v.locale, null, v.id);
    }
  } finally {
    if (saved === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = saved;
  }
});

test('voiceReport passes the objects through untouched', () => {
  for (const p of voiceReport({})) {
    assert.ok(Array.isArray(p.voices));
    for (const v of p.voices) assert.equal(typeof v.id, 'string');
  }
});
```

- [ ] **Step 3: Run to verify they fail**

Run: `node --test core/tts/voices.test.mjs`
Expected: FAIL — `typeof v.id` is `'undefined'` because the entries are still strings.

- [ ] **Step 4: Change the three providers**

`core/tts/local.mjs` — its `voices()` currently returns `names.filter(...)`; map each through the parser:

```js
    return Array.isArray(names)
      ? names.filter((n) => typeof n === 'string').map(kokoroVoiceInfo)
      : [];
```

`core/tts/say.mjs` — the split it already does now yields both fields:

```js
  return r.stdout.split('\n').map(sayVoiceLine).filter(Boolean);
```

`core/tts/cloud.mjs` — the OpenAI list is ten ids; wrap each:

```js
  return vendor() === 'openai'
    // Ten ids and nothing else: OpenAI publishes no gender or locale for them,
    // and inventing either would be the guess voice-info.mjs exists to refuse.
    ? OPENAI_VOICES.map((id) => ({ id, ...UNKNOWN_VOICE }))
    : [];
```

Keep the existing id list exactly as it is — it has ten entries, and the spec's table saying six is wrong.

- [ ] **Step 5: Update the shell's TSV row**

In `scripts/cofisample-voice.sh`'s heredoc (~line 102), the `v` row becomes:

```js
        for (const v of p.voices) console.log(["v", p.name, v.id, v.gender, v.locale || ""].join("\t"));
```

Read the surrounding bash that consumes `v` rows and make sure extra columns do not break its field splitting — if it uses `cut -f3` or `IFS=$'\t' read -r kind provider id`, extra trailing fields are harmless; if it reads the line whole, adjust that read.

- [ ] **Step 6: Update the web picker**

In `web/voice-picker.js`, `voiceOptions` keeps its shape but the datalist needs ids. Wherever `voices` is written into the DOM, use `v.id`. Keep `freeText: !disabled && voices.length === 0` exactly as it is — an available engine with an empty roster still means "type a name".

- [ ] **Step 7: Run everything**

Run: `node --test core/tts/voices.test.mjs web/voice-picker.test.mjs && npm test`
Expected: PASS, and the suite up by the new tests with 0 failures.

- [ ] **Step 8: Prove the shell still works**

Run: `./scripts/cofisample ui` is interactive, so instead run the heredoc's own path:
```bash
node -e '(async () => {
  const { voiceReport } = await import("./core/tts/index.mjs");
  for (const p of voiceReport({})) for (const v of p.voices) console.log(["v", p.name, v.id, v.gender, v.locale || ""].join("\t"));
})()' | head -5
```
Expected: tab-separated rows with a real id, a gender and a locale — no `[object Object]`.

- [ ] **Step 9: Commit, protecting the other session's work**

Follow the stash procedure in Global Constraints if `git diff` showed their edits in any file you touched. Then:

```bash
git add core/tts/local.mjs core/tts/say.mjs core/tts/cloud.mjs core/tts/voices.test.mjs scripts/cofisample-voice.sh web/voice-picker.js web/voice-picker.test.mjs
git commit -m "feat: voices() reports { id, gender, locale }

One list, so a gender can never drift out of step with the name it
describes. Both consumers change in the same commit: an object array
reaching an unchanged one renders [object Object]."
```

Then verify: `git diff scripts/cofisample-voice.sh` must still show the other session's edits, unstaged.

---

### Task 3: The gender control

**Files:**
- Modify: `web/voice-picker.js`, `web/index.html`
- Test: `web/voice-picker.test.mjs`

**Interfaces:**
- Consumes: `{ id, gender, locale }` voices from Task 2.
- Produces: `filterVoices(voices, gender)` (pure) and `genderState(voices)` → `{ inert: boolean, reason: string|null }`.

- [ ] **Step 1: Write the failing tests**

```js
import { filterVoices, genderState } from './voice-picker.js';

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
  // Selecting "female" on say must never empty a list of 184 usable voices
  // while looking like it worked.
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
  assert.equal(genderState([]).inert, true);
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `node --test web/voice-picker.test.mjs`
Expected: FAIL — neither function is exported.

- [ ] **Step 3: Implement both, pure**

```js
/**
 * Narrow a roster to one gender — or, on an engine that publishes none, to
 * everything.
 *
 * The no-op is the point. `say` ships 184 voices and no gender for any of
 * them; a filter that honoured "female" there would empty the list and look
 * like it had worked. Nothing is ever hidden for a fact we do not have.
 */
export function filterVoices(voices, gender) {
  const want = String(gender || 'any').toLowerCase();
  if (want === 'any' || want === '') return voices;
  if (genderState(voices).inert) return voices;
  return voices.filter((v) => v.gender === want);
}

/**
 * Whether the gender control can do anything here, and what to say if not.
 *
 * It stays VISIBLE either way: a control that appears and disappears as you
 * switch provider reads as a bug, so this reports inertness rather than
 * absence.
 */
export function genderState(voices) {
  const known = (voices || []).some((v) => v.gender === 'female' || v.gender === 'male');
  return known
    ? { inert: false, reason: null }
    : { inert: true, reason: 'this engine does not publish voice genders' };
}
```

- [ ] **Step 4: Wire the control**

Add an `Any / Female / Male` select to `web/index.html` beside the provider and voice controls. On provider change and on load, call `genderState` for that provider's roster: when inert, disable the select and show its `reason` beside it; otherwise enable it. On any change, refill the voice datalist from `filterVoices(voices, selected)`, using `v.id`, and label each option with its locale when it has one.

- [ ] **Step 5: Run the tests**

Run: `node --test web/voice-picker.test.mjs && npm test`
Expected: PASS.

- [ ] **Step 6: See it in a browser**

`npm test` never executes `web/*.js`, so this is the only real evidence:

```bash
node cli.mjs up web
node .claude/skills/run-cofisample/driver.mjs shoot http://localhost:4180 /tmp/gender-ui.png
node cli.mjs stop web
```
READ the screenshot. Confirm: with `local` selected the gender select is enabled and choosing Female shortens the voice list to `af_*`/`bf_*` names; with `say` selected the control is visibly disabled with its reason, and the voice list still holds all 184. Report what you actually saw. If the UI cannot be driven here, say which part failed — do not claim it works.

- [ ] **Step 7: Commit**

```bash
git add web/voice-picker.js web/voice-picker.test.mjs web/index.html
git commit -m "feat: filter voices by gender, inert where none are published

Never hides a voice for a fact we do not have: on say, which publishes
no genders, the control is disabled with its reason rather than
silently emptying a list of 184 usable voices."
```

---

### Task 4: Documentation

**Files:**
- Modify: `CLAUDE.md` (the `core/tts/` seam section), `README.md` (the narration section)

- [ ] **Step 1: CLAUDE.md**

Add to the section describing the four-times-repeated seam:

```markdown
A provider's `voices(config)` returns `{ id, gender, locale }` — objects, not
names, so a gender cannot drift out of step with the voice it describes.
`gender` is `'female' | 'male' | 'unknown'` and `locale` is BCP-47 with a
hyphen or `null`. Kokoro's ids carry both (`af_heart` → female, `en-US`); `say`
publishes a locale and no gender; OpenAI publishes neither.

`unknown` is an answer, not a gap — the same rule as an empty roster meaning
"name one yourself" rather than "this engine has no voices". **Gender is never
inferred from a first name.** That would be a 184-entry table misgendering real
people across locales, and it gets acted on: a wrong label is worse than an
absent one because the user filters on it and never sees what it hid. A test in
`core/tts/voice-info.test.mjs` pins every `say` voice to `unknown`.
```

- [ ] **Step 2: README.md**

In the narration section, one short paragraph: voices can be filtered by gender in the web picker where the engine publishes it (Kokoro does, for all 54), and the control is disabled with a reason where it does not.

- [ ] **Step 3: Verify and commit**

Run: `npm test` — documentation must not break the help/flags consistency tests.

```bash
git add CLAUDE.md README.md
git commit -m "docs: the voice roster carries gender and locale"
```

---

## Self-review notes

Spec coverage: the contract → Task 2; per-provider derivation → Tasks 1–2; the refusal to guess → Task 1 (parser + pinning test) and Task 4 (the reasoning); `unknown` as an answer → Tasks 1–3; locale normalisation → Task 1; both consumers changing atomically → Task 2; the web control's two properties (never absent, never hiding) → Task 3; testing → every task, with the browser step in Task 3.

Two spec errors are corrected in Global Constraints rather than implemented: OpenAI ships ten voices, not six, and `say`'s locale needs no new parsing strategy.

Names used consistently: `kokoroVoiceInfo(id)`, `sayVoiceLine(line)`, `UNKNOWN_VOICE`, `filterVoices(voices, gender)`, `genderState(voices)`, and the fields `id` / `gender` / `locale`.
