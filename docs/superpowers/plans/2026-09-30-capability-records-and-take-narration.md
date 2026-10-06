# Capability Records and Narration from the Take — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Capture records what each state-changing beat changed on the page; `script --from-take` rewrites dialogue from those observed effects while keeping hand edits; effects and explore's navigation diffs persist as capability records.

**Architecture:** A pure differ (`core/effect.mjs`) turns two evidence digests into an effect. Capture runs a recorder around state-changing beats and writes `work/effects.json` beside `timeline.json`, sharing a new `run` id. `script --from-take` loads and cross-checks the take, feeds effects and measured word budgets to the existing writer registry through `composeScript`, filters the result through a per-profile hash sidecar that protects hand edits, and folds effects into a new `capabilities` learned-store section.

**Tech Stack:** Node ≥18 ESM, `node:test` + `node:assert/strict`, Playwright (already a dependency), no new dependencies.

**Spec:** `docs/superpowers/specs/2026-09-30-capability-records-and-take-narration-design.md`

## Deviations from the spec (found while reading the code)

1. **No `video` field in `effects.json`.** `timeline.video` is the video *config*, not a file id. Capture instead stamps a `run` id (ISO timestamp) on both `timeline.json` and `effects.json`; the guard compares `run`.
2. **Degap does not touch `effects.json`.** Effects are keyed by beat id and carry no timestamps, so there is nothing to re-time and the "degapped timeline, effects not" row is moot. Budgets read the (degapped or not) `timeline.json` directly.
3. **Effect kinds are `headings`, `buttons`, `tabs`, `nav`.** `digestEvidence` has no list items; `items` is dropped.
4. **`effects.json` also carries `home` and a per-beat `digest`.** `--from-take` does not re-probe the app, so the writer's evidence must come from the take.
5. **Extra refusal:** a take with no state-changing beats has no `home` digest → refuse, pointing at plain `cofisample script`.
6. **Navigation capabilities use verb `open`.** A link/card label ("Reflective Loop") has no verb in it; the take's press labels do.

## Global Constraints

- Labels are split **by position**, never by word lists: "Verb [modifiers] Noun"; pure-number words dropped; navigation verb is `open`. No NLP dependency.
- Caption soft limit 52 chars, hard 72 (`core/script/apply.mjs` — unchanged).
- A `--from-take` rewrite may write only `caption`, `narration`, `chapter`; `typeText` is refused.
- Hand-edit sidecar: `profiles/<p>/dialogue.generated.json`, `{ [beatId]: { caption, narration, chapter } }` of 12-hex-char sha256 hashes.
- No sidecar ⇒ every existing (defined) line is hand-edited; only `--overwrite` / `--overwrite-beats` override.
- Flags are declared only in `core/flags.mjs`; web options only via `OPTIONS` in `core/server-run.mjs`, validators refuse (never clamp).
- `overwrite-beats` value pattern: `^[a-z0-9][a-z0-9-]*(,[a-z0-9][a-z0-9-]*)*$` (case-insensitive).
- A failed effect probe never fails a take: log `⚠ effect for <id> not recorded: …`, store `{ error }`, continue.
- Every `catch` either logs or rethrows with a message naming the fix. No empty catches.
- New files stay under ~300 LOC. `core/capture.mjs`, `core/explore.mjs`, `core/script/heuristic.mjs` are already over: add only hooks there.
- Comments explain *why*; error messages name the fix. Commit only via the steps below. Branch: `cofisam-1`.
- Run `npm test` and `npm run typecheck` before every commit; both must pass.

## Review Focus

1. **A page that changes by itself** (clock, "updated 3s ago") must not give every beat an effect → pinned in Task 1 (`noise pair removes a ticking clock`).
2. **A field that was absent before** (no narration, falls back to caption) is free to fill — it is not a hand edit, nothing human is lost → pinned in Task 4 (`absent prior field is writable`).
3. **Capture killed mid-take** must leave `effects.json` and `timeline.json` agreeing on `run` → pinned in Task 5 (effects flushed with the timeline; recorder file stamped with run from construction).
4. **A partial capture (`capture --only`)** then `--from-take` → refuse naming the unfilmed beats, not narrate half a video → pinned in Task 6.
5. **Emoji-decorated press labels** (`"🚀 Launch Agent Swarm"`) must yield verb `launch`, noun `swarm`, modifiers `['agent']` — not verb `🚀` → pinned in Task 9.

Also watched (pinned, lower risk): two unrelated items swapping in one beat must not pair as a state change unless they share a word (Task 1, `unrelated items do not pair`); "Agent 3" must merge with "Agent 4" as noun `agent` (Task 9).

---

## File map

| File | Status | Responsibility |
|---|---|---|
| `core/effect.mjs` | create | pure: `diffDigests`, `effectWords`, `shapeKey`, `pathOf`, `EFFECT_KINDS` |
| `core/word-budget.mjs` | modify | `wordsFor`, `takeBudgets`; `budgets` reuses `wordsFor` |
| `core/script/apply.mjs` | modify | `applyScript(beats, script, { fromTake })` refuses `typeText` |
| `core/script/generated.mjs` | create | hash sidecar: load/save/validate, `markAllGenerated`, `recordGenerated`, `keepHandEdits` |
| `core/capture-effects.mjs` | create | `changesState`, `createEffectRecorder`, `writeEffects`, `EFFECTS_FILE` |
| `core/capture.mjs` | modify | `run` id, recorder hook, flush effects |
| `core/driver/native-capture.mjs` | modify | write `{ driver: 'native', unsupported: true }` |
| `core/script/take.mjs` | create | `loadTake`, `digestsByChapter`, `planEffects`, `inertPresses` |
| `core/script/prose.mjs` | create | `clip`, `sentence` moved out of heuristic.mjs |
| `core/script/effect-line.mjs` | create | heuristic line from an effect |
| `core/script/heuristic.mjs` | modify | import prose helpers; effect line wins |
| `core/script/cloud.mjs` | modify | rule 7 on `effect` |
| `core/script-command.mjs` | modify | `composeScript` accepts `digest`, `effects`, `applyOptions`; export `reportDiff`, `saveBeats`; record sidecar |
| `core/script/from-take.mjs` | create | `scriptFromTake`, `parseBeatIds` |
| `core/flags.mjs`, `core/server-run.mjs`, `cli.mjs` | modify | flags, allowlist, dispatch, tour sidecar |
| `core/capability.mjs` | create | record shape, `fromNavigation`, `fromEffect`, `capabilitiesFromTake`, `mergeCapabilities`, `rememberCapabilities` |
| `core/learned-store.mjs`, `core/knowledge/records.mjs` | modify | `capabilities` section + projection |
| `core/explore.mjs`, `core/tour-command.mjs` | modify | navigation effect + `from`; remember capabilities |
| `core/analysis.mjs` | modify | Capabilities section |
| `CLAUDE.md` | modify | `work/effects.json` in the stage contract; `--from-take` |

---

### Task 1: The effect differ

**Files:**
- Create: `core/effect.mjs`
- Test: `core/effect.test.mjs`

**Interfaces:**
- Consumes: digest objects shaped like `digestEvidence()` output (`core/evidence.mjs:315`).
- Produces:
  - `EFFECT_KINDS: string[]` = `['headings','buttons','tabs','nav']`
  - `shapeKey(s: string): string`
  - `pathOf(url: string): string`
  - `diffDigests(before: object, after: object, noisePair?: [object, object] | null): Effect | null` where `Effect = { appeared?: {[kind]: string[]}, disappeared?: {[kind]: string[]}, counts?: {[label]: 'a→b'}, states?: {[label]: 'a→b'}, text?: string[], url?: { from, to } }`
  - `effectWords(effect: Effect | null): string`

- [ ] **Step 1: Write the failing tests**

```js
// core/effect.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffDigests, effectWords, shapeKey, pathOf } from './effect.mjs';

const base = {
  url: 'http://localhost:3000/',
  headings: ['Agents (2)', 'Graph'],
  buttons: ['Launch', 'Add Agent'],
  tabs: ['Run', 'Logs'],
  lede: 'Wire agents together.',
};

test('identical digests have no effect', () => {
  assert.equal(diffDigests(base, structuredClone(base)), null);
});

test('a heading that appears is reported under appeared.headings', () => {
  const after = { ...base, headings: [...base.headings, 'Run log'] };
  assert.deepEqual(diffDigests(base, after), { appeared: { headings: ['Run log'] } });
});

test('a button that goes away is reported under disappeared.buttons', () => {
  const after = { ...base, buttons: ['Add Agent'] };
  assert.deepEqual(diffDigests(base, after), { disappeared: { buttons: ['Launch'] } });
});

test('a number changing inside the same label is a count, not add+remove', () => {
  const after = { ...base, headings: ['Agents (3)', 'Graph'] };
  assert.deepEqual(diffDigests(base, after), { counts: { Agents: '2→3' } });
});

test('a changed modifier on a kept noun is a state change', () => {
  assert.deepEqual(
    diffDigests({ headings: ['Agent 1 · Idle'] }, { headings: ['Agent 1 · Running'] }),
    { states: { 'Agent 1': 'Idle→Running' } });
});

test('a toggle label is a state change on what it toggles', () => {
  assert.deepEqual(
    diffDigests({ buttons: ['Enable sync'] }, { buttons: ['Disable sync'] }),
    { states: { sync: 'Enable→Disable' } });
});

test('unrelated items do not pair as a state', () => {
  assert.deepEqual(diffDigests({ headings: ['Graph'] }, { headings: ['Run log'] }),
    { appeared: { headings: ['Run log'] }, disappeared: { headings: ['Graph'] } });
});

test('a digits-only difference stays a count, never a state', () => {
  assert.deepEqual(diffDigests({ headings: ['Agent 1 · Idle'] }, { headings: ['Agent 2 · Idle'] }),
    { counts: { 'Agent · Idle': '1→2' } });
});

test('a url change is reported from→to', () => {
  const after = { ...base, url: 'http://localhost:3000/runs/7' };
  assert.deepEqual(diffDigests(base, after).url,
    { from: 'http://localhost:3000/', to: 'http://localhost:3000/runs/7' });
});

test('new lede / emptyState text is reported', () => {
  const after = { ...base, lede: 'Swarm running.' };
  assert.deepEqual(diffDigests(base, after), { text: ['Swarm running.'] });
});

test('noise pair removes a ticking clock', () => {
  const t1 = { ...base, headings: [...base.headings, 'Updated 12:00:01'] };
  const t2 = { ...base, headings: [...base.headings, 'Updated 12:00:02'] };
  const t3 = { ...base, headings: [...base.headings, 'Updated 12:00:05'] };
  assert.equal(diffDigests(t2, t3, [t1, t2]), null);
});

test('noise does not hide a real change beside it', () => {
  const t1 = { ...base, headings: [...base.headings, 'Updated 12:00:01'] };
  const t2 = { ...base, headings: [...base.headings, 'Updated 12:00:02'] };
  const t3 = { ...base, headings: [...base.headings, 'Updated 12:00:05', 'Run log'] };
  assert.deepEqual(diffDigests(t2, t3, [t1, t2]), { appeared: { headings: ['Run log'] } });
});

test('shapeKey collapses digits and case', () => {
  assert.equal(shapeKey('Agents (12)'), shapeKey('agents (3)'));
});

test('pathOf keeps path and hash, drops origin, never throws', () => {
  assert.equal(pathOf('http://x.test/runs/7#top'), '/runs/7#top');
  assert.equal(pathOf('not a url'), 'not a url');
});

test('effectWords says what changed in plain words', () => {
  const e = {
    appeared: { headings: ['Run log'] },
    counts: { Agents: '2→3' },
    text: ['Swarm running.'],
    url: { from: 'http://x.test/', to: 'http://x.test/runs' },
  };
  assert.equal(effectWords(e),
    'shows Run log; Agents 2→3; says "Swarm running."; goes to /runs');
  assert.equal(effectWords(null), 'nothing visible changed');
  assert.equal(effectWords({ states: { 'Agent 1': 'Idle→Running' } }), 'Agent 1 Idle→Running');
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test core/effect.test.mjs`
Expected: FAIL — `Cannot find module './effect.mjs'`.

- [ ] **Step 3: Implement**

