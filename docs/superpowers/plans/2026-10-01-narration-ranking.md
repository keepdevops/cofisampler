# Narration Ranking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Choose each beat's caption and narration by explained, deterministic scores over the existing line and the writer's candidates, instead of letting the last writer win.

**Architecture:** A new pure module `core/script/rank.mjs` segments words with `Intl.Segmenter`, scores a line per field against a one-table rubric, and picks a winner per field (ties: existing, then primary, then alternatives in order). The offline writer returns `alternatives` beside its primary line; `composeScript` splits them off before the `applyScript` whitelist, validates them with the same `checkLine`, ranks after `retryTight` and before the echo pass, and logs one note per non-primary choice.

**Tech Stack:** Node ≥18 ESM, `node:test` + `node:assert/strict`, `Intl.Segmenter` (built in). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-10-01-narration-ranking-design.md`

## Global Constraints

- Points, verbatim from the spec: grounded **+2**, named **+1**, fits **+1**, over **−2**, clipped **−3**, long **−1**, list **−2**, glyph **−2**, stock **−1**; refused = never chosen while another candidate exists. All in one `POINTS` table at the top of `rank.mjs`.
- Ties: **existing → primary → alternatives in the order given**.
- Per field: caption and narration are chosen independently. `chapter` and `typeText` are never ranked.
- "Word" = word-like segment from `Intl.Segmenter` (granularity `word`), never a split on spaces. Significant = length ≥4, or length ≥2 in Han/Hiragana/Katakana/Hangul/Thai (Unicode script properties).
- List separators: `", "` `"、"` `"，"` `"; "`. An effect item counts as present when its first three words appear.
- `named` and `stock` judge English lines only (a non-English line is neither penalised nor rewarded by them).
- Caption soft limit is `CAPTION_SOFT` (52) imported from `core/script/apply.mjs`; word counts for `fits`/`over` split on whitespace, as `core/word-budget.mjs` does.
- Stock patterns are derived from `PRESS_LINES` / `PRESS_CAPTIONS` exported from `core/script/heuristic.mjs` — never copied — plus dialogue-memory `stockBan` stems.
- No domain vocabulary in `core/`. Comments explain why. Every catch logs or rethrows naming the fix.
- Hand-edit protection (`keepHandEdits`) and `keepFailed` stay downstream and unchanged.
- `core/script-command.mjs` (331 LOC) and `core/script/heuristic.mjs` (401 LOC) get glue only; logic lives in `rank.mjs`.
- Run `npm run typecheck` and the suite before every commit. The full suite hangs in this environment on `core/listen.test.mjs` (mic), so run it without that file:
  `node --test $(node -e 'console.log(require("./package.json").scripts.test.replace(/^node --test /,""))' | tr ' ' '\n' | grep -v '^core/listen.test.mjs$')`
- Commit with explicit paths only (never `-A`); the tree holds the user's uncommitted `profiles/` edits. End messages with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A clipped item still makes a list** — "Edit Agent, Lower these to reduce projected memory" holds only a prefix of the help-text item → pinned in Task 1 (`list counts an item by its first three words`).
2. **Re-runs stay byte-identical with ranking on** — ties and candidate order must be deterministic → pinned in Task 4 (`undo then re-run … with ranking`).
3. **An alternative cannot bypass the whitelist** — a 90-character alternative caption must be refused like a primary one → pinned in Task 4.
4. **Arrows in count/state captions are not glyph noise** — "Agents: 2 → 3" must not lose −2 → pinned in Task 1.
5. **A filename or version is not a selector** — "Report.pdf ready", "v1.2 shipped" must not be refused → pinned in Task 1.

---

## File map

| File | Status | Responsibility |
|---|---|---|
| `core/script/rank.mjs` | create | words, evidence, `scoreLine`, `explain`, `rankField`, `rankBeats`, `splitAlternatives`, `rankContext` |
| `core/script/rank.test.mjs` | create | rubric, tie-breaks, refusal, CJK, split/validate |
| `core/script/apply.mjs` | modify | export `checkLine` |
| `core/script/effect-line.mjs` | modify | `effectCandidates(beat)` |
| `core/script/heuristic.mjs` | modify | export `PRESS_LINES`, `PRESS_CAPTIONS`; return `alternatives` |
| `core/script/index.mjs` | modify | document `alternatives` in the writer contract |
| `core/script-command.mjs` | modify | split → apply → retry → **rank** → strip |

---

### Task 1: The rubric — words, evidence and `scoreLine`

**Files:**
- Create: `core/script/rank.mjs`, `core/script/rank.test.mjs`
- Modify: `core/script/heuristic.mjs` (export `PRESS_LINES`, `PRESS_CAPTIONS` — change `const` to `export const`, nothing else)

**Interfaces:**
- Produces:
  - `POINTS` — the table above
  - `words(text): string[]` — word-like segments
  - `significant(word): boolean`
  - `evidenceWords({ digest?, effect?, label? }): Set<string>` — lower-cased significant words
  - `scoreLine(field: 'caption'|'narration', text: string|false, ctx): { score: number, refused: boolean, breakdown: { check: string, points: number }[] }` where `ctx = { words?: number, effect?: object|null, evidence: Set<string>, stockBan?: string[] }`
  - `explain(result): string` — e.g. `"+2: grounded +2"` / `"0: grounded +2, list −2"`

- [ ] **Step 1: Write the failing tests**

```js
// core/script/rank.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { words, significant, evidenceWords, scoreLine, explain, POINTS } from './rank.mjs';