```js
// core/effect.mjs
// @ts-check
/**
 * What an action changed, from two digests of the page.
 *
 * explore.mjs has always probed before and after a press — to decide "new
 * screen, duplicate, or inert" — and thrown the comparison away. That
 * comparison is the one fact a narrator needs and never had: what pressing
 * "Launch" actually did. This keeps it.
 *
 * Pure, and working on digestEvidence() output rather than raw probes, so
 * every rule is testable without a browser — the same shape as fit.mjs.
 *
 * ── Noise ──────────────────────────────────────────────────────────────────
 *
 * A page that changes by itself (a clock, "updated 3s ago", a spinner) would
 * give every beat an effect. The caller reads the page twice before acting;
 * anything that moved between those two reads is noise, compared by SHAPE —
 * digits collapsed — because a clock never shows the same value twice and an
 * exact-match noise list would never match it.
 *
 * ── Counts and states ─────────────────────────────────────────────────────
 *
 * An item that went and an item that came are often ONE item that changed.
 * Digits only ("Agents (2)" → "Agents (3)") is a count. Same words around one
 * changed run of at most two words ("Agent 1 · Idle" → "Agent 1 · Running",
 * "Enable sync" → "Disable sync") is a state: the noun stayed and its modifier
 * moved. Found by position, not by a list of status words — a list would be one
 * product's vocabulary wearing a general rule's clothes.
 */

export const EFFECT_KINDS = ['headings', 'buttons', 'tabs', 'nav'];
const TEXT_FIELDS = ['lede', 'emptyState', 'description'];

/** Digits collapse, so "Agents (2)" and "Agents (3)" are one thing that changed. */
export function shapeKey(s) {
  return String(s ?? '').toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
}

/** Path and hash of a URL, without parsing (so without a throw to catch). */
export function pathOf(url) {
  const s = String(url ?? '');
  const stripped = s.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/#?]+/i, '');
  return stripped === s ? s : (stripped || '/');
}

const list = (d, k) => (Array.isArray(d?.[k]) ? d[k].map(String) : []);
const nums = (s) => (String(s).match(/\d+/g) || []).join(',');
/** "Agents (3)" → "Agents": the label a count belongs to. */
const countLabel = (s) => String(s).replace(/[([]?\d+[)\]]?/g, '').replace(/\s+/g, ' ').trim() || String(s);

const words = (s) => String(s).split(/[\s·|:–—/]+/).filter(Boolean);

/**
 * The same thing with one modifier changed, or null. Shared words either side
 * of one differing run; the run is at most two words on each side, and at
 * least one word is shared — otherwise "Graph" → "Run log" would be a "state".
 */
function statePair(a, b) {
  const x = words(a);
  const y = words(b);
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i += 1;
  let j = 0;
  while (j < x.length - i && j < y.length - i && x[x.length - 1 - j] === y[y.length - 1 - j]) j += 1;
  const from = x.slice(i, x.length - j);
  const to = y.slice(i, y.length - j);
  const shared = [...x.slice(0, i), ...x.slice(x.length - j)];
  if (!shared.length || !from.length || !to.length || from.length > 2 || to.length > 2) return null;
  return { label: shared.join(' '), from: from.join(' '), to: to.join(' ') };
}

/** Every shape that moved between two reads of an untouched page. */
function changedShapes(pair) {
  const out = new Set();
  if (!Array.isArray(pair) || pair.length !== 2) return out;
  const [a, b] = pair;
  for (const k of EFFECT_KINDS) {
    const was = list(a, k);
    const now = list(b, k);
    for (const x of was) if (!now.includes(x)) out.add(shapeKey(x));
    for (const x of now) if (!was.includes(x)) out.add(shapeKey(x));
  }
  for (const f of TEXT_FIELDS) {
    if (a?.[f] !== b?.[f]) {
      if (a?.[f]) out.add(shapeKey(a[f]));
      if (b?.[f]) out.add(shapeKey(b[f]));
    }
  }
  return out;
}

/**
 * @param before     digest read just before the action
 * @param after      digest read after the action and its hold
 * @param noisePair  two reads of the page before the action, a settle apart
 * @returns the effect, or null when nothing observable changed
 */
export function diffDigests(before = {}, after = {}, noisePair = null) {
  const quiet = changedShapes(noisePair);
  const appeared = {};
  const disappeared = {};
  const counts = {};
  const states = {};

  for (const k of EFFECT_KINDS) {
    const was = list(before, k);
    const now = list(after, k);
    let gone = was.filter((x) => !now.includes(x));
    let came = now.filter((x) => !was.includes(x));
    // Same label, different number: one thing that counted up, not a removal
    // and an addition. Paired before noise is removed so a clock pairs with
    // itself and then disappears as a whole.
    for (const c of [...came]) {
      const g = gone.find((x) => shapeKey(x) === shapeKey(c));
      if (!g) continue;
      gone = gone.filter((x) => x !== g);
      came = came.filter((x) => x !== c);
      if (!quiet.has(shapeKey(c))) counts[countLabel(c)] = `${nums(g)}→${nums(c)}`;
    }
    // Then states: counts first, so a number changing is never read as a word.
    for (const c of [...came]) {
      const g = gone.find((x) => statePair(x, c));
      if (!g) continue;
      const pair = statePair(g, c);
      gone = gone.filter((x) => x !== g);
      came = came.filter((x) => x !== c);
      if (pair && !quiet.has(shapeKey(c)) && !quiet.has(shapeKey(g))) {
        states[pair.label] = `${pair.from}→${pair.to}`;
      }
    }
    gone = gone.filter((x) => !quiet.has(shapeKey(x)));
    came = came.filter((x) => !quiet.has(shapeKey(x)));
    if (came.length) appeared[k] = came;
    if (gone.length) disappeared[k] = gone;
  }

  const text = TEXT_FIELDS
    .filter((f) => after?.[f] && after[f] !== before?.[f] && !quiet.has(shapeKey(after[f])))
    .map((f) => String(after[f]));
  const url = before?.url && after?.url && before.url !== after.url
    ? { from: before.url, to: after.url } : null;

  // Empty parts are dropped, as digestEvidence drops them: a list of nothing
  // reads to a model as "this was checked and is empty", which is a claim.
  const out = {};
  if (Object.keys(appeared).length) out.appeared = appeared;
  if (Object.keys(disappeared).length) out.disappeared = disappeared;
  if (Object.keys(counts).length) out.counts = counts;
  if (Object.keys(states).length) out.states = states;
  if (text.length) out.text = text;
  if (url) out.url = url;
  return Object.keys(out).length ? out : null;
}

const flat = (side) => EFFECT_KINDS.flatMap((k) => side?.[k] || []);

/** An effect as one line of words — for analysis.md and the knowledge index. */
export function effectWords(effect) {
  if (!effect) return 'nothing visible changed';
  const parts = [];
  if (flat(effect.appeared).length) parts.push(`shows ${flat(effect.appeared).join(', ')}`);
  for (const [label, move] of Object.entries(effect.counts || {})) parts.push(`${label} ${move}`);
  for (const [label, move] of Object.entries(effect.states || {})) parts.push(`${label} ${move}`);
  if (effect.text?.length) parts.push(`says ${effect.text.map((t) => `"${t}"`).join(' ')}`);
  if (effect.url) parts.push(`goes to ${pathOf(effect.url.to)}`);
  if (flat(effect.disappeared).length) parts.push(`hides ${flat(effect.disappeared).join(', ')}`);
  return parts.join('; ');
}
```

- [ ] **Step 4: Run to verify pass**

Run: `node --test core/effect.test.mjs`
Expected: PASS, 15 tests.

- [ ] **Step 5: Commit**

```bash
npm test && npm run typecheck
git add core/effect.mjs core/effect.test.mjs
git commit -m "effect: diff two page digests into what an action changed"
```

---

### Task 2: Word budgets from a take

**Files:**
- Modify: `core/word-budget.mjs:21-28`
- Test: `core/word-budget.test.mjs` (create if absent; else append)

**Interfaces:**
- Produces: `wordsFor(seconds: number, rate = 170): number`, `takeBudgets(timeline: {beats:{id,start,end}[]}, rate = 170): {[id]: number}`.

- [ ] **Step 1: Write the failing tests**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wordsFor, takeBudgets } from './word-budget.mjs';

test('wordsFor leaves 0.6s of air and counts at the rate', () => {
  assert.equal(wordsFor(3.6), 8);      // 3.0s * 170/60 = 8.5 → 8
  assert.equal(wordsFor(0.5), 0);
});

test('takeBudgets reads each beat\'s measured slot', () => {
  const timeline = { beats: [
    { id: 'a', start: 0, end: 3.6 },
    { id: 'b', start: 3.6, end: 4.0 },
  ] };
  assert.deepEqual(takeBudgets(timeline), { a: 8, b: 0 });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test core/word-budget.test.mjs`
Expected: FAIL — `wordsFor` is not exported.

- [ ] **Step 3: Implement** — replace `budgets` and add the two exports:

```js
/**
 * Words that fit in a slot of this many seconds. 0.6s is left as air, so a
 * line does not start on the cut and run into the next beat.
 */
export function wordsFor(seconds, rate = 170) {
  const usable = Math.max(0, Number(seconds) - 0.6);
  return Math.max(0, Math.floor((usable * rate) / 60));
}

export function budgets(beats, pacing, rate = 170) {
  const { perBeat } = estimate(beats, pacing);
  return Object.fromEntries(perBeat.map((b) => [b.id, wordsFor(b.seconds, rate)]));
}

/**
 * Budgets from what was FILMED, not predicted.
 *
 * After a take the real length of every beat is known, so the duration model's
 * estimate is strictly worse. Reads timeline.json as it stands — degapped or
 * not, its slots are the ones the captions will be laid on.
 */
export function takeBudgets(timeline, rate = 170) {
  return Object.fromEntries((timeline?.beats || [])
    .map((b) => [b.id, wordsFor(Number(b.end) - Number(b.start), rate)]));
}
```

- [ ] **Step 4: Run to verify pass**

Run: `node --test core/word-budget.test.mjs core/fit.test.mjs`
Expected: PASS (fit tests prove `budgets` is unchanged).

- [ ] **Step 5: Commit**

```bash
npm test && npm run typecheck
git add core/word-budget.mjs core/word-budget.test.mjs
git commit -m "word-budget: budgets from a take's measured slots"
```

---

### Task 3: `apply.mjs` refuses `typeText` from a take

**Files:**
- Modify: `core/script/apply.mjs` (`checkLine` typeText branch ~line 90; `applyScript` signature ~line 115)
- Test: `core/script/apply.test.mjs`

**Interfaces:**
- Produces: `applyScript(beats, script, opts?: { fromTake?: boolean })` — unchanged when `opts` is absent.

- [ ] **Step 1: Write the failing test** (append)

```js
test('fromTake refuses typeText — the query was already typed on camera', () => {
  const beats = [{ id: 'ask', action: 'type', text: 'invoices', caption: 'Search' }];
  const out = applyScript(beats, { lines: [{ id: 'ask', typeText: 'unpaid invoices', caption: 'Find unpaid ones' }] }, { fromTake: true });
  assert.equal(out.beats[0].text, 'invoices');
  assert.equal(out.beats[0].caption, 'Find unpaid ones');
  assert.ok(out.notes.some((n) => /ask: typeText refused/.test(n)));
});

test('without fromTake typeText still writes a type beat', () => {
  const beats = [{ id: 'ask', action: 'type', text: 'invoices' }];
  const out = applyScript(beats, { lines: [{ id: 'ask', typeText: 'unpaid invoices' }] });
  assert.equal(out.beats[0].text, 'unpaid invoices');
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test core/script/apply.test.mjs`
Expected: first new test FAILS (`text` became `'unpaid invoices'`).

- [ ] **Step 3: Implement**

Change `checkLine(line, beat)` to `checkLine(line, beat, opts = {})` and replace the typeText block:

```js
  const typeText = typeof line.typeText === 'string' ? collapse(line.typeText) : '';
  if (typeText) {
    if (opts.fromTake) {
      // A rewrite from the take happens AFTER the query was typed on camera. A
      // new one would narrate one search over footage of another.
      notes.push(`${id}: typeText refused — it was typed on camera; re-capture to change it`);
    } else if (beat.action !== 'type') {
      notes.push(`${id}: ignored typeText — this beat's action is "${beat.action}", not "type"`);
    } else {
      patch.text = typeText.slice(0, 120);
    }
  }
```

Change `export function applyScript(beats, script)` to `export function applyScript(beats, script, opts = {})`, update its JSDoc `@param opts { fromTake } — a rewrite from the take may not change what was typed`, and pass `opts` in `checkLine(line, beat, opts)`.

- [ ] **Step 4: Run to verify pass**

Run: `node --test core/script/apply.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
npm test && npm run typecheck
git add core/script/apply.mjs core/script/apply.test.mjs
git commit -m "apply: a rewrite from the take may not change typed text"
```

---

### Task 4: Hand-edit sidecar

**Files:**
- Create: `core/script/generated.mjs`
- Test: `core/script/generated.test.mjs`
- Modify: `core/script-command.mjs` (normal `script` path records the sidecar), `cli.mjs` (`tour` writes it)

**Interfaces:**
- Produces:
  - `GENERATED_FILE = 'dialogue.generated.json'`, `GUARDED = ['caption','narration','chapter']`
  - `hashLine(value: string|false): string` (12 hex)
  - `loadGenerated(dir): Map-like object | null` — throws on corrupt
  - `saveGenerated(dir, map): void`
  - `markAllGenerated(beats): object`
  - `recordGenerated(prev: object, before: Beat[], after: Beat[]): object`
  - `keepHandEdits(before, after, generated|null, { overwrite?: boolean, overwriteBeats?: string[] }): { beats: Beat[], kept: string[] }`

- [ ] **Step 1: Write the failing tests**

```js
// core/script/generated.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  hashLine, loadGenerated, saveGenerated, markAllGenerated, recordGenerated,
  keepHandEdits, GENERATED_FILE,
} from './generated.mjs';

const before = [
  { id: 'a', caption: 'Old A', narration: 'Said A.' },
  { id: 'b', caption: 'Hand typed B' },
];
const after = [
  { id: 'a', caption: 'New A', narration: 'Now A.' },
  { id: 'b', caption: 'New B', narration: 'Fresh B.' },
];

test('hashLine is stable, short, and tells false from "false"', () => {
  assert.equal(hashLine('x'), hashLine('x'));
  assert.match(hashLine('x'), /^[0-9a-f]{12}$/);
  assert.notEqual(hashLine(false), hashLine('false'));
});

test('no sidecar: every defined line is kept as hand-edited', () => {
  const out = keepHandEdits(before, after, null);
  assert.equal(out.beats[0].caption, 'Old A');
  assert.equal(out.beats[1].caption, 'Hand typed B');
  assert.deepEqual(out.kept.sort(), ['a caption', 'a narration', 'b caption']);
});

test('absent prior field is writable — nothing human is lost', () => {
  const out = keepHandEdits(before, after, null);
  assert.equal(out.beats[1].narration, 'Fresh B.');
});

test('a line whose hash matches the sidecar is rewritten; a mismatch is kept', () => {
  const gen = { a: { caption: hashLine('Old A'), narration: hashLine('something else') } };
  const out = keepHandEdits(before, after, gen);
  assert.equal(out.beats[0].caption, 'New A');
  assert.equal(out.beats[0].narration, 'Said A.');
});

test('--overwrite rewrites everything; --overwrite-beats only those ids', () => {
  assert.equal(keepHandEdits(before, after, null, { overwrite: true }).kept.length, 0);
  const some = keepHandEdits(before, after, null, { overwriteBeats: ['b'] });
  assert.equal(some.beats[1].caption, 'New B');
  assert.equal(some.beats[0].caption, 'Old A');
});

test('recordGenerated hashes only what changed, keeping prior entries', () => {
  const prev = { b: { chapter: 'h1' } };
  const rec = recordGenerated(prev, before, after);
  assert.equal(rec.a.caption, hashLine('New A'));
  assert.equal(rec.b.chapter, 'h1');
  assert.equal(rec.b.caption, hashLine('New B'));
});

test('markAllGenerated covers every defined guarded field', () => {
  const m = markAllGenerated([{ id: 'x', caption: 'C', narration: false }]);
  assert.deepEqual(m, { x: { caption: hashLine('C'), narration: hashLine(false) } });
});

test('save → load round-trips; absent file is null; corrupt file throws naming the fix', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gen-'));
  try {
    assert.equal(loadGenerated(dir), null);
    saveGenerated(dir, { a: { caption: hashLine('A') } });
    assert.deepEqual(loadGenerated(dir), { a: { caption: hashLine('A') } });
    writeFileSync(join(dir, GENERATED_FILE), '{nope');
    assert.throws(() => loadGenerated(dir), /delete .*dialogue\.generated\.json.*--overwrite/);
    writeFileSync(join(dir, GENERATED_FILE), JSON.stringify({ a: { caption: 7 } }));
    assert.throws(() => loadGenerated(dir), /a\.caption/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test core/script/generated.test.mjs`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```js
// core/script/generated.mjs
// @ts-check
/**
 * Which lines in beats.json a writer produced — so a rewrite never eats one a
 * person typed.
 *
 * Captions are the part of a profile people hand-edit most. `script` keeps a
 * .bak, which is an undo, not a guard: a rewrite from the take that replaced an
 * afternoon of edits would still ship if nobody diffed it. So every writer
 * records a short hash of what it wrote, and a later rewrite may only replace
 * a line that still hashes to that. Anything else is a person's.
 *
 * Beside the profile, not in ~/.cofisample: hand edits belong to the profile
 * FILE, and a profile cloned to another machine must keep its protection.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const GENERATED_FILE = 'dialogue.generated.json';
export const GUARDED = ['caption', 'narration', 'chapter'];

/** JSON-encoded first, so `false` (a deliberately silent beat) ≠ "false". */
export function hashLine(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 12);
}

function validate(raw, path) {
  const fix = `— delete ${path} and pass --overwrite to take ownership of every line`;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path} is not an object ${fix}`);
  }
  for (const [id, fields] of Object.entries(raw)) {
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
      throw new Error(`${path}: ${id} is not an object ${fix}`);
    }
    for (const [f, h] of Object.entries(fields)) {
      if (!GUARDED.includes(f) || typeof h !== 'string') {
        throw new Error(`${path}: ${id}.${f} is not a hash of a guarded field ${fix}`);
      }
    }
  }
  return raw;
}

/**
 * @returns the map, or null when there is none — which callers read as "every
 *          line is a person's". A corrupt file THROWS: falling back to "all
 *          generated" would overwrite the very edits this exists to protect.
 */
export function loadGenerated(dir) {
  const path = join(dir, GENERATED_FILE);
  if (!existsSync(path)) return null;
  let raw;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new Error(`${path} is not valid JSON (${err.message}) — delete ${path} `
      + 'and pass --overwrite to take ownership of every line');
  }
  return validate(raw, path);
}

export function saveGenerated(dir, map) {
  writeFileSync(join(dir, GENERATED_FILE), `${JSON.stringify(map, null, 2)}\n`);
}

/** Every line of a freshly planned profile is a writer's. */
export function markAllGenerated(beats = []) {
  const out = {};
  for (const b of beats) {
    const fields = {};
    for (const f of GUARDED) if (b[f] !== undefined) fields[f] = hashLine(b[f]);
    if (Object.keys(fields).length) out[b.id] = fields;
  }
  return out;
}

/** After a writer's lines are saved: hash what it changed, keep the rest. */
export function recordGenerated(prev = {}, before = [], after = []) {
  const was = new Map(before.map((b) => [b.id, b]));
  const out = structuredClone(prev);
  for (const b of after) {
    for (const f of GUARDED) {
      if (b[f] === undefined || b[f] === was.get(b.id)?.[f]) continue;
      out[b.id] = { ...(out[b.id] || {}), [f]: hashLine(b[f]) };
    }
  }
  return out;
}

/**
 * Put back every field a person owns.
 *
 * A field is free when it was absent before (nothing human is lost), when the
 * operator said --overwrite / --overwrite-beats, or when it still hashes to
 * what a writer last wrote. Everything else is restored and reported.
 */
export function keepHandEdits(before, after, generated, opts = {}) {
  const was = new Map(before.map((b) => [b.id, b]));
  const allowed = new Set(opts.overwriteBeats || []);
  const kept = [];
  const beats = after.map((b) => {
    const prior = was.get(b.id);
    if (!prior || opts.overwrite || allowed.has(b.id)) return b;
    const next = { ...b };
    for (const f of GUARDED) {
      if (next[f] === prior[f] || prior[f] === undefined) continue;
      if (generated?.[b.id]?.[f] === hashLine(prior[f])) continue;
      next[f] = prior[f];
      kept.push(`${b.id} ${f}`);
    }
    return next;
  });
  return { beats, kept };
}
```

- [ ] **Step 4: Run to verify pass**

Run: `node --test core/script/generated.test.mjs`
Expected: PASS, 8 tests.

- [ ] **Step 5: Record the sidecar where writers already save**

In `core/script-command.mjs`, add a helper that both script paths will use, and use it in `scriptCommand` in place of the inline backup+write (lines ~258–263):

```js
import { loadGenerated, saveGenerated, recordGenerated } from './script/generated.mjs';

/**
 * Write beats.json with its .bak, then record which lines a writer produced.
 * Backup first, so an interrupted run leaves the original recoverable.
 * @returns the backup path
 */
export function saveBeats(profile, before, after) {
  const backup = `${profile.beatsPath}${BACKUP_SUFFIX}`;
  if (existsSync(profile.beatsPath)) copyFileSync(profile.beatsPath, backup);
  writeFileSync(profile.beatsPath,
    `${JSON.stringify({ ...profile.spec, beats: after }, null, 2)}\n`);
  saveGenerated(profile.dir, recordGenerated(loadGenerated(profile.dir) || {}, before, after));
  return backup;
}
```

and in `scriptCommand` replace the backup/write block with `const backup = saveBeats(profile, before, out.beats);`. Also change `function reportDiff` to `export function reportDiff` (Task 8 reuses it).

In `cli.mjs`, inside `if (command === 'tour')`, right after `scaffoldProfile(...)` returns:

```js
    // Every line of a fresh tour is a writer's. Recorded now so a later
    // `script --from-take` can tell them from the ones a person edits next.
    saveGenerated(scaffolded.dir, markAllGenerated(out.beats));
```

with `import { saveGenerated, markAllGenerated } from './core/script/generated.mjs';` at the top.

- [ ] **Step 6: Run the suites that cover these callers**

Run: `node --test core/script-command.test.mjs core/cli.test.mjs core/script/generated.test.mjs`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
npm test && npm run typecheck
git add core/script/generated.mjs core/script/generated.test.mjs core/script-command.mjs cli.mjs
git commit -m "generated: record which dialogue a writer produced, to keep hand edits"
```

---

### Task 5: Capture records effects

**Files:**
- Create: `core/capture-effects.mjs`
- Test: `core/capture-effects.test.mjs`
- Modify: `core/capture.mjs` (imports; `timeline` init ~line 121; `flush` ~line 134; beat loop ~lines 202–284)
- Modify: `core/driver/native-capture.mjs` (after the timeline write ~line 203)

**Interfaces:**
- Consumes: `diffDigests` (Task 1); `digestEvidence`, `collectCopy` (`core/evidence.mjs`); `collectControls` (`core/probe-controls.mjs`); `collectorArgs` (`core/descriptor.mjs`); `pageHelpers` (`core/page-helpers.mjs`).
- Produces:
  - `EFFECTS_FILE = 'effects.json'`
  - `changesState(beat): boolean` — true for `click`, `check`, `choose`, `selectOption`, `connect`, `awaitResult`, and `type` with `submit: true`
  - `createEffectRecorder({ read, wait, settleMs?, since, gaps, log, run, driver? }) → { file, before(beat), after(beat) }` where `file = { run, driver, home: Digest|null, beats: { [id]: { effect, digest } | { error } } }`
  - `writeEffects(dir, file, log): void`
  - `timeline.run: string` on every browser capture

- [ ] **Step 1: Write the failing tests**

```js
// core/capture-effects.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { changesState, createEffectRecorder, writeEffects, EFFECTS_FILE } from './capture-effects.mjs';

function rig(reads) {
  let t = 0;
  const logs = [];
  const gaps = [];
  const queue = [...reads];
  const rec = createEffectRecorder({
    read: async () => { t += 0.1; const r = queue.shift(); if (r instanceof Error) throw r; return r; },
    wait: async () => { t += 0.45; },
    since: () => t,
    gaps,
    log: (m) => logs.push(m),
    run: '2026-09-30T00:00:00.000Z',
  });
  return { rec, logs, gaps };
}

test('which beats change state', () => {
  for (const action of ['click', 'check', 'choose', 'selectOption', 'connect', 'awaitResult']) {
    assert.equal(changesState({ action }), true, action);
  }
  for (const action of ['hover', 'scroll', 'hold', 'goto', 'tabTo', 'waitFor']) {
    assert.equal(changesState({ action }), false, action);
  }
  assert.equal(changesState({ action: 'type' }), false);
  assert.equal(changesState({ action: 'type', submit: true }), true);
});

test('a hover is never probed', async () => {
  const { rec, gaps } = rig([]);
  await rec.before({ id: 'h', action: 'hover' });
  await rec.after({ id: 'h', action: 'hover' });
  assert.deepEqual(rec.file.beats, {});
  assert.equal(gaps.length, 0);
});

test('a click records its effect, the home digest, and two dead-air gaps', async () => {
  const d0 = { headings: ['Agents (2)'] };
  const d2 = { headings: ['Agents (3)'] };
  const { rec, gaps } = rig([d0, d0, d2]);
  await rec.before({ id: 'p', action: 'click' });
  await rec.after({ id: 'p', action: 'click' });
  assert.deepEqual(rec.file.beats.p, { effect: { counts: { Agents: '2→3' } }, digest: d2 });
  assert.deepEqual(rec.file.home, d0);
  assert.equal(rec.file.run, '2026-09-30T00:00:00.000Z');
  assert.equal(gaps.length, 2);
  assert.match(gaps[0].reason, /effect probe before p/);
});

test('a probe that throws is logged, stored as { error }, and does not throw', async () => {
  const { rec, logs } = rig([new Error('page closed')]);
  await rec.before({ id: 'p', action: 'click' });
  await rec.after({ id: 'p', action: 'click' });
  assert.deepEqual(rec.file.beats.p, { error: 'page closed' });
  assert.ok(logs.some((m) => /effect for p not recorded: page closed/.test(m)));
});

test('writeEffects writes the file; a failed write is logged, not thrown', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fx-'));
  const logs = [];
  try {
    writeEffects(dir, { run: 'r', beats: {} }, (m) => logs.push(m));
    assert.equal(JSON.parse(readFileSync(join(dir, EFFECTS_FILE), 'utf8')).run, 'r');
    writeEffects(join(dir, 'missing', 'deeper'), { run: 'r' }, (m) => logs.push(m));
    assert.ok(logs.some((m) => /could not write/.test(m)));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test core/capture-effects.test.mjs`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```js
// core/capture-effects.mjs
// @ts-check
/**
 * What each state-changing beat did, recorded while it is filmed.
 *
 * The script used to be written before capture, from what the page looked like
 * before anything was pressed — so the narration over "Launch" could only
 * paraphrase the button. This reads the page around every beat that changes
 * state and keeps the difference in work/effects.json, so a writer can say what
 * pressing it actually did.
 *
 * Reads cost wall-clock time on film. Every read is recorded as a gap, which is
 * exactly what degap.mjs exists to cut — so a take is no longer on screen than
 * it was before. Hovers, scrolls and holds change nothing and are never read.
 *
 * A failed read never costs the take: it is logged and stored as { error }.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { diffDigests } from './effect.mjs';

export const EFFECTS_FILE = 'effects.json';
const CHANGES = new Set(['click', 'check', 'choose', 'selectOption', 'connect', 'awaitResult']);

export function changesState(beat) {
  return CHANGES.has(beat?.action) || (beat?.action === 'type' && beat.submit === true);
}

/**
 * @param o.read   () => Promise<digest>   one read of the page
 * @param o.wait   (ms) => Promise<void>
 * @param o.since  () => seconds into the recording
 * @param o.gaps   the timeline's gaps array — reads are appended as dead air
 * @param o.run    the capture's run id, shared with timeline.json
 */
export function createEffectRecorder(o) {
  const settleMs = o.settleMs ?? 450;
  const file = { run: o.run, driver: o.driver || 'cdp', home: null, beats: {} };
  let pending = null;

  const fail = (beat, err) => {
    o.log(`  ⚠ effect for ${beat.id} not recorded: ${err.message}`);
    file.beats[beat.id] = { error: err.message };
  };

  return {
    file,
    async before(beat) {
      pending = null;
      if (!changesState(beat)) return;
      const from = o.since();
      try {
        // Twice, a settle apart: whatever moves on an untouched page is noise
        // (a clock, a spinner) and must not read as this beat's effect.
        const first = await o.read();
        await o.wait(settleMs);
        const second = await o.read();
        if (!file.home) file.home = second;
        pending = { first, second };
      } catch (err) {
        fail(beat, err);
      } finally {
        o.gaps.push({ from, to: o.since(), reason: `effect probe before ${beat.id}` });
      }
    },
    async after(beat) {
      if (!pending) return;
      const from = o.since();
      try {
        const now = await o.read();
        file.beats[beat.id] = {
          effect: diffDigests(pending.second, now, [pending.first, pending.second]),
          digest: now,
        };
      } catch (err) {
        fail(beat, err);
      } finally {
        pending = null;
        o.gaps.push({ from, to: o.since(), reason: `effect probe after ${beat.id}` });
      }
    },
  };
}

/** Written with the timeline after every beat, so a killed take leaves both agreeing. */
export function writeEffects(dir, file, log) {
  try {
    writeFileSync(join(dir, EFFECTS_FILE), `${JSON.stringify(file, null, 2)}\n`);
  } catch (err) {
    log(`  ⚠ could not write ${join(dir, EFFECTS_FILE)}: ${err.message}`);
  }
}
```

- [ ] **Step 4: Run to verify pass**

Run: `node --test core/capture-effects.test.mjs`
Expected: PASS, 5 tests.

- [ ] **Step 5: Hook into `core/capture.mjs`**

Imports (extend the existing evidence import at line 25):

```js
import { collectCopy, digestEvidence } from './evidence.mjs';
import { createEffectRecorder, writeEffects } from './capture-effects.mjs';
```

Replace the `timeline` initialisation (line ~121):

```js
  // One id for this take, stamped on timeline.json AND effects.json, so
  // `script --from-take` can refuse effects left over from a different take.
  const run = new Date().toISOString();
  const timeline = { video, profile: profile.name, run, beats: [], gaps: [], failures: [] };
```

After `const state = {};` add:

```js
  const effects = createEffectRecorder({
    read: async () => digestEvidence({
      url: page.url(),
      copy: await page.evaluate(collectCopy, pageHelpers()),
      ...(await page.evaluate(collectControls, collectorArgs({ maxPerKind: 20 }))),
    }),
    wait: (ms) => page.waitForTimeout(ms),
    settleMs: Math.round((pacing?.settle ?? 0.45) * 1000),
    since: () => (Date.now() - startedAt) / 1000,
    gaps: timeline.gaps,
    log,
    run,
  });
```

In `flush`, after the timeline `writeFileSync`, inside the same `try`, add `writeEffects(out, effects.file, log);` (it logs its own failure).

In the beat loop: call `await effects.before(beat);` as the first line inside `for`, **before** `const start = since();` — the read is dead air between beats, not part of this beat's slot. Call `await effects.after(beat);` immediately **after** `timeline.beats.push(timelineBeat(...))` and **before** `flush();`.

Note: `effects` references `startedAt` from `launchRecorder`, so place it after that destructuring (it already is, since `state` is declared after it).

- [ ] **Step 6: Native captures say they record no effects**

In `core/driver/native-capture.mjs`, after the `writeFileSync(join(out, 'timeline.json'), ...)` at ~line 203:

```js
  // The native drivers do not record effects yet. Said in the file, so
  // `script --from-take` refuses naming the driver rather than "no effects".
  writeFileSync(join(out, 'effects.json'),
    `${JSON.stringify({ driver: 'native', unsupported: true, beats: {} }, null, 2)}\n`);
```

- [ ] **Step 7: Run the capture-adjacent suites**

Run: `node --test core/capture.test.mjs core/capture-effects.test.mjs core/degap.test.mjs core/driver/*.test.mjs`
Expected: PASS. (`degap.retime` spreads `...timeline`, so `run` survives degap — assert it in `core/degap.test.mjs`:)

```js
test('retime keeps the run id, which effects.json is checked against', () => {
  const tl = { run: 'r1', beats: [{ id: 'a', start: 0, end: 2 }], duration: 2 };
  assert.equal(retime(tl, [{ from: 0.5, to: 1 }]).run, 'r1');
});
```

- [ ] **Step 8: Commit**

```bash
npm test && npm run typecheck
git add core/capture-effects.mjs core/capture-effects.test.mjs core/capture.mjs core/driver/native-capture.mjs core/degap.test.mjs
git commit -m "capture: record what each state-changing beat did in work/effects.json"
```

---

### Task 6: Loading a take, and refusing a stale one

**Files:**
- Create: `core/script/take.mjs`
- Test: `core/script/take.test.mjs`

**Interfaces:**
- Consumes: `EFFECTS_FILE` (Task 5); `chapterScreens` (`core/script-command.mjs:44`).
- Produces:
  - `loadTake(work: string, beats: Beat[]): { effects, timeline }` — throws per the refusal table
  - `digestsByChapter(beats, effects): { [chapter]: digest }`
  - `planEffects(beats, effects): { [id]: Effect | null }` — only beats with a recorded, non-error entry
  - `inertPresses(beats, effects): Beat[]` — recorded, no error, effect `null`

- [ ] **Step 1: Write the failing tests**

```js
// core/script/take.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadTake, digestsByChapter, planEffects, inertPresses } from './take.mjs';

const beats = [
  { id: 'open', action: 'hold', chapter: 'Home' },
  { id: 'go', action: 'click', label: 'Launch' },
  { id: 'dud', action: 'click', label: 'Refresh' },
];
const timeline = { run: 'r1', beats: beats.map((b, i) => ({ id: b.id, start: i * 3, end: i * 3 + 3 })) };
const effects = {
  run: 'r1', driver: 'cdp', home: { headings: ['Home'] },
  beats: {
    go: { effect: { appeared: { headings: ['Run log'] } }, digest: { headings: ['Run log'] } },
    dud: { effect: null, digest: { headings: ['Home'] } },
  },
};

function work(files) {
  const dir = mkdtempSync(join(tmpdir(), 'take-'));
  for (const [name, body] of Object.entries(files)) {
    writeFileSync(join(dir, name), typeof body === 'string' ? body : JSON.stringify(body));
  }
  return dir;
}

function refuses(files, pattern, bs = beats) {
  const dir = work(files);
  try { assert.throws(() => loadTake(dir, bs), pattern); } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('a matching take loads', () => {
  const dir = work({ 'effects.json': effects, 'timeline.json': timeline });
  try { assert.equal(loadTake(dir, beats).effects.run, 'r1'); } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('refusals name the fix', () => {
  refuses({ 'timeline.json': timeline }, /no effects recorded.*re-run capture/);
  refuses({ 'effects.json': effects }, /no timeline\.json.*re-run capture/);
  refuses({ 'effects.json': '{', 'timeline.json': timeline }, /effects\.json is not valid JSON.*re-run capture/);
  refuses({ 'effects.json': { driver: 'native', unsupported: true }, 'timeline.json': timeline }, /native driver.*cdp/);
  refuses({ 'effects.json': { ...effects, run: 'r0' }, 'timeline.json': timeline }, /different take.*re-run capture/);
  refuses({ 'effects.json': { ...effects, home: null }, 'timeline.json': timeline }, /no state-changing beats.*cofisample script/);
});

test('a partial capture (--only) is refused naming the unfilmed beats', () => {
  const partial = { ...timeline, beats: timeline.beats.slice(0, 2) };
  refuses({ 'effects.json': effects, 'timeline.json': partial }, /dud not filmed.*re-run capture/);
});

test('beats removed since the take are refused', () => {
  refuses({ 'effects.json': effects, 'timeline.json': timeline }, /beats changed since the take/, beats.slice(0, 2));
});

test('per-chapter digests come from the last filmed digest on that chapter', () => {
  assert.deepEqual(digestsByChapter(beats, effects), { Home: { headings: ['Home'] } });
});

test('planEffects keeps null (inert) apart from absent (not probed)', () => {
  assert.deepEqual(planEffects(beats, effects), {
    go: { appeared: { headings: ['Run log'] } }, dud: null,
  });
  assert.deepEqual(inertPresses(beats, effects).map((b) => b.id), ['dud']);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test core/script/take.test.mjs`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```js
// core/script/take.mjs
// @ts-check
/**
 * A take, as `script --from-take` reads it — and every reason not to trust one.
 *
 * Stages are re-runnable independently, so work/ routinely holds files from
 * different runs. Narrating one take's effects over another take's video looks
 * like a success and is wrong in every line — the same class of silent mismatch
 * render.sh refuses a stale cut for. Every refusal names the fix.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EFFECTS_FILE } from '../capture-effects.mjs';
import { chapterScreens } from '../script-command.mjs';

const RECAPTURE = 're-run capture';

function readJson(path, name) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new Error(`script --from-take: ${name} is not valid JSON (${err.message}) — ${RECAPTURE}`);
  }
}

export function loadTake(work, beats) {
  const ep = join(work, EFFECTS_FILE);
  const tp = join(work, 'timeline.json');
  if (!existsSync(ep)) {
    throw new Error(`script --from-take: no effects recorded in ${work} — ${RECAPTURE} `
      + '(effects are recorded from this version on)');
  }
  if (!existsSync(tp)) throw new Error(`script --from-take: no timeline.json in ${work} — ${RECAPTURE}`);
  const effects = readJson(ep, 'effects.json');
  const timeline = readJson(tp, 'timeline.json');

  if (effects?.unsupported) {
    throw new Error(`script --from-take: the ${effects.driver} driver does not record effects `
      + '— only the browser driver (cdp) does');
  }
  if (!effects?.run || effects.run !== timeline?.run) {
    throw new Error(`script --from-take: effects.json is from a different take — ${RECAPTURE}`);
  }
  if (!effects.beats || typeof effects.beats !== 'object' || !Array.isArray(timeline.beats)) {
    throw new Error(`script --from-take: effects.json or timeline.json is malformed — ${RECAPTURE}`);
  }

  const ids = new Set(beats.map((b) => b.id));
  const filmed = new Set(timeline.beats.map((b) => b.id));
  const unfilmed = [...ids].filter((id) => !filmed.has(id));
  if (unfilmed.length) {
    throw new Error(`script --from-take: ${unfilmed.join(', ')} not filmed in this take `
      + `(a partial capture?) — ${RECAPTURE}`);
  }
  const stray = [...filmed, ...Object.keys(effects.beats)].filter((id) => !ids.has(id));
  if (stray.length) {
    throw new Error(`script --from-take: beats changed since the take (${[...new Set(stray)].join(', ')}) — ${RECAPTURE}`);
  }
  if (!effects.home) {
    throw new Error('script --from-take: the take has no state-changing beats, so there is '
      + 'nothing to narrate from — use cofisample script instead');
  }
  return { effects, timeline };
}

const recorded = (effects, id) => {
  const e = effects?.beats?.[id];
  return e && !e.error ? e : null;
};

export function digestsByChapter(beats, effects) {
  const out = {};
  for (const b of chapterScreens(beats)) {
    const e = recorded(effects, b.id);
    if (b.chapter && e?.digest) out[b.chapter] = e.digest;
    else if (b.chapter && !out[b.chapter] && effects?.home) out[b.chapter] = effects.home;
  }
  return out;
}

export function planEffects(beats, effects) {
  const out = {};
  for (const b of beats) {
    const e = recorded(effects, b.id);
    if (e) out[b.id] = e.effect ?? null;
  }
  return out;
}

export function inertPresses(beats, effects) {
  return beats.filter((b) => {
    const e = recorded(effects, b.id);
    return e && e.effect === null;
  });
}
```

- [ ] **Step 4: Run to verify pass**

Run: `node --test core/script/take.test.mjs`
Expected: PASS, 6 tests. (If importing `chapterScreens` from `script-command.mjs` creates an import cycle in Task 8, move `chapterScreens` and `flowOf` to `core/script/chapters.mjs` and re-export them from `script-command.mjs`.)

- [ ] **Step 5: Commit**

```bash
npm test && npm run typecheck
git add core/script/take.mjs core/script/take.test.mjs
git commit -m "take: load a take's effects and refuse one from a different run"
```

---

### Task 7: Writers narrate effects

**Files:**
- Create: `core/script/prose.mjs`, `core/script/effect-line.mjs`, `core/script/effect-line.test.mjs`
- Modify: `core/script/heuristic.mjs` (remove private `clip`/`sentence` at lines 34–50, import them; effect line in `write`), `core/script/cloud.mjs` (SYSTEM rule 7), `core/script-command.mjs` (`composeScript`, `retryTight`)
- Test: `core/script-command.test.mjs`, `core/script/cloud.test.mjs`

**Interfaces:**
- Consumes: `EFFECT_KINDS`, `pathOf` (Task 1); `applyScript(..., { fromTake })` (Task 3).
- Produces:
  - `clip(text, max)`, `sentence(text)` from `core/script/prose.mjs`
  - `effectLine(beat: { target?, effect? }): { caption?, narration? }`
  - `composeScript(opts)` additionally accepts `digest` (skips probing), `effects: {[id]: Effect|null}` (attached to plan entries as `effect`), `applyOptions` (passed to every `applyScript`)

- [ ] **Step 1: Write the failing tests**

```js
// core/script/effect-line.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectLine } from './effect-line.mjs';

test('a count says what moved', () => {
  assert.deepEqual(effectLine({ target: 'Add Agent', effect: { counts: { Agents: '2→3' } } }),
    { caption: 'Add Agent takes Agents from 2 to 3', narration: 'Add Agent takes Agents from 2 to 3.' });
});

test('appeared things are named, three at most', () => {
  const out = effectLine({ target: 'Launch', effect: { appeared: { headings: ['Run log', 'Agent 1', 'Agent 2', 'Agent 3'] } } });
  assert.equal(out.narration, 'Launch brings up Run log, Agent 1, Agent 2.');
});

test('a state change says what the thing became', () => {
  assert.equal(effectLine({ target: 'Launch', effect: { states: { 'Agent 1': 'Idle→Running' } } }).narration,
    'Launch turns Agent 1 from Idle to Running.');
});

test('no effect, or a null one, claims nothing', () => {
  assert.deepEqual(effectLine({ target: 'Refresh', effect: null }), {});
  assert.deepEqual(effectLine({ target: 'Refresh' }), {});
});
```

Append to `core/script-command.test.mjs`:

```js
test('composeScript puts each beat\'s effect on its plan entry and honours fromTake', async () => {
  let seen = null;
  const writer = {
    name: 'fake', available: () => true, unavailableReason: () => '',
    write: async (o) => { seen = o.plan; return { lines: [{ id: 'ask', typeText: 'other', caption: 'Asked' }] }; },
  };
  const beats = [{ id: 'ask', action: 'type', text: 'invoices' }, { id: 'go', action: 'click', label: 'Go' }];
  const out = await composeScript({
    digest: { title: 'Cofi', headings: ['A', 'B', 'C'] },
    beats, writer,
    effects: { go: null, ask: { text: ['Found 3'] } },
    applyOptions: { fromTake: true },
  });
  assert.equal(seen.find((p) => p.id === 'go').effect, null);
  assert.deepEqual(seen.find((p) => p.id === 'ask').effect, { text: ['Found 3'] });
  assert.equal(out.beats[0].text, 'invoices');
});
```

(`resolveWriter` accepts a writer object as well as a name — verify in `core/script/index.mjs:41`; if it only accepts names, extend it: `if (requested && typeof requested === 'object') return requested;` with a comment that tests and profiles may inject one, matching the `engine` seam.)

Append to `core/script/cloud.test.mjs`:

```js
test('the system prompt tells the model to narrate effects and claim nothing on null', async () => {
  const { SYSTEM } = await import('./cloud.mjs');
  assert.match(SYSTEM, /"effect"/);
  assert.match(SYSTEM, /null.*claim no outcome/s);
  assert.match(SYSTEM, /"states"/);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test core/script/effect-line.test.mjs core/script-command.test.mjs core/script/cloud.test.mjs`
Expected: FAIL — `effect-line.mjs` missing; `SYSTEM` not exported; `composeScript` ignores `digest`/`effects`.

- [ ] **Step 3: Move the prose helpers**

Create `core/script/prose.mjs` holding **verbatim** the `clip` function and `sentence` const from `core/script/heuristic.mjs:33-50` (with their comments), each prefixed `export`. In `heuristic.mjs` delete those two definitions and add `import { clip, sentence } from './prose.mjs';`. Run `node --test core/script/heuristic.test.mjs` — must PASS unchanged.

- [ ] **Step 4: Implement the effect line**

```js
// core/script/effect-line.mjs
// @ts-check
/**
 * The offline writer's line for a beat whose effect was filmed.
 *
 * Quotes the app, as the rest of heuristic.mjs does: the control's own label,
 * and the words that appeared after it was pressed. An effect of null means the
 * press changed nothing visible, and nothing is claimed for it — from-take
 * reports that beat as a possibly broken take instead.
 */
import { EFFECT_KINDS, pathOf } from '../effect.mjs';
import { clip, sentence } from './prose.mjs';

export function effectLine(beat = {}) {
  const e = beat.effect;
  if (!e) return {};
  const who = String(beat.target || 'It').trim();
  const shown = EFFECT_KINDS.flatMap((k) => e.appeared?.[k] || []).slice(0, 3);
  const [label, move] = Object.entries(e.counts || {})[0] || [];
  const [thing, change] = Object.entries(e.states || {})[0] || [];
  let line = null;
  if (label) {
    const [from, to] = String(move).split('→');
    line = `${who} takes ${label} from ${from} to ${to}`;
  } else if (thing) {
    const [from, to] = String(change).split('→');
    line = `${who} turns ${thing} from ${from} to ${to}`;
  } else if (shown.length) {
    line = `${who} brings up ${shown.join(', ')}`;
  } else if (e.text?.length) {
    line = `${who}: ${e.text[0]}`;
  } else if (e.url) {
    line = `${who} opens ${pathOf(e.url.to)}`;
  }
  if (!line) return {};
  return { caption: clip(line.replace(/[.!?…]+$/, ''), 52), narration: sentence(line) };
}
```

In `heuristic.mjs` `write`, change `const patch = writeBeat(beat, local, {...});` to:

```js
    // An observed effect beats anything inferred from the page's labels: it is
    // what pressing the control was filmed doing.
    const patch = { ...writeBeat(beat, local, { /* existing ctx unchanged */ }), ...effectLine(beat) };
```

(keep the existing ctx object literal as is) and add `import { effectLine } from './effect-line.mjs';`.

- [ ] **Step 5: Cloud rule 7**

In `core/script/cloud.mjs` change `const SYSTEM =` to `export const SYSTEM =` and add after rule 6, before "The beats are one story":

```
7. A plan entry may carry "effect" — what the page actually showed after that
   beat ran, measured on the recording. When it is present, the narration says
   what the effect shows, in the application's own words: cause, then the
   effect. "states" is a thing whose condition changed ("Agent 1":
   "Idle→Running") — say what it became. When "effect" is null, the beat changed nothing visible: claim no
   outcome for it, and describe only what was pressed.
```

- [ ] **Step 6: `composeScript` accepts take facts**

In `core/script-command.mjs`:

1. `const digest = opts.digest || digestEvidence(opts.probe || {});`
2. Add a helper and use it for the main plan and the retry plan:

```js
/**
 * Word budgets and filmed effects onto plan entries. `effect: null` is kept on
 * purpose — it tells the writer the press did nothing visible, which is
 * different from a beat that was never measured (no key at all).
 */
function withTakeFacts(plan, words, effects) {
  for (const b of plan) {
    if (words && words[b.id] != null) b.words = words[b.id];
    if (effects && Object.hasOwn(effects, b.id)) b.effect = effects[b.id];
  }
  return plan;
}
```

   Replace `const plan = beatPlan(beats); ... if (words) for (...)` with `const plan = withTakeFacts(beatPlan(beats), words, opts.effects);`.
3. `const merged = applyScript(beats, script, opts.applyOptions);`
4. `retryTight(writer, beats, room, ctx)` → `retryTight(writer, beats, room, ctx, extra = {})`; inside, `const plan = withTakeFacts(beatPlan(tight), room, extra.effects);` (replacing the words loop) and `applyScript(beats, second, extra.applyOptions)`. Call it as `retryTight(writer, merged.beats, words, ctx, { effects: opts.effects, applyOptions: opts.applyOptions })`.

- [ ] **Step 7: Run to verify pass**

Run: `node --test core/script/*.test.mjs core/script-command.test.mjs`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
npm test && npm run typecheck
git add core/script/prose.mjs core/script/effect-line.mjs core/script/effect-line.test.mjs core/script/heuristic.mjs core/script/cloud.mjs core/script/cloud.test.mjs core/script-command.mjs core/script-command.test.mjs core/script/index.mjs
git commit -m "writers: narrate a beat's filmed effect, and claim nothing when there was none"
```

---

### Task 8: `cofisample script --from-take`

**Files:**
- Create: `core/script/from-take.mjs`, `core/script/from-take.test.mjs`
- Modify: `core/script-command.mjs` (`scriptCommand` dispatches), `core/flags.mjs:116-129`, `core/server-run.mjs` (`STAGES.script.opts` line 71; `OPTIONS`), `core/server-run.test.mjs`

**Interfaces:**
- Consumes: `loadTake`, `digestsByChapter`, `planEffects`, `inertPresses` (Task 6); `takeBudgets` (Task 2); `loadGenerated`, `keepHandEdits` (Task 4); `composeScript`, `reportDiff`, `saveBeats` (Tasks 4/7).
- Produces: `scriptFromTake({ profile, flags, log, compose? }): Promise<{ changed, kept, notes, path }>`, `parseBeatIds(value, beats): string[]`.

- [ ] **Step 1: Write the failing tests**

```js
// core/script/from-take.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { scriptFromTake, parseBeatIds } from './from-take.mjs';
import { hashLine, GENERATED_FILE } from './generated.mjs';

const beats = [
  { id: 'open', action: 'hold', chapter: 'Home', caption: 'Cofi' },
  { id: 'go', action: 'click', label: 'Launch', caption: 'Launch it' },
  { id: 'ask', action: 'type', text: 'invoices', caption: 'Search' },
];

function profileWith({ generated } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ft-'));
  const work = join(dir, 'work');
  mkdirSync(work);
  const spec = { video: { url: 'http://x.test/' }, beats };
  writeFileSync(join(dir, 'beats.json'), JSON.stringify(spec));
  writeFileSync(join(work, 'timeline.json'), JSON.stringify({
    run: 'r1', beats: beats.map((b, i) => ({ id: b.id, start: i * 4, end: i * 4 + 4 })),
  }));
  writeFileSync(join(work, 'effects.json'), JSON.stringify({
    run: 'r1', driver: 'cdp', home: { title: 'Cofi', headings: ['Home', 'Agents', 'Runs'] },
    beats: { go: { effect: { appeared: { headings: ['Run log'] } }, digest: { headings: ['Run log'] } } },
  }));
  if (generated) writeFileSync(join(dir, GENERATED_FILE), JSON.stringify(generated));
  return { dir, name: 'ft', beatsPath: join(dir, 'beats.json'), work, spec };
}

const compose = async (o) => ({
  beats: o.beats.map((b) => ({ ...b, caption: `new ${b.id}` })),
  notes: [], changed: o.beats.length, writer: 'fake', dialogueLines: [], digest: o.digest,
  seen: o,
});

test('no sidecar: nothing is overwritten and the log says how to take ownership', async () => {
  const profile = profileWith();
  const logs = [];
  try {
    const out = await scriptFromTake({ profile, flags: {}, log: (m) => logs.push(m), compose, learnedDir: join(profile.dir, 'learned') });
    assert.equal(out.changed, 0);
    assert.ok(logs.some((m) => /no dialogue\.generated\.json.*--overwrite/.test(m)));
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('generated lines are rewritten; beats.json keeps a .bak; sidecar updated', async () => {
  const profile = profileWith({ generated: { go: { caption: hashLine('Launch it') } } });
  try {
    const out = await scriptFromTake({ profile, flags: {}, log: () => {}, compose, learnedDir: join(profile.dir, 'learned') });
    const saved = JSON.parse(readFileSync(profile.beatsPath, 'utf8')).beats;
    assert.equal(saved.find((b) => b.id === 'go').caption, 'new go');
    assert.equal(saved.find((b) => b.id === 'open').caption, 'Cofi');
    assert.ok(existsSync(`${profile.beatsPath}.bak`));
    const gen = JSON.parse(readFileSync(join(profile.dir, GENERATED_FILE), 'utf8'));
    assert.equal(gen.go.caption, hashLine('new go'));
    assert.ok(out.kept.includes('open caption'));
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('--dry-run writes nothing', async () => {
  const profile = profileWith({ generated: { go: { caption: hashLine('Launch it') } } });
  try {
    const before = readFileSync(profile.beatsPath, 'utf8');
    await scriptFromTake({ profile, flags: { 'dry-run': true }, log: () => {}, compose });
    assert.equal(readFileSync(profile.beatsPath, 'utf8'), before);
    assert.ok(!existsSync(`${profile.beatsPath}.bak`));
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('the writer is given effects, take budgets and the fromTake whitelist', async () => {
  const profile = profileWith();
  let seen;
  try {
    await scriptFromTake({ profile, flags: { 'dry-run': true }, log: () => {}, compose: async (o) => { seen = o; return compose(o); } });
    assert.deepEqual(seen.effects, { go: { appeared: { headings: ['Run log'] } } });
    assert.equal(seen.budgets.go, 9);          // 4s slot: floor(3.4*170/60)
    assert.deepEqual(seen.applyOptions, { fromTake: true });
    assert.equal(seen.digest.title, 'Cofi');
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('a press that changed nothing is reported as a possibly broken take', async () => {
  const profile = profileWith();
  const fx = JSON.parse(readFileSync(join(profile.work, 'effects.json'), 'utf8'));
  fx.beats.go = { effect: null, digest: {} };
  writeFileSync(join(profile.work, 'effects.json'), JSON.stringify(fx));
  const logs = [];
  try {
    await scriptFromTake({ profile, flags: { 'dry-run': true }, log: (m) => logs.push(m), compose });
    assert.ok(logs.some((m) => /go: "Launch" changed nothing visible — the take may be broken/.test(m)));
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('parseBeatIds refuses an id that is not a beat, listing valid ones', () => {
  assert.deepEqual(parseBeatIds('go,ask', beats), ['go', 'ask']);
  assert.deepEqual(parseBeatIds(undefined, beats), []);
  assert.throws(() => parseBeatIds('go,nope', beats), /nope.*valid: open, go, ask/);
});
```

Append to `core/server-run.test.mjs`:

```js
test('script --from-take options are vetted, and a dash-leading id list is refused', () => {
  assert.equal(vetOption('from-take', true), true);
  assert.throws(() => vetOption('from-take', 'true'));
  assert.equal(vetOption('overwrite', true), true);
  assert.equal(vetOption('overwrite-beats', '20-to-1-2,20-see-1'), '20-to-1-2,20-see-1');
  assert.throws(() => vetOption('overwrite-beats', '--profile'), /beat ids/);
  assert.throws(() => vetOption('overwrite-beats', 'a,,b'), /beat ids/);
  assert.ok(STAGES.script.opts.includes('from-take'));
  assert.ok(STAGES.script.opts.includes('overwrite-beats'));
});
```

(import `STAGES` alongside `vetOption` at the top of that test file if not already imported.)

- [ ] **Step 2: Run to verify failure**

Run: `node --test core/script/from-take.test.mjs core/server-run.test.mjs`
Expected: FAIL — module missing; options unknown.

- [ ] **Step 3: Implement `from-take.mjs`**

```js
// core/script/from-take.mjs
// @ts-check
/**
 * `cofisample script --from-take` — rewrite the dialogue from what was filmed.
 *
 *   cofisample capture --profile .
 *   cofisample script  --profile . --from-take --dry-run   # read the diff first
 *   cofisample script  --profile . --from-take
 *   cofisample overlay / narrate / render                  # no re-capture
 *
 * Explicit and never part of `build`: it rewrites beats.json, and a build that
 * edited a profile's source would be a surprise of the worst kind. Lines a
 * person edited are kept (core/script/generated.mjs); typed text is never
 * touched, because it was already typed on camera.
 */
import { takeBudgets } from '../word-budget.mjs';
import { llmConfigFrom, llmEngineFrom } from '../llm/config.mjs';
import { rememberDialogue } from '../dialogue-memory.mjs';
import { composeScript, reportDiff, saveBeats } from '../script-command.mjs';
import { loadTake, digestsByChapter, planEffects, inertPresses } from './take.mjs';
import { loadGenerated, keepHandEdits, GENERATED_FILE } from './generated.mjs';

export function parseBeatIds(value, beats) {
  if (value == null || value === '') return [];
  const ids = String(value).split(',').map((x) => x.trim()).filter(Boolean);
  const valid = beats.map((b) => b.id);
  const unknown = ids.filter((id) => !valid.includes(id));
  if (unknown.length) {
    throw new Error(`--overwrite-beats: ${unknown.join(', ')} is not a beat — valid: ${valid.join(', ')}`);
  }
  return ids;
}

export async function scriptFromTake(opts = {}) {
  const { profile, flags = {} } = opts;
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const compose = opts.compose || composeScript;
  const before = profile.spec.beats;
  const learnedDir = opts.learnedDir || flags['learned-dir'] || undefined;

  // Every refusal before any work: a bad id or a stale take must cost nothing.
  const overwriteBeats = parseBeatIds(flags['overwrite-beats'], before);
  const generated = loadGenerated(profile.dir);
  const { effects, timeline } = loadTake(profile.work, before);

  for (const b of inertPresses(before, effects)) {
    log(`  ⚠ ${b.id}: "${b.label || b.text || b.action}" changed nothing visible — the take may be broken`);
  }
  if (!generated && !flags.overwrite && !overwriteBeats.length) {
    log(`  · no ${GENERATED_FILE} — every existing line is treated as hand-edited; `
      + 'pass --overwrite (or --overwrite-beats IDS) to let the writer replace them');
  }

  const out = await compose({
    // Already a digest: the first read capture made, before anything was pressed.
    digest: effects.home,
    digests: digestsByChapter(before, effects),
    effects: planEffects(before, effects),
    budgets: takeBudgets(timeline),
    applyOptions: { fromTake: true },
    beats: before,
    name: profile.name,
    writer: flags.writer,
    log,
    llm: llmConfigFrom(flags),
    engine: llmEngineFrom(flags),
    profileName: profile.name,
    learnedDir,
  });

  const guarded = keepHandEdits(before, out.beats, generated, {
    overwrite: !!flags.overwrite, overwriteBeats,
  });
  for (const k of guarded.kept) log(`  · kept ${k} (hand-edited)`);
  const changed = guarded.beats.filter((b, i) => JSON.stringify(b) !== JSON.stringify(before[i])).length;

  if (changed === 0) {
    log('▸ nothing rewritten from the take');
    return { changed: 0, kept: guarded.kept, notes: out.notes, path: null };
  }
  log(`▸ ${changed} of ${before.length} beat(s) rewritten from the take by ${out.writer}:`);
  reportDiff(before, guarded.beats, log);
  for (const n of out.notes) log(`  · ${n}`);

  if (flags['dry-run']) {
    log('▸ --dry-run: nothing written');
    return { changed, kept: guarded.kept, notes: out.notes, path: null };
  }

  const backup = saveBeats(profile, before, guarded.beats);
  // Only the lines that survived — a kept hand edit is not something the writer said.
  const said = new Set(guarded.beats.flatMap((b) => [b.caption, b.narration]).filter((x) => typeof x === 'string'));
  rememberDialogue(profile.name, (out.dialogueLines || []).filter((l) => said.has(l.text)), {
    dir: learnedDir, digest: out.digest,
  });
  log(`✓ wrote ${profile.beatsPath}  (previous kept as ${backup})`);
  log('  next:  cofisample overlay && cofisample narrate && cofisample render   (no re-capture)');
  return { changed, kept: guarded.kept, notes: out.notes, path: profile.beatsPath };
}
```

- [ ] **Step 4: Dispatch, flags, allowlist**

`core/script-command.mjs`, top of `scriptCommand` after the `profile` guard:

```js
  // From the take: no browser, no re-probe — the evidence is what was filmed.
  if (flags['from-take']) {
    const { scriptFromTake } = await import('./script/from-take.mjs');
    return scriptFromTake({ profile, flags, log });
  }
```

(dynamic import because `from-take.mjs` imports this module.)

`core/flags.mjs`, inside `script.flags`:

```js
      'from-take': { type: 'boolean', doc: 'rewrite from what the last capture filmed (work/effects.json), no re-probe' },
      overwrite: { type: 'boolean', doc: 'with --from-take: also replace lines a person edited' },
      'overwrite-beats': { arg: 'IDS', doc: 'with --from-take: replace these beats\' lines even if hand-edited (comma-separated)' },
```

`core/server-run.mjs`: `STAGES.script.opts` becomes `['writer', 'llm', 'llm-url', 'llm-model', 'settle', 'dry-run', 'from-take', 'overwrite', 'overwrite-beats']`. In `OPTIONS` under `// ── script ──`:

```js
  // Booleans: a truthy string is refused rather than read as consent to
  // rewrite a profile's dialogue.
  'from-take': bool('from-take'),
  overwrite: bool('overwrite'),
  // Beat ids become argv. The first character is outside `-` so a value like
  // "--profile" can never survive, and empty ids ("a,,b") are refused.
  'overwrite-beats': (v) => (typeof v === 'string' && /^[a-z0-9][a-z0-9-]*(,[a-z0-9][a-z0-9-]*)*$/i.test(v)
    ? ['--overwrite-beats', v]
    : `wants beat ids separated by commas (got "${v}")`),
```

- [ ] **Step 5: Run to verify pass**

Run: `node --test core/script/from-take.test.mjs core/server-run.test.mjs core/args.test.mjs core/help.test.mjs core/cli.test.mjs`
Expected: PASS (help/args tests prove the flags are declared once and documented).

- [ ] **Step 6: Commit**

```bash
npm test && npm run typecheck
git add core/script/from-take.mjs core/script/from-take.test.mjs core/script-command.mjs core/flags.mjs core/server-run.mjs core/server-run.test.mjs
git commit -m "script --from-take: rewrite dialogue from the filmed effects, keeping hand edits"
```

---

### Task 9: Capability records

**Files:**
- Create: `core/capability.mjs`, `core/capability.test.mjs`
- Modify: `core/learned-store.mjs:42-44` (SECTIONS), `core/knowledge/records.mjs` (projection), `core/knowledge/records.test.mjs`, `core/explore.mjs` (~lines 369–440), `core/tour-command.mjs` (`walkApp` ~line 136), `core/script/from-take.mjs` (fold after save)

**Interfaces:**
- Consumes: `bareLabel` (`core/refusals.mjs:289`); `loadLearned`, `saveLearned` (`core/learned-store.mjs`); `diffDigests`, `effectWords` (Task 1); `chapterScreens`.
- Produces:
  - `Capability = { id, verb, noun, modifiers, variants, object, where, needs, effect, source: 'explore'|'take', evidence: { beatId?, screen, run }, seen, lastSeen }`
  - `parseLabel(label, { press?: boolean }): { verb: string|null, noun: string|null, modifiers: string[], object: string }`
  - `fromNavigation(screen: { name, text?, from?, effect? }, run): Capability`
  - `fromEffect(beat, effect, run): Capability | null`
  - `capabilitiesFromTake(beats, effectsFile): Capability[]`
  - `mergeCapabilities(section, records): object`
  - `rememberCapabilities(app, records, opts?): object`
  - explore screens gain `from: string|null` and `effect: Effect|null`

- [ ] **Step 1: Write the failing tests**

```js
// core/capability.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  parseLabel, fromNavigation, fromEffect, capabilitiesFromTake, mergeCapabilities, rememberCapabilities,
} from './capability.mjs';
import { loadLearned } from './learned-store.mjs';

const RUN = '2026-09-30T10:00:00.000Z';

test('a press label splits by position: verb, modifiers, head noun', () => {
  assert.deepEqual(parseLabel('🚀 Launch Agent Swarm', { press: true }),
    { verb: 'launch', noun: 'swarm', modifiers: ['agent'], object: 'Agent Swarm' });
  assert.deepEqual(parseLabel('+ Add Advanced Agent', { press: true }),
    { verb: 'add', noun: 'agent', modifiers: ['advanced'], object: 'Advanced Agent' });
});

test('numbers are not nouns; a one-word press has a verb and no noun', () => {
  assert.equal(parseLabel('Open Agent 3', { press: true }).noun, 'agent');
  assert.deepEqual(parseLabel('Launch', { press: true }),
    { verb: 'launch', noun: null, modifiers: [], object: '' });
});

test('a navigation label has no verb in it — every word is the thing', () => {
  assert.deepEqual(parseLabel('Reflective Loop'),
    { verb: 'open', noun: 'loop', modifiers: ['reflective'], object: 'Reflective Loop' });
});

test('a navigation capability is "open <label>" where it was pressed', () => {
  const c = fromNavigation({ name: 'Runs', text: 'Runs', from: 'Home', effect: { url: { from: '/', to: '/runs' } } }, RUN);
  assert.equal(c.verb, 'open');
  assert.equal(c.noun, 'runs');
  assert.equal(c.object, 'Runs');
  assert.equal(c.where, 'Home');
  assert.equal(c.source, 'explore');
  assert.equal(c.lastSeen, '2026-09-30');
});

test('a take capability comes from the press label and its chapter', () => {
  const c = fromEffect({ id: 'go', label: '🚀 Launch Agent Swarm', chapter: 'Graph', needs: 'to-2' },
    { appeared: { headings: ['Run log'] } }, RUN);
  assert.equal(c.verb, 'launch');
  assert.equal(c.noun, 'swarm');
  assert.deepEqual(c.modifiers, ['agent']);
  assert.equal(c.where, 'Graph');
  assert.equal(c.needs, 'to-2');
  assert.deepEqual(c.evidence, { beatId: 'go', screen: 'Graph', run: RUN });
});

test('a label with no words makes no capability', () => {
  assert.equal(fromEffect({ id: 'x', label: '🗑' }, null, RUN), null);
});

test('capabilitiesFromTake skips errors and carries chapters forward', () => {
  const beats = [{ id: 'a', chapter: 'Graph', action: 'hold' }, { id: 'b', action: 'click', label: 'Launch' }];
  const fx = { run: RUN, beats: { b: { effect: null, digest: {} }, a: { error: 'x' } } };
  const out = capabilitiesFromTake(beats, fx);
  assert.equal(out.length, 1);
  assert.equal(out[0].where, 'Graph');
});

test('same verb and noun merge across modifiers; a different noun does not', () => {
  const merged = mergeCapabilities({}, [
    fromEffect({ id: 'a', label: 'Launch Swarm', chapter: 'G' }, null, RUN),
    fromEffect({ id: 'b', label: 'Launch Agent Swarm', chapter: 'G' }, null, RUN),
    fromEffect({ id: 'c', label: 'Export CSV', chapter: 'G' }, null, RUN),
    fromEffect({ id: 'd', label: 'Export PDF', chapter: 'G' }, null, RUN),
    fromEffect({ id: 'e', label: 'Open Agent 3', chapter: 'G' }, null, RUN),
    fromEffect({ id: 'f', label: 'Open Agent 4', chapter: 'G' }, null, RUN),
  ]);
  const byId = Object.fromEntries(Object.values(merged).map((c) => [c.id, c]));
  assert.deepEqual(Object.keys(byId).sort(),
    ['g|export|csv', 'g|export|pdf', 'g|launch|swarm', 'g|open|agent']);
  assert.deepEqual(byId['g|launch|swarm'].variants, ['agent']);
  assert.equal(byId['g|open|agent'].seen, 2);
});

test('merge bumps seen and keeps the newer non-null effect', () => {
  const a = fromEffect({ id: 'b', label: 'Launch', chapter: 'G' }, { text: ['one'] }, RUN);
  const b = fromEffect({ id: 'b', label: 'Launch', chapter: 'G' }, null, '2026-10-01T00:00:00.000Z');
  const merged = mergeCapabilities(mergeCapabilities({}, [a]), [b]);
  const only = Object.values(merged);
  assert.equal(only.length, 1);
  assert.equal(only[0].seen, 2);
  assert.deepEqual(only[0].effect, { text: ['one'] });
  assert.equal(only[0].lastSeen, '2026-10-01');
});

test('rememberCapabilities persists into the learned store', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cap-'));
  try {
    rememberCapabilities('app', [fromEffect({ id: 'b', label: 'Launch', chapter: 'G' }, null, RUN)], { dir });
    assert.equal(Object.keys(loadLearned('app', { dir }).capabilities).length, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
```

Append to `core/knowledge/records.test.mjs`:

```js
test('capabilities are projected and searchable by their effect words', () => {
  const recs = recordsFrom({ app: 'a', capabilities: {
    'g|launch|swarm': { verb: 'launch', noun: 'swarm', variants: ['agent'], object: 'Agent Swarm', where: 'G', effect: { appeared: { headings: ['Run log'] } }, seen: 2 },
  } });
  const c = recs.find((r) => r.kind === 'capability');
  assert.equal(c.id, 'capability:g|launch|swarm');
  assert.ok(c.text.includes('shows Run log'));
  assert.ok(c.text.includes('swarm') && c.text.includes('agent'));
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test core/capability.test.mjs core/knowledge/records.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Implement `core/capability.mjs`**

```js
// core/capability.mjs
// @ts-check
/**
 * What an application can DO, as records — not where it can go.
 *
 * explore.mjs finds screens; a screen is a place. A capability is a verb on an
 * object somewhere, with what it was seen to do: "on Graph, Launch Agent Swarm
 * shows Run log". Two producers, one shape: explore's navigation (free — it
 * already compares before and after) and the take's effects (the payoff presses
 * explore deliberately never makes).
 *
 * ── Nouns and modifiers, by position ────────────────────────────────────────
 *
 * UI labels read "Verb [modifiers] Noun": "Launch Agent Swarm", "Add Advanced
 * Agent". So the first word of a PRESS label is the verb, the last word left is
 * the head noun, and the words between are modifiers. Navigation labels carry
 * no verb ("Reflective Loop"), so navigation is always "open" and every word is
 * the thing. Pure numbers are dropped: "Agent 3" and "Agent 4" are both agents.
 *
 * Position cannot tell an adjective ("Advanced") from a noun used as one
 * ("Agent" in "Agent Swarm"); both play the same role in a label, which is why
 * the field is `modifiers`. No word list and no tagger: an industry's nouns in a
 * general rule is a branch for a named app wearing a disguise (see
 * core/refusals.mjs), and taggers are unreliable on title-case fragments.
 *
 * Capabilities merge on where + verb + NOUN, so "Launch Swarm" and "Launch Agent
 * Swarm" are one thing the app does, with `variants` recording the modifiers
 * seen; "Export CSV" and "Export PDF" stay two.
 */
import { bareLabel } from './refusals.mjs';
import { loadLearned, saveLearned } from './learned-store.mjs';
import { chapterScreens } from './script-command.mjs';

export function parseLabel(label, { press = false } = {}) {
  const all = bareLabel(label).replace(/^[^\p{L}\p{N}]+/u, '').split(/\s+/).filter(Boolean);
  const verb = press ? (all[0] || '').toLowerCase() || null : 'open';
  const rest = press ? all.slice(1) : all;
  const object = rest.join(' ');
  const wordsOnly = rest.filter((w) => !/^\d+$/.test(w)).map((w) => w.toLowerCase());
  return {
    verb,
    noun: wordsOnly.length ? wordsOnly[wordsOnly.length - 1] : null,
    modifiers: wordsOnly.slice(0, -1),
    object,
  };
}

const keyOf = (where, verb, thing) =>
  [where, verb, thing].map((x) => String(x ?? '').toLowerCase().trim()).join('|');
const day = (run) => String(run || '').slice(0, 10) || null;

function record(parsed, { where, needs, effect, source, evidence, run }) {
  return {
    id: keyOf(where, parsed.verb, parsed.noun ?? parsed.object),
    verb: parsed.verb, noun: parsed.noun, modifiers: parsed.modifiers,
    variants: parsed.modifiers.length ? [parsed.modifiers.join(' ')] : [],
    object: parsed.object, where, needs, effect: effect ?? null, source,
    evidence, seen: 1, lastSeen: day(run),
  };
}

export function fromNavigation(screen, run) {
  const parsed = parseLabel(screen.text || screen.name);
  const where = screen.from ?? null;
  return record(parsed, {
    where, needs: null, effect: screen.effect, source: 'explore',
    evidence: { screen: screen.name, run }, run,
  });
}

export function fromEffect(beat, effect, run) {
  const parsed = parseLabel(beat.label || beat.text || '', { press: true });
  if (!parsed.verb) return null;
  const where = beat.chapter ?? null;
  return record(parsed, {
    where, needs: beat.needs ?? null, effect, source: 'take',
    evidence: { beatId: beat.id, screen: where, run }, run,
  });
}

export function capabilitiesFromTake(beats, fx) {
  return chapterScreens(beats)
    .filter((b) => fx?.beats?.[b.id] && !fx.beats[b.id].error)
    .map((b) => fromEffect(b, fx.beats[b.id].effect, fx.run))
    .filter(Boolean);
}

export function mergeCapabilities(section = {}, records = []) {
  const out = { ...section };
  for (const r of records) {
    const prev = out[r.id];
    out[r.id] = prev
      ? { ...prev, seen: (prev.seen || 0) + 1, lastSeen: r.lastSeen, evidence: r.evidence,
        effect: r.effect ?? prev.effect ?? null,
        // Every modifier this thing has been seen with — "agent" for "Launch
        // Agent Swarm" when the record began as plain "Launch Swarm".
        variants: [...new Set([...(prev.variants || []), ...(r.variants || [])])] }
      : r;
  }
  return out;
}

/** Load, merge, save. Throws on a corrupt store, as every learned write does. */
export function rememberCapabilities(app, records, opts = {}) {
  const store = loadLearned(app, opts);
  store.capabilities = mergeCapabilities(store.capabilities, records);
  saveLearned(store, opts);
  return store.capabilities;
}
```

- [ ] **Step 4: Store section and projection**

`core/learned-store.mjs`: add `'capabilities'` to the end of `SECTIONS`, and document it in the section comment block above (`capabilities  where|verb|object → what a control was seen to do (core/capability.mjs)`).

`core/knowledge/records.mjs`: `import { effectWords } from '../effect.mjs';` and before `return out;`:

```js
  for (const [key, rec] of Object.entries(store?.capabilities || {})) {
    out.push({
      id: `capability:${key}`,
      kind: 'capability',
      app,
      // Findable by the verb, the thing, the screen, and what it did.
      text: [rec?.verb, rec?.noun, ...(rec?.variants || []), rec?.object, rec?.where,
        rec?.effect ? effectWords(rec.effect) : null].filter(Boolean),
      verb: rec?.verb ?? null,
      noun: rec?.noun ?? null,
      variants: rec?.variants ?? [],
      object: rec?.object ?? null,
      where: rec?.where ?? null,
      effect: rec?.effect ?? null,
      seen: rec?.seen ?? 0,
    });
  }
```

- [ ] **Step 5: Explore keeps the navigation diff**

In `core/explore.mjs`, add imports `import { diffDigests } from './effect.mjs';` (and `digestEvidence` is already imported — confirm). Declare `let beforeProbe;` beside `let beforeSig;` (~line 368) and change the measurement to:

```js
        beforeProbe = await probePage(page, {
          ...opts, url: page.url(), settleMs: 0, log: () => {},
        });
        beforeSig = signature(beforeProbe);
```

In the `arrived` object literal add:

```js
        // Where it was pressed and what it changed — the comparison this loop
        // always made to classify the target, kept instead of discarded.
        from: screens.find((s) => signature(s.probe) === beforeSig)?.name ?? null,
        effect: diffDigests(digestEvidence(beforeProbe), digestEvidence(probe)),
```

- [ ] **Step 6: Tour and from-take remember capabilities**

`core/tour-command.mjs`, in `walkApp` right after the `remember(known.store, {...})` call:

```js
  // What the walk found the app can do, beside what it learned about controls.
  // Screen 0 is the front door: nothing was pressed to reach it.
  const run = new Date().toISOString();
  rememberCapabilities(name, (out.screens || []).slice(1).map((s) => fromNavigation(s, run)), learnedOpts || {});
```

with `import { fromNavigation, rememberCapabilities } from './capability.mjs';`.

`core/script/from-take.mjs`, after `rememberDialogue(...)`:

```js
  rememberCapabilities(profile.name, capabilitiesFromTake(before, effects), learnedDir ? { dir: learnedDir } : {});
```

with `import { capabilitiesFromTake, rememberCapabilities } from '../capability.mjs';`. Add to the "generated lines are rewritten" test in `from-take.test.mjs`:

```js
    const { loadLearned } = await import('../learned-store.mjs');
    const caps = loadLearned('ft', { dir: join(profile.dir, 'learned') }).capabilities;
    assert.ok(Object.values(caps).some((c) => c.verb === 'launch' && c.source === 'take'));
```

- [ ] **Step 7: Run to verify pass**

Run: `node --test core/capability.test.mjs core/knowledge/*.test.mjs core/learned*.test.mjs core/explore.test.mjs core/tour-command.test.mjs core/script/from-take.test.mjs`
Expected: PASS. If `tour-command.test.mjs` runs without a `learnedOpts` dir and now writes to `~/.cofisample`, pass the temp `learnedOpts` that test already uses to `rememberCapabilities` (it is threaded as `learnedOpts`); never let a test write the real store.

- [ ] **Step 8: Commit**

```bash
npm test && npm run typecheck
git add core/capability.mjs core/capability.test.mjs core/learned-store.mjs core/knowledge/records.mjs core/knowledge/records.test.mjs core/explore.mjs core/tour-command.mjs core/script/from-take.mjs core/script/from-take.test.mjs
git commit -m "capability: record what the app can do from navigation and the take"
```

---

### Task 10: Capabilities in analysis.md, docs, and a real run

**Files:**
- Modify: `core/analysis.mjs` (`analysisMarkdown` ~line 138), `core/analysis.test.mjs`, `core/tour-command.mjs` (the `analysisMarkdown` call), `CLAUDE.md`

**Interfaces:**
- Consumes: `effectWords` (Task 1); the learned store's `capabilities` (Task 9); `recall` already imported in `tour-command.mjs`.
- Produces: `analysisMarkdown({ ..., capabilities = [] })` with a `## Capabilities` section.

- [ ] **Step 1: Write the failing tests** (append to `core/analysis.test.mjs`)

```js
test('capabilities are listed with what they did', () => {
  const md = analysisMarkdown({ name: 'x', screens: [], capabilities: [
    { verb: 'launch', noun: 'swarm', variants: ['agent'], object: 'Agent Swarm', where: 'Graph', effect: { appeared: { headings: ['Run log'] } }, source: 'take' },
    { verb: 'open', noun: 'runs', variants: [], object: 'Runs', where: 'Home', effect: null, source: 'explore' },
    { verb: 'launch', noun: null, variants: [], object: '', where: 'Graph', effect: null, source: 'take' },
  ] });
  assert.match(md, /## Capabilities/);
  assert.match(md, /\| Graph \| launch swarm \(agent\) \| shows Run log \|/);
  assert.match(md, /\| Home \| open runs \| nothing visible changed \|/);
  assert.match(md, /\| Graph \| launch \| nothing visible changed \|/);
});

test('no capabilities is said out loud, not left blank', () => {
  assert.match(analysisMarkdown({ name: 'x', screens: [] }), /None recorded yet/);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test core/analysis.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Implement**

In `core/analysis.mjs` add `import { effectWords } from './effect.mjs';` and:

```js
/** What the app was seen to do. Empty is said, so "none" and "broken" differ. */
function capabilityTable(capabilities = []) {
  if (!capabilities.length) {
    return '_None recorded yet — navigation appears after a tour, payoff effects after '
      + '`cofisample script --from-take`._';
  }
  return ['| Where | Does | Effect |', '|---|---|---|',
    ...capabilities.map((c) => {
      // The thing first, then the modifiers it was seen with: "launch swarm (agent)".
      const does = [c.verb, c.noun ?? (c.object || null)].filter(Boolean).join(' ')
        + (c.variants?.length ? ` (${c.variants.join(', ')})` : '');
      return `| ${c.where || '—'} | ${does} | ${effectWords(c.effect)} |`;
    }),
  ].join('\n');
}
```

Change the signature to `analysisMarkdown({ name, url, screens = [], skipped = [], policy = {}, capabilities = [] } = {})`, update its JSDoc, and add after the Navigation section:

```
## Capabilities

${capabilityTable(capabilities)}
```

In `core/tour-command.mjs`'s return, pass the store's records:

```js
    analysis: analysisMarkdown({
      name, url: flags.url, screens, skipped, policy: { refuse, kind },
      capabilities: Object.values(recall(name, opts.learnedOpts || {}, () => {}).store.capabilities || {}),
    }),
```

- [ ] **Step 4: Run to verify pass**

Run: `node --test core/analysis.test.mjs core/tour-command.test.mjs`
Expected: PASS.

- [ ] **Step 5: Document the contract in `CLAUDE.md`**

In "Pipeline stages hand off through files", change the capture line and add a paragraph after the `revoice` paragraph:

```
capture  → work/base.webm, work/timeline.json, work/effects.json
```

```
`script --from-take` rewrites dialogue from `work/effects.json` — what each
state-changing beat was filmed doing — instead of re-probing the app. It refuses
effects whose `run` differs from `timeline.json`'s, and a take that did not film
every beat. It never changes typed text (already on camera), and never replaces
a line a person edited: writers record hashes in `dialogue.generated.json`
beside the profile, and a profile without one is treated as entirely
hand-edited until `--overwrite` / `--overwrite-beats`. Then overlay → narrate →
render; no re-capture. Like `script`, it is never part of `build`.
```

- [ ] **Step 6: Real run against the bundled demo app**

Read `.claude/skills/run-cofisample/SKILL.md` first (it lists the traps: the demo app must be served, a failed capture poisons `work/`, the demo profile's pinned Kokoro voice fails `build` — use `--provider say` or skip narrate). Then:

```bash
node .claude/skills/run-cofisample/driver.mjs smoke            # expect exit 0
node .claude/skills/run-cofisample/driver.mjs serve-demo &     # the app to film
./scripts/cofisample capture --profile profiles/demo-app
node -e 'const e=require("./profiles/demo-app/work/effects.json"),t=require("./profiles/demo-app/work/timeline.json");console.log(e.run===t.run, Object.keys(e.beats))'
./scripts/cofisample degap --profile profiles/demo-app
./scripts/cofisample script --profile profiles/demo-app --from-take --overwrite --dry-run
```

Expected:
- `true` and at least one beat id printed by the `node -e` line.
- degap log lists `effect probe before/after …` cuts.
- The dry-run diff shows at least one press beat whose new narration names something from its effect (compare against `effects.json`). If every effect is `null`, the demo app has no state-changing beats that change the page — record that in the commit message and check with a profile that does, rather than weakening a rule.
- Render once (`overlay`, `narrate --provider say`, `render`) and read `profiles/demo-app/dist/poster.jpg` to confirm no probe artefact is visible and captions still sit on their beats.

Do **not** commit `profiles/demo-app/work/` or `dist/`.

- [ ] **Step 7: Commit**

```bash
npm test && npm run typecheck
git add core/analysis.mjs core/analysis.test.mjs core/tour-command.mjs CLAUDE.md
git commit -m "analysis: list capabilities; document effects.json and script --from-take"
```

---

## Spec coverage check

| Spec requirement | Task |
|---|---|
| `diffDigests`, effect shape, noise via double read | 1, 5 |
| `capture-effects.mjs`, state-changing beats only, gaps for degap, `{ error }` never fails a take | 5 |
| `effects.json` run guard, partial / changed beats refusals, native unsupported | 5, 6 |
| budgets from measured slots | 2, 8 |
| writer gets per-beat effect; cloud rule; heuristic effect line; null press reported | 7, 8 |
| `fromTake` whitelist refuses `typeText` | 3 |
| hand-edit sidecar, no sidecar ⇒ all kept, `--overwrite` / `--overwrite-beats` | 4, 8 |
| sidecar written by `tour --writer` and `script` | 4 |
| flags in `flags.mjs`, validators in `OPTIONS` refusing `-`-leading | 8 |
| capability record shape, navigation + take producers, merge, learned-store section, `recordsFrom` | 9 |
| nouns and modifiers by position; merge on where + verb + noun; `variants` | 9, 10 |
| state changes (adjective case) in effects, writers | 1, 7 |
| analysis.md Capabilities | 10 |
| real run, poster check, degapped duration | 10 |