const ev = (...xs) => new Set(xs);
const checks = (r) => r.breakdown.map((b) => b.check);

test('words segment text without spaces', () => {
  assert.deepEqual(words('Edit Agent'), ['Edit', 'Agent']);
  assert.deepEqual(words('报告已生成'), ['报告', '已', '生成']);
});

test('significant: 4+ chars, or 2+ in a script without spaces', () => {
  assert.equal(significant('the'), false);
  assert.equal(significant('Agent'), true);
  assert.equal(significant('报告'), true);
  assert.equal(significant('已'), false);
});

test('evidence gathers the screen, the effect and the label', () => {
  const e = evidenceWords({
    digest: { headings: ['Configure Agents'], help: [{ label: 'Edit', text: 'Change the model' }] },
    effect: { appeared: { items: ['Edit Agent'] } },
    label: '🚀 Launch Agent Swarm',
  });
  for (const w of ['configure', 'agents', 'agent', 'change', 'model', 'launch', 'swarm']) assert.ok(e.has(w), w);
  assert.ok(!e.has('the'));
});

test('grounded: shares a significant word with the evidence', () => {
  assert.ok(checks(scoreLine('caption', 'Edit Agent', { evidence: ev('agent') })).includes('grounded'));
  assert.ok(!checks(scoreLine('caption', 'Wire it up.', { evidence: ev('agent') })).includes('grounded'));
  assert.ok(checks(scoreLine('caption', '报告已生成', { evidence: ev('报告') })).includes('grounded'));
  assert.ok(!checks(scoreLine('caption', '报告已生成', { evidence: ev('已') })).includes('grounded'));
});

test('the live title-plus-help caption scores 0, the title alone +2', () => {
  const effect = { appeared: { items: ['Edit Agent', 'Lower these to reduce projected memory (KV cache) when Launch is blocked for OOM risk.'] } };
  const evidence = evidenceWords({ effect });
  const glued = scoreLine('caption', 'Edit Agent, Lower these to reduce projected memory', { effect, evidence });
  const alone = scoreLine('caption', 'Edit Agent', { effect, evidence });
  assert.equal(alone.score, 2);
  assert.equal(glued.score, 0);
  assert.ok(checks(glued).includes('list'), 'list counts an item by its first three words');
});

test('list: three parts on any separator', () => {
  for (const t of ['A thing, B thing, C thing', 'A、B、C', 'A，B，C', 'one; two; three']) {
    assert.ok(checks(scoreLine('caption', t, { evidence: ev() })).includes('list'), t);
  }
  assert.ok(!checks(scoreLine('caption', 'Agents: 2 → 3', { evidence: ev() })).includes('list'));
});

test('glyph noise after the first token; arrows and a leading icon are fine', () => {
  assert.ok(checks(scoreLine('caption', '✓ Swarm online ✕, agents, ● ● ●', { evidence: ev() })).includes('glyph'));
  assert.ok(!checks(scoreLine('caption', '🚀 Launch Agent Swarm', { evidence: ev() })).includes('glyph'));
  assert.ok(!checks(scoreLine('caption', 'Agents: 2 → 3', { evidence: ev() })).includes('glyph'));
});

test('clipped, named, fits and over judge narration against the budget', () => {
  const clipped = scoreLine('narration', '🚀 Launch Agent Swarm brings…', { words: 9, evidence: ev() });
  assert.ok(checks(clipped).includes('clipped'));
  assert.ok(!checks(clipped).includes('fits'));
  const subjectless = scoreLine('narration', 'It brings up Swarm online.', { words: 9, evidence: ev() });
  assert.ok(!checks(subjectless).includes('named'));
  const named = scoreLine('narration', 'Launch brings up Swarm online.', { words: 9, evidence: ev() });
  assert.ok(checks(named).includes('named') && checks(named).includes('fits'));
  const over = scoreLine('narration', 'one two three four five six seven eight nine ten.', { words: 9, evidence: ev() });
  assert.ok(checks(over).includes('over'));
});

test('named and stock leave a non-English line unscored', () => {
  const r = scoreLine('narration', 'エージェントを編集します。', { words: 9, evidence: ev() });
  assert.ok(!checks(r).includes('named') && !checks(r).includes('stock'));
});

test('long captions lose a point', () => {
  assert.ok(checks(scoreLine('caption', 'x'.repeat(53), { evidence: ev() })).includes('long'));
});

test('stock: the writer\'s own templates and memory stems', () => {
  assert.ok(checks(scoreLine('caption', '✎ Edit — done.', { evidence: ev() })).includes('stock'));
  assert.ok(checks(scoreLine('narration', 'That is History doing its job.', { evidence: ev() })).includes('stock'));
  assert.ok(checks(scoreLine('caption', 'Unleash your workflow', { evidence: ev(), stockBan: ['unleash'] })).includes('stock'));
  assert.ok(!checks(scoreLine('caption', 'Edit Agent', { evidence: ev() })).includes('stock'));
});

test('selectors and positional node names are refused; filenames are not', () => {
  for (const t of ['node@312,140 → Model', 'div.cf-node__handle.source:nth-of-type(2) →', '[data-handleid="in-3"]', '#root.main > div']) {
    assert.equal(scoreLine('caption', t, { evidence: ev() }).refused, true, t);
  }
  for (const t of ['Report.pdf ready', 'v1.2 shipped', 'e.g. a model']) {
    assert.equal(scoreLine('caption', t, { evidence: ev() }).refused, false, t);
  }
});

test('false (deliberately silent) scores 0 with no checks', () => {
  assert.deepEqual(scoreLine('narration', false, { words: 9, evidence: ev('x') }), { score: 0, refused: false, breakdown: [] });
});

test('explain prints the arithmetic', () => {
  assert.equal(explain({ score: 0, breakdown: [{ check: 'grounded', points: 2 }, { check: 'list', points: -2 }] }), '0: grounded +2, list −2');
  assert.equal(explain({ score: 2, breakdown: [{ check: 'grounded', points: 2 }] }), '+2: grounded +2');
  assert.equal(POINTS.clipped, -3);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test core/script/rank.test.mjs`
Expected: FAIL — `Cannot find module './rank.mjs'`.

- [ ] **Step 3: Export the templates**

In `core/script/heuristic.mjs` change `const PRESS_LINES = [` to `export const PRESS_LINES = [` and `const PRESS_CAPTIONS = [` to `export const PRESS_CAPTIONS = [`. Nothing else.

- [ ] **Step 4: Implement `rank.mjs` (rubric half)**

```js
// core/script/rank.mjs
// @ts-check
/**
 * Choose each beat's line by explained scores, instead of the last writer winning.
 *
 * The offline writer let an observed effect always replace the label line, and
 * composeScript let the writer always replace the existing line. Nothing
 * compared them, so a live take burned "Edit Agent, Lower these to reduce
 * projected memory" into the picture when "Edit Agent" was the line.
 *
 * Every number below is a stated opinion — the agent-score.mjs style — tuned
 * on two English, browser-driven apps and expected to move with evidence. A
 * score is always returned with the arithmetic that produced it.
 *
 * Words come from Intl.Segmenter, never a split on spaces, so text without
 * spaces (CJK, Thai) is judged too. `named` and `stock` judge English lines:
 * they target the offline writer's own English templates. See the spec's
 * "Language and scope" for the limits.
 */
import { CAPTION_SOFT } from './apply.mjs';
import { PRESS_LINES, PRESS_CAPTIONS } from './heuristic.mjs';
import { effectWords, EFFECT_KINDS } from '../effect.mjs';

export const POINTS = {
  grounded: 2, named: 1, fits: 1, over: -2, clipped: -3,
  long: -1, list: -2, glyph: -2, stock: -1,
};

const SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'word' });
/** Scripts written without spaces: a 2-character word there carries meaning. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;
const LIST_SEPARATORS = /, |、|，|; /;
/** Ordinary punctuation and arrows — not glyph noise. */
const PUNCT = /^[—–\-:,.;!?…→←↔]+$/;
/** Selector syntax and the probe's positional node names: identities, not words. */
const SELECTORISH = /node@-?\d+,-?\d+|:nth-(?:child|of-type)\(|\[(?:data|aria)-[\w-]+|#[A-Za-z][\w-]*\.[A-Za-z]|\b[a-z]+\.[a-z][\w-]*__[\w-]+|#[A-Za-z][\w-]*\s*>/;
const ENGLISH = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]+$/u;
const SUBJECTLESS = /^(it|this|that)\b/i;

/** @param {string} text */
export function words(text) {
  return [...SEGMENTER.segment(String(text ?? ''))].filter((s) => s.isWordLike).map((s) => s.segment);
}

/** @param {string} w */
export function significant(w) {
  const s = String(w);
  return s.length >= 4 || (s.length >= 2 && UNSPACED.test(s));
}

/** Every string in a digest, however it is nested. @param {unknown} v @param {string[]} out */
function strings(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, out);
  return out;
}

/** @param {{ digest?: object, effect?: object|null, label?: string }} o */
export function evidenceWords({ digest, effect, label } = {}) {
  const text = [...strings(digest), effect ? effectWords(effect) : '', label || ''].join(' ');
  return new Set(words(text).filter(significant).map((w) => w.toLocaleLowerCase()));
}

/** The template a function renders, as an anchored pattern. @param {(w: string) => string} fn */
function templatePattern(fn) {
  const MARK = '\u0000';
  const body = fn(MARK).replace(/[.!?…]+$/, '')
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(MARK, '.+');
  return new RegExp(`^${body}[.!?…]*$`, 'i');
}
const STOCK = [...PRESS_LINES, ...PRESS_CAPTIONS].map(templatePattern);

/** Items from an effect present in text — matched by their first three words. */
function itemsPresent(text, effect) {
  const items = EFFECT_KINDS.flatMap((k) => effect?.appeared?.[k] || []);
  const lower = text.toLocaleLowerCase();
  let n = 0;
  for (const item of new Set(items)) {
    const segs = [...SEGMENTER.segment(String(item))].filter((s) => s.isWordLike).slice(0, 3);
    if (!segs.length) continue;
    const last = segs[segs.length - 1];
    const prefix = String(item).slice(0, last.index + last.segment.length).toLocaleLowerCase();
    if (lower.includes(prefix)) n += 1;
  }
  return n;
}

/**
 * @param {'caption'|'narration'} field
 * @param {string|false} text
 * @param {{ words?: number, effect?: object|null, evidence: Set<string>, stockBan?: string[] }} ctx
 */
export function scoreLine(field, text, ctx) {
  if (text === false) return { score: 0, refused: false, breakdown: [] };
  const t = String(text ?? '').trim();
  /** @type {{ check: string, points: number }[]} */
  const breakdown = [];
  const add = (/** @type {keyof typeof POINTS} */ check) => breakdown.push({ check, points: POINTS[check] });
  const refused = SELECTORISH.test(t);
  const english = ENGLISH.test(t);

  if (words(t).some((w) => significant(w) && ctx.evidence?.has(w.toLocaleLowerCase()))) add('grounded');
  if (field === 'narration') {
    const n = t.split(/\s+/).filter(Boolean).length;
    const budget = Number(ctx.words);
    if (english && !SUBJECTLESS.test(t)) add('named');
    if (Number.isFinite(budget) && budget > 0) {
      if (n > budget) add('over');
      else if (!/(…|\.\.\.)$/.test(t)) add('fits');
    }
  }
  if (/(…|\.\.\.)$/.test(t)) add('clipped');
  if (field === 'caption' && t.length > CAPTION_SOFT) add('long');
  if (itemsPresent(t, ctx.effect) >= 2 || t.split(LIST_SEPARATORS).length >= 3) add('list');
  if (t.split(/\s+/).slice(1).some((tok) => tok && !/[\p{L}\p{N}]/u.test(tok) && !PUNCT.test(tok))) add('glyph');
  const stem = (ctx.stockBan || []).some((s) => s && t.toLocaleLowerCase().includes(String(s).toLocaleLowerCase()));
  if (english && (STOCK.some((re) => re.test(t)) || stem)) add('stock');

  return { score: breakdown.reduce((a, b) => a + b.points, 0), refused, breakdown };
}

const signed = (n) => (n > 0 ? `+${n}` : (n < 0 ? `−${-n}` : '0'));

/** @param {{ score: number, breakdown: { check: string, points: number }[] }} r */
export function explain(r) {
  const parts = r.breakdown.map((b) => `${b.check} ${signed(b.points)}`).join(', ');
  return parts ? `${signed(r.score)}: ${parts}` : signed(r.score);
}
```

- [ ] **Step 5: Run to verify pass**

Run: `node --test core/script/rank.test.mjs core/script/heuristic.test.mjs`
Expected: PASS. If `'⚠ an import cycle'` appears (rank → heuristic → … → rank), there is none today; heuristic does not import rank.

- [ ] **Step 6: Commit**

```bash
npm run typecheck   # and the suite command from Global Constraints
git add core/script/rank.mjs core/script/rank.test.mjs core/script/heuristic.mjs
git commit -m "rank: score a line by explained, language-aware rules" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Choosing — `rankField` and `rankBeats`

**Files:**
- Modify: `core/script/rank.mjs`
- Test: `core/script/rank.test.mjs`

**Interfaces:**
- Consumes: `scoreLine`, `explain` (Task 1).
- Produces:
  - `rankField(field, candidates: { source: 'existing'|'primary'|'alternative', value: string|false|undefined }[], ctx) → { winner: candidate|null, scored: { candidate, result }[] }`
  - `rankBeats(before: Beat[], after: Beat[], alternatives: Map<string, {caption?, narration?}[]>, ctxFor: (beat) => ctx) → { beats: Beat[], notes: string[] }`

- [ ] **Step 1: Write the failing tests** (append)

```js
import { rankField, rankBeats } from './rank.mjs';

test('the best score wins; ties go existing → primary → alternatives', () => {
  // The effect is what makes the glued caption a list (−2); without it the two
  // would tie and the primary would keep it.
  const ctx = { evidence: ev('agent'), effect: { appeared: { items: ['Edit Agent', 'Lower these to reduce projected memory'] } } };
  const best = rankField('caption', [
    { source: 'existing', value: '✎ Edit — done.' },
    { source: 'primary', value: 'Edit Agent, Lower these to reduce' },
    { source: 'alternative', value: 'Edit Agent' },
  ], ctx);
  assert.equal(best.winner.value, 'Edit Agent');
  const tie = rankField('caption', [
    { source: 'existing', value: 'Plain one' },
    { source: 'primary', value: 'Plain two' },
  ], ctx);
  assert.equal(tie.winner.source, 'existing');
});

test('a refused candidate never wins while another exists', () => {
  const r = rankField('caption', [
    { source: 'existing', value: 'Wire it up.' },
    { source: 'primary', value: 'node@312,140 → Model' },
  ], { evidence: ev('model', 'node') });
  assert.equal(r.winner.source, 'existing');
});

test('absent or empty values are not candidates', () => {
  const r = rankField('caption', [{ source: 'existing', value: undefined }, { source: 'primary', value: '' }], { evidence: ev() });
  assert.equal(r.winner, null);
});

test('rankBeats chooses per field and notes only non-primary choices', () => {
  const before = [{ id: 'a', caption: '✎ Edit — done.', narration: 'One press of ✎ Edit…' }];
  const after = [{ id: 'a', caption: 'Edit Agent, Lower these to reduce', narration: 'Edit brings up Edit Agent.' }];
  const alts = new Map([['a', [{ caption: 'Edit Agent' }]]]);
  const effect = { appeared: { items: ['Edit Agent', 'Lower these to reduce projected memory'] } };
  const out = rankBeats(before, after, alts, () => ({ words: 9, evidence: ev('edit', 'agent'), effect }));
  assert.equal(out.beats[0].caption, 'Edit Agent');
  assert.equal(out.beats[0].narration, 'Edit brings up Edit Agent.');
  assert.equal(out.notes.length, 1);
  assert.match(out.notes[0], /^a caption: "Edit Agent" \(\+2: grounded \+2\) over "Edit Agent, Lower these to reduce" \(/);
});

test('a tie kept on the existing line says so', () => {
  const before = [{ id: 'b', narration: 'One press of Launch…' }];
  const after = [{ id: 'b', narration: 'Launch Agent Swarm brings…' }];
  const out = rankBeats(before, after, new Map(), () => ({ words: 9, evidence: ev('launch') }));
  assert.equal(out.beats[0].narration, 'One press of Launch…');
  assert.match(out.notes[0], /b narration: kept "One press of Launch…" .* — tie, existing wins$/);
});

test('rankBeats never adds a field the beat did not have and no candidate offers', () => {
  const out = rankBeats([{ id: 'c' }], [{ id: 'c', caption: 'X' }], new Map(), () => ({ evidence: ev() }));
  assert.deepEqual(out.beats[0], { id: 'c', caption: 'X' });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test core/script/rank.test.mjs`
Expected: FAIL — `rankField` is not exported.

- [ ] **Step 3: Implement** (append to `rank.mjs`)

```js
/**
 * @param {'caption'|'narration'} field
 * @param {{ source: string, value: string|false|undefined }[]} candidates — in tie-break order
 */
export function rankField(field, candidates, ctx) {
  const live = candidates.filter((c) => c.value === false || (typeof c.value === 'string' && c.value.trim()));
  const scored = live.map((candidate) => ({ candidate, result: scoreLine(field, candidate.value, ctx) }));
  const allowed = scored.some((s) => !s.result.refused) ? scored.filter((s) => !s.result.refused) : scored;
  let best = null;
  // Strictly greater: the earliest candidate keeps a tie, so the order given
  // (existing, primary, alternatives) is the tie-break and re-runs are stable.
  for (const s of allowed) if (!best || s.result.score > best.result.score) best = s;
  return { winner: best ? best.candidate : null, scored };
}

const quote = (v) => (v === false ? '(silent)' : `"${v}"`);

/**
 * @param {any[]} before the beats as they were
 * @param {any[]} after  the writer's applied lines (the primaries)
 * @param {Map<string, { caption?: string|false, narration?: string|false }[]>} alternatives
 * @param {(beat: any) => any} ctxFor
 */
export function rankBeats(before, after, alternatives, ctxFor) {
  const was = new Map(before.map((b) => [b.id, b]));
  /** @type {string[]} */
  const notes = [];
  const beats = after.map((b) => {
    const ctx = ctxFor(b);
    const next = { ...b };
    for (const field of /** @type {const} */ (['caption', 'narration'])) {
      const candidates = [
        { source: 'existing', value: was.get(b.id)?.[field] },
        { source: 'primary', value: b[field] },
        ...(alternatives.get(b.id) || []).map((a) => ({ source: 'alternative', value: a[field] })),
      ];
      const { winner, scored } = rankField(field, candidates, ctx);
      if (!winner) continue;
      next[field] = winner.value;
      if (winner.source === 'primary') continue;
      const won = scored.find((s) => s.candidate === winner);
      const primary = scored.find((s) => s.candidate.source === 'primary');
      if (!primary || !won) continue;
      const tie = won.result.score === primary.result.score;
      notes.push(winner.source === 'existing'
        ? `${b.id} ${field}: kept ${quote(winner.value)} (${explain(won.result)}) over ${quote(primary.candidate.value)} (${explain(primary.result)})${tie ? ' — tie, existing wins' : ''}`
        : `${b.id} ${field}: ${quote(winner.value)} (${explain(won.result)}) over ${quote(primary.candidate.value)} (${explain(primary.result)})`);
    }
    return next;
  });
  return { beats, notes };
}
```

- [ ] **Step 4: Run to verify pass**

Run: `node --test core/script/rank.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
npm run typecheck   # and the suite
git add core/script/rank.mjs core/script/rank.test.mjs
git commit -m "rank: choose per field, ties to the existing line, notes say why" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: The offline writer offers candidates

**Files:**
- Modify: `core/script/effect-line.mjs`, `core/script/heuristic.mjs` (write loop only), `core/script/index.mjs` (header comment)
- Test: `core/script/effect-line.test.mjs`, `core/script/heuristic.test.mjs`

**Interfaces:**
- Produces:
  - `effectCandidates(beat): { caption: string, narration: string }[]` — one per appeared item, at most three, in order
  - heuristic `write` lines may carry `alternatives: { caption?, narration? }[]` (only when an effect line replaced the label line)

- [ ] **Step 1: Write the failing tests** (append)

```js
// core/script/effect-line.test.mjs
import { effectCandidates } from './effect-line.mjs';

test('effectCandidates: one per appeared item, at most three, in order', () => {
  const out = effectCandidates({ target: '✎ Edit', effect: { appeared: { items: ['Edit Agent', 'Model', 'Temperature', 'Extra'] } } });
  assert.deepEqual(out.map((c) => c.caption), ['Edit Agent', 'Model', 'Temperature']);
  assert.equal(out[0].narration, '✎ Edit brings up Edit Agent.');
  assert.deepEqual(effectCandidates({ target: 'X', effect: null }), []);
});
```

```js
// core/script/heuristic.test.mjs
test('a beat with an effect offers its items and its label line as alternatives', async () => {
  const plan = [{ id: 'go', action: 'click', target: 'Run report', words: 12,
    effect: { appeared: { items: ['Report generated for 40 invoices.', 'Export'] } } }];
  const out = await write({ digest: { title: 'Ledgerly', headings: ['Home'] }, plan });
  const line = out.lines[0];
  assert.match(line.caption, /Report generated for 40 invoices/);
  const caps = line.alternatives.map((a) => a.caption);
  assert.ok(caps.includes('Report generated for 40 invoices.'));
  assert.ok(caps.includes('Export'));
  assert.ok(line.alternatives.some((a) => /Run report/.test(a.caption || a.narration || '')), 'the label line is kept');
  for (const a of line.alternatives) {
    if (typeof a.narration === 'string') assert.ok(a.narration.split(/\s+/).length <= 12, a.narration);
  }
});

test('a beat without an effect has no alternatives', async () => {
  const out = await write({ digest: { title: 'Ledgerly', headings: ['Home'] }, plan: [{ id: 'go', action: 'click', target: 'Run report' }] });
  assert.equal(out.lines[0].alternatives, undefined);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test core/script/effect-line.test.mjs core/script/heuristic.test.mjs`
Expected: FAIL — `effectCandidates` is not exported; `alternatives` undefined.

- [ ] **Step 3: Implement `effectCandidates`** (append to `effect-line.mjs`)

```js
/**
 * One candidate per item the press brought up — the single most specific line
 * is often the right one ("Edit Agent"), and joining them is what produced
 * "Edit Agent, Lower these to reduce projected memory". Ranking chooses
 * (core/script/rank.mjs); this only offers.
 */
export function effectCandidates(beat = {}) {
  const e = beat.effect;
  if (!e) return [];
  const who = String(beat.target || 'It').trim();
  return EFFECT_KINDS.flatMap((k) => e.appeared?.[k] || []).slice(0, 3)
    .map((item) => ({ caption: clip(item, 52), narration: sentence(`${who} brings up ${item}`) }));
}
```

- [ ] **Step 4: Return alternatives from `write`**

In `core/script/heuristic.mjs` add `effectCandidates` to the import from `./effect-line.mjs`. In the `plan.forEach` loop replace

```js
    const patch = { ...writeBeat(beat, local, {
      ...
    }), ...effectLine(beat) };
```

with (keeping the existing ctx object literal exactly as it is):

```js
    const labelPatch = writeBeat(beat, local, { /* existing ctx literal, unchanged */ });
    const effectPatch = effectLine(beat);
    const patch = { ...labelPatch, ...effectPatch };
    // When an effect replaced the label line, both stay in the running: the
    // effect is evidence, not automatically the better sentence. Ranking
    // (core/script/rank.mjs) decides; the primary is unchanged when it does not run.
    const alternatives = Object.keys(effectPatch).length
      ? [...effectCandidates(beat), { caption: labelPatch.caption, narration: labelPatch.narration }]
        .map((a) => budgeted(a, beat.words, ws))
        .filter((a) => typeof a.caption === 'string' || typeof a.narration === 'string')
      : [];
```

and change the final push to:

```js
    if (Object.keys(patch).length > 0 || alternatives.length) {
      lines.push({ id: beat.id, ...patch, ...(alternatives.length ? { alternatives } : {}) });
    }
```

Add this helper above `write` (module level):

```js
/**
 * An alternative gets what the primary gets: the beat's word budget and the
 * in-pass echo check. A candidate must not win by being the one line that
 * skipped the budget. Not noted in `ws` — it has not been said yet.
 */
function budgeted(a, words, ws) {
  const out = {};
  if (typeof a.caption === 'string' && a.caption.trim()) out.caption = a.caption;
  if (typeof a.narration === 'string' && a.narration.trim() && !echoes(ws, a.narration)) {
    const n = Number.isFinite(Number(words)) ? toBudget(a.narration, Number(words)) : a.narration;
    if (n) out.narration = n;
  }
  return out;
}
```

- [ ] **Step 5: Document the contract**

In `core/script/index.mjs`'s header, after the `write(...)` line, add:

```
 *     A line may carry `alternatives: [{ caption?, narration? }]` — other
 *     candidates for the same beat. composeScript ranks them against the
 *     primary and the existing line (core/script/rank.mjs); a writer that
 *     offers none is ranked against the existing line only.
```

- [ ] **Step 6: Run to verify pass**

Run: `node --test core/script/effect-line.test.mjs core/script/heuristic.test.mjs core/script/*.test.mjs`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
npm run typecheck   # and the suite
git add core/script/effect-line.mjs core/script/effect-line.test.mjs core/script/heuristic.mjs core/script/heuristic.test.mjs core/script/index.mjs
git commit -m "heuristic: offer each effect item and the label line as candidates" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: `composeScript` splits, validates and ranks

**Files:**
- Modify: `core/script/apply.mjs` (export `checkLine`), `core/script/rank.mjs` (`splitAlternatives`, `rankContext`), `core/script-command.mjs` (`composeScript` glue)
- Test: `core/script/rank.test.mjs`, `core/script-command.test.mjs`, `core/script/from-take.test.mjs`

**Interfaces:**
- Consumes: `rankBeats` (Task 2); writer `alternatives` (Task 3); `checkLine(line, beat, opts) → { patch, notes }`.
- Produces:
  - `splitAlternatives(script, beats, applyOptions) → { script, alternatives: Map, notes: string[] }`
  - `rankContext(beat, { words, effects, digests, digest, plan, stockBan }) → ctx`

- [ ] **Step 1: Write the failing tests**

Append to `core/script/rank.test.mjs`:

```js
import { splitAlternatives } from './rank.mjs';

test('splitAlternatives strips the key and validates each candidate like a primary', () => {
  const beats = [{ id: 'a', action: 'click' }];
  const script = { lines: [{ id: 'a', caption: 'P', alternatives: [
    { caption: 'x'.repeat(90) },          // over the hard limit: refused
    { caption: 'Edit Agent', narration: 'Edit brings up Edit Agent.' },
    { typeText: 'nope' },                 // not a caption/narration: ignored
  ] }] };
  const out = splitAlternatives(script, beats, {});
  assert.deepEqual(out.script.lines[0], { id: 'a', caption: 'P' });
  assert.deepEqual(out.alternatives.get('a'), [{ caption: 'Edit Agent', narration: 'Edit brings up Edit Agent.' }]);
  assert.ok(out.notes.some((n) => /a: caption is 90 chars/.test(n)));
});

test('malformed alternatives are ignored with a note, the primary survives', () => {
  const out = splitAlternatives({ lines: [{ id: 'a', caption: 'P', alternatives: 'oops' }] }, [{ id: 'a' }], {});
  assert.equal(out.script.lines[0].caption, 'P');
  assert.equal(out.alternatives.size, 0);
  assert.ok(out.notes.some((n) => /a: alternatives ignored/.test(n)));
});
```

Append to `core/script-command.test.mjs`:

```js
test('composeScript ranks the writer\'s candidates and logs why, once', async () => {
  const logs = [];
  const writer = {
    name: 'fake',
    write: async () => ({ lines: [{
      id: 'go',
      caption: 'Edit Agent, Lower these to reduce projected memory',
      alternatives: [{ caption: 'Edit Agent' }],
    }] }),
  };
  const out = await composeScript({
    digest: { title: 'Cofi', headings: ['A', 'B', 'C'] },
    beats: [{ id: 'go', action: 'click', label: '✎ Edit', caption: '✎ Edit — done.' }],
    writer, log: (m) => logs.push(m),
    effects: { go: { appeared: { items: ['Edit Agent', 'Lower these to reduce projected memory (KV cache).'] } } },
  });
  assert.equal(out.beats[0].caption, 'Edit Agent');
  assert.ok(!logs.some((m) => /ignored "alternatives"/.test(m)), logs.join('\n'));
  assert.equal(logs.filter((m) => /go caption: "Edit Agent"/.test(m)).length, 1);
});
```

Append to `core/script/from-take.test.mjs`:

```js
test('undo then re-run still reproduces the first run with ranking on', async () => {
  const profile = profileWith({ generated: { open: { caption: hashLine('Cofi') }, go: { caption: hashLine('Launch it') }, ask: { caption: hashLine('Search') } } });
  const learnedDir = join(profile.dir, 'learned');
  const real = (o) => composeScript({ ...o, writer: 'heuristic' });
  try {
    await scriptFromTake({ profile, flags: {}, log: () => {}, compose: real, learnedDir });
    const first = readFileSync(profile.beatsPath, 'utf8');
    copyFileSync(`${profile.beatsPath}.bak`, profile.beatsPath);
    profile.spec = JSON.parse(readFileSync(profile.beatsPath, 'utf8'));
    await scriptFromTake({ profile, flags: {}, log: () => {}, compose: real, learnedDir });
    assert.deepEqual(JSON.parse(readFileSync(profile.beatsPath, 'utf8')), JSON.parse(first));
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test core/script/rank.test.mjs core/script-command.test.mjs core/script/from-take.test.mjs`
Expected: FAIL — `splitAlternatives` is not exported; composeScript logs `ignored "alternatives"` and keeps the primary caption.

- [ ] **Step 3: Export `checkLine`**

In `core/script/apply.mjs` change `function checkLine(line, beat, opts = {}) {` to `export function checkLine(line, beat, opts = {}) {`.

- [ ] **Step 4: Implement `splitAlternatives` and `rankContext`** (append to `rank.mjs`; add `import { checkLine } from './apply.mjs';` beside the `CAPTION_SOFT` import)

```js
/**
 * Take `alternatives` off each line before applyScript sees it — applyScript is
 * a whitelist and would report the key as ignored — and hold every candidate to
 * the same per-field rules as a primary, so none can bypass the whitelist.
 */
export function splitAlternatives(script, beats, applyOptions = {}) {
  const byId = new Map(beats.map((b) => [b.id, b]));
  /** @type {Map<string, any[]>} */
  const alternatives = new Map();
  /** @type {string[]} */
  const notes = [];
  const lines = (script?.lines || []).map((line) => {
    if (!line || typeof line !== 'object' || !('alternatives' in line)) return line;
    const { alternatives: alts, ...rest } = line;
    const beat = byId.get(line.id);
    if (!Array.isArray(alts) || !beat) {
      if (beat) notes.push(`${line.id}: alternatives ignored — not a list (a writer bug; the primary line stands)`);
      return rest;
    }
    const ok = [];
    for (const a of alts) {
      if (!a || typeof a !== 'object') continue;
      const { patch, notes: n } = checkLine({ id: line.id, caption: a.caption, narration: a.narration }, beat, applyOptions);
      notes.push(...n);
      const kept = {};
      if ('caption' in patch) kept.caption = patch.caption;
      if ('narration' in patch) kept.narration = patch.narration;
      if (Object.keys(kept).length) ok.push(kept);
    }
    if (ok.length) alternatives.set(line.id, ok);
    return rest;
  });
  return { script: { ...script, lines }, alternatives, notes };
}

/** What a beat's lines are judged against. */
export function rankContext(beat, { words, effects, digests, digest, plan, stockBan } = {}) {
  const effect = effects?.[beat.id] ?? null;
  const label = (plan || []).find((p) => p.id === beat.id)?.target;
  return {
    words: words?.[beat.id],
    effect,
    evidence: evidenceWords({ digest: digests?.[beat.chapter] || digest, effect, label }),
    stockBan: stockBan || [],
  };
}
```

- [ ] **Step 5: Wire into `composeScript`**

In `core/script-command.mjs` add `import { splitAlternatives, rankBeats, rankContext } from './script/rank.mjs';`. Replace

```js
  const script = await writer.write({ ...ctx, plan });
  const merged = applyScript(beats, script, opts.applyOptions);
```

with

```js
  const written = await writer.write({ ...ctx, plan });
  // Candidates leave before the whitelist and are checked by its own rules.
  const split = splitAlternatives(written, beats, opts.applyOptions);
  const merged = applyScript(beats, split.script, opts.applyOptions);
```

and replace

```js
  // Short-term anti-echo across the finished plan (heuristic already does this
  // inside its pass; cloud relies on the prompt — strip catches both).
  const stripped = stripEchoNarration(repaired.beats);
```

with

```js
  // Choose, per field, between the existing line, the writer's primary and its
  // alternatives (core/script/rank.mjs). Before the echo pass, which stays the
  // final guard; hand-edit protection still runs after composeScript returns.
  const ranked = rankBeats(beats, repaired.beats, split.alternatives, (b) => rankContext(b, {
    words, effects: opts.effects, digests: opts.digests, digest, plan, stockBan: pack.stockBan,
  }));
  for (const n of [...split.notes, ...ranked.notes]) log(`  · ${n}`);

  // Short-term anti-echo across the finished plan (heuristic already does this
  // inside its pass; cloud relies on the prompt — strip catches both).
  const stripped = stripEchoNarration(ranked.beats);
```

and include `...split.notes, ...ranked.notes` in the `notes` array built after the strip (before the leftover filter), so callers receive them without printing them again.

- [ ] **Step 6: Run to verify pass**

Run: `node --test core/script/rank.test.mjs core/script-command.test.mjs core/script/from-take.test.mjs core/script/*.test.mjs`
Expected: PASS. Then the full suite command and `npm run typecheck` — both clean.

**Known expectation change (spec-mandated, not a bug):** `core/script/from-take.test.mjs` "typed text survives even --overwrite" expects the caption "Asked" to replace "Search". Neither is grounded in that fixture (evidence: Cofi / Home / Agents / Runs), so under "ties keep the existing line" "Search" now stays. Keep what the test is about — typed text — by making the fake writer's caption grounded, `'Asked about Agents'`, and asserting that. Do not change the tie rule to make the old expectation pass.

Any other existing test that asserts an exact caption from a writer may now see a ranked choice; check it against the rubric before changing it, and name every changed expectation in the commit message.

- [ ] **Step 7: Commit**

```bash
git add core/script/apply.mjs core/script/rank.mjs core/script/rank.test.mjs core/script-command.mjs core/script-command.test.mjs core/script/from-take.test.mjs
git commit -m "composeScript: rank each beat's candidates instead of the last writer winning" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Live gate on 127.0.0.1:3000

**Files:** none committed (scratch only).

- [ ] **Step 1: Fresh scratch tour and capture** (the app must answer at http://127.0.0.1:3000/)

```bash
SP=<scratchpad>/rank-live
node cli.mjs tour --url http://127.0.0.1:3000 --name scratch-rank --dir $SP --target 1:30 --writer heuristic
node cli.mjs capture --profile $SP
node cli.mjs degap   --profile $SP
node cli.mjs script  --profile $SP --from-take --writer heuristic --dry-run
```

- [ ] **Step 2: Check the gate** against the dry-run output and `$SP/work/effects.json`:
  - `81-do`'s caption is "Edit Agent" (or, if the take differs, the single most specific appeared item — quote the effect and the choice);
  - no chosen line ends in "…";
  - no chosen line carries ✕ or ● tokens;
  - every non-primary choice has exactly one `caption:`/`narration:` note with its arithmetic.

- [ ] **Step 3: Clean up**

```bash
node cli.mjs apps --rm scratch-rank
rm -f ~/.cofisample/learned/scratch-rank.json ~/.cofisample/learned/scratch-rank.json.bak
```

Do not touch `profiles/127-0-0-1` or any other registry entry.

---

## Spec coverage check

| Spec requirement | Task |
|---|---|
| `alternatives` in the writer contract, documented | 3 |
| split before `applyScript`, validated with the same rules | 4 |
| effect candidates (≤3 items) + label line, budget-trimmed, echo-checked | 3 |
| scoring table, one place, explained | 1 |
| Intl.Segmenter words, significance, CJK, list separators | 1 |
| English-only `named` / `stock`, stock derived from templates + stems | 1 |
| refused selectors / `node@x,y` | 1, 2 |
| per-field choice, tie order, `false` handling | 2 |
| ranks in `composeScript` after retry, before strip; downstream guards unchanged | 4 |
| one note per non-primary choice, with arithmetic | 2, 4 |
| malformed alternatives → note, primary survives | 4 |
| re-runs stay identical | 4 |
| live gate | 5 |
