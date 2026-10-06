# Films Agent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `cofisample agent --films …` runs a self-improving loop over the films `tour --films` scaffolds: each lap re-cuts, writes (with a team of model writers, every script edited, all shown), captures with repair, scores and keeps each film's best version, until every film is finished or `--laps` / `--budget` runs out.

**Architecture:** Four new modules, each pure or dependency-injected so they test without a browser or a model: `writing-team.mjs` (roster, cap, assignment), `team-pass.mjs` (one dialogue pass: writers → editor per script → rank → checker), `film-state.mjs` (per-film evidence, best version, status), `films-agent.mjs` (the lap loop with injected walk/cut/scaffold/capture/write). `scripts-report.mjs` renders what was written. `cli.mjs` wires the real dependencies; `agent` without `--films` is untouched.

**Tech Stack:** Node ≥ 18 ESM, `node:test`, existing `core/llm/` engines; no new dependencies.

**Spec:** `docs/superpowers/specs/2026-10-04-films-agent-design.md`

## Global Constraints

- Branch `films-agent`. Commit at the end of each task; do not push.
- Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- No new npm dependencies. New `core/*.mjs` start with `// @ts-check` and are added to `OPTED_IN` in `core/collectors.test.mjs`. Each new file stays under 300 lines.
- No empty `catch`: every `catch` logs or rethrows, naming the cause.
- Flags are declared in `core/flags.mjs` only. The web UI's `agent` stage (`core/server-run.mjs` `STAGES.agent.opts`) is **not** extended in this plan; `--films` is CLI-only for now. So no `OPTIONS` validators are needed.
- Local first: a cloud engine is used only when named in `--team` or already configured, never discovered.
- Model output never writes a selector: all dialogue goes through `applyScript`'s whitelist (`core/script/apply.mjs`).
- `agent` without `--films`, and `tour`, behave exactly as before. That's verified by the existing agent tests and `compare-tours.sh`.
- Test commands: `node --test <file>`, `npm test`, `npm run typecheck`.

**Deviations from the spec, decided here** (each one a ruling):
1. **Re-walk rule:** a starved film triggers one re-walk with double the screen budget (capped at 80), not `agent-strategy.adapt`. `adapt` is written for one video's lap evidence and has no notion of a starved film. *Cost if wrong:* a fixed rule instead of a strategy.
2. **Best version:** a film's laps are compared by **fewer capture failures, then higher score** (`betterLap`), not `score-record.shouldReplace`, whose pass rule (`payoffs ≥ 1`) is about one hero video. *Cost if wrong:* a different tie-break.
3. **Code grounding check:** an ungrounded chosen line falls back to the best *grounded* alternative when one exists. Otherwise it is **kept and marked** "ungrounded" in `scripts.md`, not dropped, because dropping every ungrounded caption would leave silent, blank beats. *Cost if wrong:* some ungrounded lines ship (visible in the report).
4. **Order inside a lap:** write before capture. Capture doesn't read dialogue, and writing first means one scaffold per lap. *Cost if wrong:* none observable.
5. **Repeats:** the editor rewrites over-budget lines with the model, and the existing echo strip drops repeated narration (caption kept). Repeats are removed, not rewritten.
6. **Roster syntax:** `role=engine[:model]`, using real engine names (`compatible`, `ollama`, `llama-server`, `anthropic`, `openai`, `matrix-safe`, `heuristic`). The spec's `local:qwen` was illustrative.

## Review Focus

1. **`--narrations` smaller than one baseline pass for every film.** Expected: films beyond the cap are written once by the heuristic writer and marked "dialogue frozen (cap)". The run continues and the cap is never exceeded. Pinned in Task 4.
2. **A writer that returns lines for beat ids not in the cut, or with a selector-like caption.** Expected: dropped by `applyScript`'s whitelist and the ranker's `refused` rule, never in `beats.json`. Pinned in Task 4.
3. **Every film blocked on lap 1 (the app is down).** Expected: one retry per film on lap 2, then status `blocked`, the run report says why, and the exit code is non-zero. Pinned in Tasks 6 and 7.
4. **`--budget` running out mid-lap.** Expected: the current step finishes, no new step starts, every film keeps its best version so far, and the report says "budget reached". Pinned in Task 7.
5. **A lap that scores a film worse than its best.** Expected: the film's profile is restored to its best cut and script at the end of the run, and `beats.json` is never left at the worse version. Pinned in Tasks 6 and 7.

---

## Task 1: `tight` in the lap score

**Files:**
- Modify: `core/agent-score.mjs` (`POINTS`, `FIELDS`)
- Test: `core/agent-score.test.mjs`

**Interfaces:**
- Produces: `scoreLap({ …, tight: n })` scores `−1` per line over its word budget, with breakdown entry `what: 'tight'`.

- [ ] **Step 1: Write the failing test.** Append to `core/agent-score.test.mjs`:

```js
test('a line over its word budget costs a point — films score their dialogue', () => {
  const r = scoreLap({ screens: 2, tight: 3 });
  assert.equal(r.score, 2 * 1 + 3 * -1);
  assert.deepEqual(r.breakdown.find((b) => b.what === 'tight'), { what: 'tight', count: 3, each: -1, points: -3 });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test core/agent-score.test.mjs`
Expected: FAIL. `agent-score: "tight" is not evidence this knows how to score`.

- [ ] **Step 3: Implement.** In `POINTS`, after `echo: -1,`, add:

```js
  // A line longer than its beat's word budget: narrate speeds it up or it runs
  // over the cut. Films score their dialogue with this and `echo`.
  tight: -1,
```

In `FIELDS`, after `echoes: 'echo',`, add `tight: 'tight',`.

- [ ] **Step 4: Run the tests**

Run: `node --test core/agent-score.test.mjs && npm test 2>&1 | grep -E '^ℹ (pass|fail)'`
Expected: PASS; `fail 0`.

- [ ] **Step 5: Commit**

```bash
git add core/agent-score.mjs core/agent-score.test.mjs
git commit -m "agent-score: tight — a line over its word budget costs a point

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 2: An edit-only pass in `composeScript`

**Files:**
- Modify: `core/script-command.mjs` (`composeScript`, the line `const written = await writer.write({ ...ctx, plan });`)
- Test: `core/script/tone-writer.test.mjs` (that file already tests `composeScript` with custom writer objects)

**Interfaces:**
- Produces: `composeScript({ …, editOnly: true })` skips the first draft. It runs only the repair stages on the given beats: `retryTight` (rewrites lines over budget with the writer), `retryThin`, ranking against the given lines, and the echo strip. Same return shape as today.

- [ ] **Step 1: Write the failing test.** Append to `core/script/tone-writer.test.mjs`:

```js
test('editOnly rewrites only what is over budget, and never drafts', async () => {
  // The writing team's editor: it must not rewrite a whole script (that is a
  // writer's job), only tighten the lines that do not fit.
  const calls = [];
  const editor = {
    name: 'editor-spy',
    write: async (ctx) => {
      calls.push(ctx.retry ? 'retry' : 'draft');
      return { lines: ctx.plan.map((p) => ({ id: p.id, narration: 'Cofi coordinates agents.' })) };
    },
  };
  const long = { id: '01-open', action: 'hold', caption: 'Cofi',
    narration: 'Cofi is a platform that defines how agents collaborate with each other on every task you have.' };
  const out = await composeScript({
    digest, beats: [long], writer: editor, editOnly: true, budgets: { '01-open': 5 }, log: () => {},
  });
  assert.deepEqual(calls, ['retry']);
  assert.equal(out.beats[0].narration, 'Cofi coordinates agents.');
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test core/script/tone-writer.test.mjs`
Expected: FAIL. `calls` is `['draft', 'retry']` or `['draft']`.

- [ ] **Step 3: Implement.** Replace `const written = await writer.write({ ...ctx, plan });` with:

```js
  // editOnly: the writing team's editor. The given lines ARE the draft; only
  // the repair stages below run — tighten what is over budget, fill what is
  // thin, rank, strip echoes. A second full draft would be a writer's job.
  const written = opts.editOnly ? { lines: [] } : await writer.write({ ...ctx, plan });
```

- [ ] **Step 4: Run the tests**

Run: `node --test core/script/tone-writer.test.mjs && npm test 2>&1 | grep -E '^ℹ (pass|fail)' && npm run typecheck`
Expected: PASS; `fail 0`; typecheck silent.

- [ ] **Step 5: Commit**

```bash
git add core/script-command.mjs core/script/tone-writer.test.mjs
git commit -m "script: composeScript editOnly — repair stages only, no draft

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 3: The writing team: roster, cap, assignment (`core/writing-team.mjs`)

**Files:**
- Create: `core/writing-team.mjs`
- Test: `core/writing-team.test.mjs`
- Modify: `core/collectors.test.mjs` (`OPTED_IN` += `'writing-team.mjs'`)

**Interfaces:**
- Produces:
  - `parseTeam(spec: string) → Team`, where `Team = { writers: Member[], editor: Member|null, checker: Member|null }` and `Member = { engine: string, model: string|null, url: string|null, writer: 'cloud'|'heuristic' }`
  - `teamFromServers(servers: { url, models: { id }[] }[]) → Team`
  - `labelOf(member) → string` (`model` or `engine`)
  - `memberLlm(baseLlm, member) → llmConfig`
  - `makeCap(limit: number) → { take(): boolean, used: number, limit: number }`
  - `assignWrites(team, variants, credit: Record<string, number>) → Member[]`

- [ ] **Step 1: Write the failing test.** Create `core/writing-team.test.mjs`:

```js
/**
 * Who writes, who edits, who checks — and how many model calls a run may spend.
 *   node --test core/writing-team.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTeam, teamFromServers, labelOf, memberLlm, makeCap, assignWrites } from './writing-team.mjs';

test('a roster names writers, an editor and a checker by engine and model', () => {
  const t = parseTeam('writer=ollama:qwen2.5,writer=llama-server,editor=anthropic,checker=ollama:qwen2.5');
  assert.deepEqual(t.writers.map(labelOf), ['qwen2.5', 'llama-server']);
  assert.equal(t.writers[0].writer, 'cloud');
  assert.equal(labelOf(t.editor), 'anthropic');
  assert.equal(labelOf(t.checker), 'qwen2.5');
});

test('heuristic is a writer that needs no model', () => {
  const t = parseTeam('writer=heuristic');
  assert.deepEqual(t.writers, [{ engine: 'heuristic', model: null, url: null, writer: 'heuristic' }]);
  assert.equal(t.editor, null);
});

test('an unknown role or engine is refused, naming the valid ones', () => {
  assert.throws(() => parseTeam('poet=ollama'), /role "poet" — one of writer, editor, checker/);
  assert.throws(() => parseTeam('writer=gpt9'), /engine "gpt9" — one of .*ollama.*heuristic/);
  assert.throws(() => parseTeam('editor=ollama'), /needs at least one writer/);
});

test('without a roster, every discovered local model writes and the first also edits', () => {
  const t = teamFromServers([
    { url: 'http://127.0.0.1:8080/v1', models: [{ id: 'qwen' }, { id: 'llama' }] },
  ]);
  assert.deepEqual(t.writers.map(labelOf), ['qwen', 'llama']);
  assert.equal(labelOf(t.editor), 'qwen');
  assert.equal(t.checker, null);
  assert.equal(t.writers[0].url, 'http://127.0.0.1:8080/v1');
});

test('no model anywhere: one heuristic writer, no editor, no checker', () => {
  assert.deepEqual(teamFromServers([]), {
    writers: [{ engine: 'heuristic', model: null, url: null, writer: 'heuristic' }], editor: null, checker: null,
  });
});

test('a member brings its own model and url, over the run defaults', () => {
  const m = { engine: 'compatible', model: 'qwen', url: 'http://x/v1', writer: 'cloud' };
  assert.deepEqual(memberLlm({ url: 'http://base/v1', model: 'base', apiKey: 'k' }, m),
    { url: 'http://x/v1', model: 'qwen', apiKey: 'k' });
});

test('the cap counts every call and never exceeds its limit', () => {
  const cap = makeCap(2);
  assert.equal(cap.take(), true);
  assert.equal(cap.take(), true);
  assert.equal(cap.take(), false);
  assert.equal(cap.used, 2);
  assert.throws(() => makeCap(-1), /--narrations must be a whole number/);
});

test('writes go to writers in turn, the most credited first', () => {
  const t = parseTeam('writer=ollama:a,writer=ollama:b,writer=ollama:c');
  assert.deepEqual(assignWrites(t, 3, {}).map(labelOf), ['a', 'b', 'c']);
  assert.deepEqual(assignWrites(t, 2, { c: 5, b: 1 }).map(labelOf), ['c', 'b']);
  assert.deepEqual(assignWrites(t, 4, {}).map(labelOf), ['a', 'b', 'c', 'a']);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test core/writing-team.test.mjs`
Expected: FAIL. `Cannot find module …/core/writing-team.mjs`.

- [ ] **Step 3: Implement `core/writing-team.mjs`**

```js
// @ts-check
/**
 * The writing team: which models write a film's dialogue, which one edits every
 * script, which one checks it — and how many model calls a run may spend.
 *
 * A member is an ENGINE from core/llm/ (and a model on it), not a new kind of
 * writer: every write still goes through composeScript and the cloud writer, so
 * the whitelist, the ranker and the echo strip apply to the whole team exactly
 * as to one writer. `heuristic` is a member too, needing no model.
 */

import { ENGINE_NAMES, NAMED_ENGINE_NAMES } from './llm/index.mjs';

/** @typedef {{ engine: string, model: string|null, url: string|null, writer: 'cloud'|'heuristic' }} Member */
/** @typedef {{ writers: Member[], editor: Member|null, checker: Member|null }} Team */

const ROLES = ['writer', 'editor', 'checker'];
const ENGINES = () => [...ENGINE_NAMES, ...NAMED_ENGINE_NAMES, 'heuristic'];

/** @returns {Member} */
function member(engine, model = null, url = null) {
  return { engine, model, url, writer: engine === 'heuristic' ? 'heuristic' : 'cloud' };
}

/** `writer=ollama:qwen2.5,editor=anthropic` → a Team. Refuses what it cannot run. */
export function parseTeam(spec) {
  /** @type {Team} */
  const team = { writers: [], editor: null, checker: null };
  for (const part of String(spec || '').split(',').map((x) => x.trim()).filter(Boolean)) {
    const [role, rest = ''] = part.split('=');
    if (!ROLES.includes(role)) throw new Error(`--team: role "${role}" — one of ${ROLES.join(', ')}`);
    const [engine, ...model] = rest.split(':');
    if (!ENGINES().includes(engine)) {
      throw new Error(`--team: engine "${engine}" — one of ${ENGINES().join(', ')}`);
    }
    const m = member(engine, model.length ? model.join(':') : null);
    if (role === 'writer') team.writers.push(m);
    else team[role] = m;
  }
  if (team.writers.length === 0) throw new Error('--team: needs at least one writer=…');
  return team;
}

/**
 * No --team: every chat model a local server offers writes (discoverLlms), the
 * first also edits. Cloud engines are never discovered — they join only when
 * named. Nothing found: the heuristic writer alone.
 *
 * @param {{ url: string, models: { id: string }[] }[]} servers
 * @returns {Team}
 */
export function teamFromServers(servers = []) {
  const writers = servers.flatMap((s) => (s.models || []).map((m) => member('compatible', m.id, s.url)));
  if (writers.length === 0) return { writers: [member('heuristic')], editor: null, checker: null };
  return { writers, editor: writers[0], checker: null };
}

/** How a member is named in reports and credit. */
export function labelOf(m) {
  return m.model || m.engine;
}

/** The llm config one member writes with: its own url/model over the run's. */
export function memberLlm(base = {}, m) {
  return { ...base, ...(m.url ? { url: m.url } : {}), ...(m.model ? { model: m.model } : {}) };
}

/** A run-wide budget of model calls: writers, editors and checkers alike. */
export function makeCap(limit) {
  const n = Number(limit);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`--narrations must be a whole number ≥ 0 (got "${limit}")`);
  }
  const cap = {
    used: 0,
    limit: n,
    take() {
      if (cap.used >= cap.limit) return false;
      cap.used += 1;
      return true;
    },
  };
  return cap;
}

/**
 * Who writes this pass's `variants` scripts: writers in turn, the ones with
 * the most credit so far first (stable on roster order).
 *
 * @param {Team} team @param {number} variants @param {Record<string, number>} credit
 */
export function assignWrites(team, variants, credit = {}) {
  const order = team.writers
    .map((m, i) => ({ m, i }))
    .sort((a, b) => (credit[labelOf(b.m)] || 0) - (credit[labelOf(a.m)] || 0) || a.i - b.i)
    .map((x) => x.m);
  return Array.from({ length: Math.max(0, variants) }, (_, k) => order[k % order.length]);
}
```

- [ ] **Step 4: Register `@ts-check`.** Add `'writing-team.mjs',` to `OPTED_IN` in `core/collectors.test.mjs`.

- [ ] **Step 5: Run the tests**

Run: `node --test core/writing-team.test.mjs core/collectors.test.mjs && npm run typecheck`
Expected: PASS; typecheck silent.

- [ ] **Step 6: Commit**

```bash
git add core/writing-team.mjs core/writing-team.test.mjs core/collectors.test.mjs
git commit -m "writing-team: roster, discovery fallback, call cap and write assignment

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 4: One dialogue pass: writers → editor per script → rank → check (`core/team-pass.mjs`)

**Files:**
- Create: `core/team-pass.mjs`
- Test: `core/team-pass.test.mjs`
- Modify: `core/collectors.test.mjs` (`OPTED_IN` += `'team-pass.mjs'`)

**Interfaces:**
- Consumes: `labelOf`, `memberLlm`, `assignWrites` (Task 3); `composeScript` with `editOnly` (Task 2); `rankBeats`, `rankContext`, `scoreLine` (`core/script/rank.mjs`); `beatPlan` (`core/script/apply.mjs`); `resolveLLM` (`core/llm/index.mjs`).
- Produces: `writePass(o) → Promise<Pass>`, where `o = { beats, team, variants, cap, credit, base, log?, compose?, check? }` and `base = { digest, digests, name, budgets, style, tone, profileName, appHelp, llm }`.
  `Pass = { beats, scripts: { writer, draft, edited }[], chosen: Record<beatId, { caption?: string, narration?: string }>, credit: Record<string, number>, struck: { id, field, text, why }[], ungrounded: { id, field }[], notes: string[], frozen: boolean, calls: number }`
- Produces: `modelCheck(member, lines, digest, llm) → Promise<string[]>` (ids of beats with an unsupported claim).

- [ ] **Step 1: Write the failing test.** Create `core/team-pass.test.mjs`:

```js
/**
 * One dialogue pass for one film, with fake writers — no model, no browser.
 *   node --test core/team-pass.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writePass } from './team-pass.mjs';
import { parseTeam, makeCap } from './writing-team.mjs';

const digest = { title: 'Ledgerly', headings: ['Invoices', 'Export'], lede: 'Every invoice in one view. Export to CSV.' };
const BEATS = [
  { id: '01-open', action: 'hold', caption: 'Ledgerly', chapter: 'Ledgerly' },
  { id: '20-to-1', action: 'click', caption: 'Invoices', chapter: 'Invoices', selector: '#inv' },
];
const base = { digest, digests: null, name: 'demo', budgets: { '01-open': 8, '20-to-1': 8 }, llm: {} };

/** A fake writer per model label, writing the given narration per beat. */
const fakeCompose = (byWriter, fail = new Set()) => async (o) => {
  const who = o.llm?.model || (o.writer === 'heuristic' ? 'heuristic' : 'x');
  if (fail.has(who)) throw new Error(`${who} timed out`);
  if (o.editOnly) return { beats: o.beats.map((b) => ({ ...b, narration: b.narration?.replace(' really', '') })) };
  return { beats: o.beats.map((b) => ({ ...b, narration: byWriter[who]?.[b.id] ?? b.narration })) };
};

test('every writer writes, every script is edited, and each script is kept', async () => {
  const team = parseTeam('writer=ollama:qwen,writer=ollama:llama,editor=ollama:qwen');
  const pass = await writePass({
    beats: BEATS, team, variants: 2, cap: makeCap(10), credit: {}, base,
    compose: fakeCompose({
      qwen: { '01-open': 'Ledgerly really keeps every invoice.', '20-to-1': 'Every invoice, one view.' },
      llama: { '01-open': 'Meet Ledgerly.', '20-to-1': 'Invoices, in one place.' },
    }),
  });
  assert.deepEqual(pass.scripts.map((s) => s.writer), ['qwen', 'llama']);
  assert.equal(pass.scripts[0].draft[0].narration, 'Ledgerly really keeps every invoice.');
  assert.equal(pass.scripts[0].edited[0].narration, 'Ledgerly keeps every invoice.', 'the editor ran on qwen');
  assert.equal(pass.calls, 4, '2 writes + 2 edits');
  assert.equal(Object.values(pass.credit).reduce((a, b) => a + b, 0) > 0, true);
});

test('a writer that fails sits out; the rest of the team carries on', async () => {
  const team = parseTeam('writer=ollama:qwen,writer=ollama:llama');
  const pass = await writePass({
    beats: BEATS, team, variants: 2, cap: makeCap(10), credit: {}, base,
    compose: fakeCompose({ llama: { '01-open': 'Meet Ledgerly.' } }, new Set(['qwen'])),
  });
  assert.deepEqual(pass.scripts.map((s) => s.writer), ['llama']);
  assert.match(pass.notes.join('\n'), /qwen: qwen timed out/);
});

test('every writer failing falls back to the heuristic writer, and says so', async () => {
  const team = parseTeam('writer=ollama:qwen');
  const pass = await writePass({
    beats: BEATS, team, variants: 1, cap: makeCap(10), credit: {}, base,
    compose: fakeCompose({ heuristic: { '01-open': 'Ledgerly.' } }, new Set(['qwen'])),
  });
  assert.deepEqual(pass.scripts.map((s) => s.writer), ['heuristic']);
  assert.match(pass.notes.join('\n'), /every writer failed — heuristic fallback/);
});

test('the cap is never exceeded, and a capped pass says dialogue is frozen', async () => {
  const team = parseTeam('writer=ollama:qwen,writer=ollama:llama,editor=ollama:qwen');
  const cap = makeCap(1);
  const pass = await writePass({
    beats: BEATS, team, variants: 2, cap, credit: {}, base,
    compose: fakeCompose({ qwen: { '01-open': 'Ledgerly keeps every invoice.' } }),
  });
  assert.equal(cap.used, 1);
  assert.equal(pass.frozen, true);
  assert.match(pass.notes.join('\n'), /narration cap reached \(1\/1\) — dialogue frozen/);
});

test('a claim no screen supports never ships: the checker flags it, a grounded line replaces it', async () => {
  // Both lines mention invoices (grounded), so ranking may pick either; the
  // checker flags only the "ten hours" claim. Whichever was chosen, it must
  // not be the one that ships.
  const team = parseTeam('writer=ollama:qwen,writer=ollama:llama,checker=ollama:qwen');
  const pass = await writePass({
    beats: BEATS, team, variants: 2, cap: makeCap(10), credit: {}, base,
    compose: fakeCompose({
      qwen: { '20-to-1': 'Every invoice saves you ten hours.' },
      llama: { '20-to-1': 'Every invoice in one view.' },
    }),
    check: async (m, lines) => lines.filter((l) => /hours/.test(l.text)).map((l) => l.id),
  });
  assert.equal(pass.beats.find((b) => b.id === '20-to-1').narration, 'Every invoice in one view.');
  assert.ok(pass.struck.every((x) => /hours/.test(x.text)));
});

test('a selector-like or unknown-beat line never reaches the script', async () => {
  // applyScript's whitelist and the ranker's refusal: a bad generation can
  // write a poor line but never a broken beat.
  const team = parseTeam('writer=ollama:qwen');
  const pass = await writePass({
    beats: BEATS, team, variants: 1, cap: makeCap(10), credit: {}, base,
    compose: async (o) => ({ beats: o.beats.map((b) => ({ ...b, narration: b.id === '20-to-1' ? '#inv > button.primary' : b.narration })) }),
  });
  assert.notEqual(pass.beats.find((b) => b.id === '20-to-1').narration, '#inv > button.primary');
  assert.equal(pass.beats.length, BEATS.length);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test core/team-pass.test.mjs`
Expected: FAIL. `Cannot find module …/core/team-pass.mjs`.

- [ ] **Step 3: Implement `core/team-pass.mjs`**

```js
// @ts-check
/**
 * One dialogue pass for one film: every writer writes the whole script, the
 * editor edits EVERY script, the edited lines are ranked per beat, and the
 * checker — code always, a model when the team has one — strikes what no
 * screen supports. The model only flags; code decides.
 */

import { composeScript } from './script-command.mjs';
import { rankBeats, rankContext, scoreLine } from './script/rank.mjs';
import { beatPlan } from './script/apply.mjs';
import { resolveLLM } from './llm/index.mjs';
import { labelOf, memberLlm, assignWrites } from './writing-team.mjs';

const FIELDS = /** @type {const} */ (['caption', 'narration']);

const CHECK_SYSTEM = 'You check a video script against what an application\'s screens show. '
  + 'List the ids of lines that claim something the evidence does not show (numbers, '
  + 'outcomes, features). Return JSON {"unsupported":[ids]} and nothing else.';
const CHECK_SCHEMA = {
  type: 'object',
  properties: { unsupported: { type: 'array', items: { type: 'string' } } },
  required: ['unsupported'],
};

/**
 * Ask a checker model which lines claim what the screens do not show.
 * @returns {Promise<string[]>} beat ids
 */
export async function modelCheck(member, lines, digest, llm = {}) {
  const config = memberLlm(llm, member);
  const engine = resolveLLM(member.engine, config);
  const prompt = [
    `Evidence: ${JSON.stringify(digest)}`,
    'Lines:',
    ...lines.map((l) => `${l.id}: ${l.text}`),
  ].join('\n');
  const raw = await engine.complete({ system: CHECK_SYSTEM, prompt, schema: CHECK_SCHEMA, maxTokens: 1000, config });
  return Array.isArray(raw?.unsupported) ? raw.unsupported.map(String) : [];
}

const grounded = (field, text, ctx) => scoreLine(field, text, ctx).breakdown.some((b) => b.check === 'grounded');

/** @param {any} o */
export async function writePass(o) {
  const log = o.log || (() => {});
  const compose = o.compose || composeScript;
  const check = o.check || modelCheck;
  const { beats, team, variants, cap, base } = o;
  const notes = [];
  /** @type {{ writer: string, draft: any[], edited: any[] }[]} */
  const scripts = [];
  let calls = 0;
  let frozen = false;
  const capped = () => {
    frozen = true;
    notes.push(`narration cap reached (${cap.used}/${cap.limit}) — dialogue frozen`);
  };

  for (const m of assignWrites(team, variants, o.credit || {})) {
    if (!cap.take()) { capped(); break; }
    calls += 1;
    let draft;
    try {
      draft = (await compose({ ...base, beats, writer: m.writer, engine: m.engine, llm: memberLlm(base.llm, m), log })).beats;
    } catch (err) {
      const msg = `${labelOf(m)}: ${String(/** @type {Error} */ (err).message).split('\n')[0]}`;
      notes.push(msg);
      log(`  ⚠ writer ${msg} — sitting out this pass`);
      continue;
    }
    let edited = draft;
    if (team.editor) {
      if (!cap.take()) capped();
      else {
        calls += 1;
        try {
          edited = (await compose({
            ...base, beats: draft, writer: team.editor.writer, engine: team.editor.engine,
            llm: memberLlm(base.llm, team.editor), editOnly: true, log,
          })).beats;
        } catch (err) {
          const msg = `editor ${labelOf(team.editor)} on ${labelOf(m)}'s script: ${/** @type {Error} */ (err).message}`;
          notes.push(msg);
          log(`  ⚠ ${msg} — kept the unedited script`);
        }
      }
    }
    scripts.push({ writer: labelOf(m), draft, edited });
  }

  if (scripts.length === 0 && !frozen) {
    notes.push('every writer failed — heuristic fallback for this pass');
    log('  ⚠ every writer failed — heuristic fallback for this pass');
    const draft = (await compose({ ...base, beats, writer: 'heuristic', log })).beats;
    scripts.push({ writer: 'heuristic', draft, edited: draft });
  }
  if (scripts.length === 0) {
    return { beats, scripts, chosen: {}, credit: {}, struck: [], ungrounded: [], notes, frozen, calls };
  }

  // Rank every edited line per beat: the first script is the primary, the rest
  // are its alternatives. The ranker's refusals (selector-like text, results
  // nothing filmed) apply to all of them.
  /** @type {Map<string, any[]>} */
  const alternatives = new Map();
  for (const s of scripts.slice(1)) {
    for (const b of s.edited) {
      const list = alternatives.get(b.id) || [];
      list.push({ caption: b.caption, narration: b.narration });
      alternatives.set(b.id, list);
    }
  }
  const plan = beatPlan(beats);
  const ctxFor = (b) => rankContext(b, { words: base.budgets, digests: base.digests, digest: base.digest, plan });
  let chosenBeats = rankBeats(beats, scripts[0].edited, alternatives, ctxFor).beats;

  // Every candidate line per beat and field, in script order — the pool the
  // checkers fall back into.
  const pool = (id, field) => scripts.map((s) => s.edited.find((b) => b.id === id)?.[field])
    .filter((t) => typeof t === 'string' && t.trim());

  /** @type {{ id: string, field: string, text: string, why: string }[]} */
  const struck = [];
  /** @type {{ id: string, field: string }[]} */
  const ungrounded = [];
  const fallBack = (b, field, why) => {
    const ctx = ctxFor(b);
    const alt = pool(b.id, field).find((t) => t !== b[field] && grounded(field, t, ctx));
    if (!alt) return b;
    struck.push({ id: b.id, field, text: b[field], why });
    return { ...b, [field]: alt };
  };

  // Code checker, always: a chosen line with nothing on screen behind it falls
  // back to a grounded alternative; with none, it stays and is marked.
  chosenBeats = chosenBeats.map((b) => {
    let out = b;
    for (const field of FIELDS) {
      if (typeof out[field] !== 'string' || !out[field].trim()) continue;
      if (grounded(field, out[field], ctxFor(out))) continue;
      const next = fallBack(out, field, 'not grounded in what the screens show');
      if (next === out) ungrounded.push({ id: out.id, field });
      out = next;
    }
    return out;
  });

  // Model checker, when the team has one and the cap allows.
  if (team.checker) {
    if (!cap.take()) capped();
    else {
      calls += 1;
      const lines = chosenBeats.filter((b) => typeof b.narration === 'string' && b.narration.trim())
        .map((b) => ({ id: b.id, text: b.narration }));
      try {
        const flagged = new Set(await check(team.checker, lines, base.digest, base.llm));
        chosenBeats = chosenBeats.map((b) => (flagged.has(b.id)
          ? fallBack(b, 'narration', `checker ${labelOf(team.checker)}: claim not on screen`) : b));
      } catch (err) {
        const msg = `checker ${labelOf(team.checker)}: ${/** @type {Error} */ (err).message}`;
        notes.push(msg);
        log(`  ⚠ ${msg} — code grounding only this pass`);
      }
    }
  }

  // Credit: which script each chosen line came from.
  /** @type {Record<string, number>} */
  const credit = {};
  /** @type {Record<string, any>} */
  const chosen = {};
  for (const b of chosenBeats) {
    chosen[b.id] = { caption: b.caption, narration: b.narration };
    for (const field of FIELDS) {
      const from = scripts.find((s) => s.edited.find((x) => x.id === b.id)?.[field] === b[field]);
      if (from && typeof b[field] === 'string') credit[from.writer] = (credit[from.writer] || 0) + 1;
    }
  }
  return { beats: chosenBeats, scripts, chosen, credit, struck, ungrounded, notes, frozen, calls };
}
```

- [ ] **Step 4: Register `@ts-check`.** Add `'team-pass.mjs',` to `OPTED_IN` in `core/collectors.test.mjs`.

- [ ] **Step 5: Run the tests**

Run: `node --test core/team-pass.test.mjs core/collectors.test.mjs && npm run typecheck`
Expected: PASS; typecheck silent. If `team-pass.mjs` exceeds 300 lines, move `modelCheck` and its constants into `core/team-check.mjs` (re-imported here), and add that file to `OPTED_IN`.

- [ ] **Step 6: Commit**

```bash
git add core/team-pass.mjs core/team-pass.test.mjs core/collectors.test.mjs
git commit -m "team-pass: writers, an editor on every script, ranking and checkers

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 5: Showing every script: `core/scripts-report.mjs`

**Files:**
- Create: `core/scripts-report.mjs`
- Test: `core/scripts-report.test.mjs`
- Modify: `core/collectors.test.mjs` (`OPTED_IN` += `'scripts-report.mjs'`)

**Interfaces:**
- Consumes: `Pass` (Task 4).
- Produces:
  - `renderScripts(film: string, lap: number, pass: Pass, score?: { tight: number, echoes: number }) → string` (markdown)
  - `renderRun(report: RunReport) → string`, where `RunReport = { app, laps: number, stopped: string, cap: { used, limit }, films: { name, status, history: { lap, score, failures }[], credit: Record<string,number>, scriptsPath: string|null }[] }`

- [ ] **Step 1: Write the failing test.** Create `core/scripts-report.test.mjs`:

```js
/** What the team wrote, shown. node --test core/scripts-report.test.mjs */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderScripts, renderRun } from './scripts-report.mjs';

const pass = {
  scripts: [
    { writer: 'qwen', draft: [], edited: [{ id: '01-open', narration: 'Ledgerly keeps every invoice.' }, { id: '20-to-1', narration: 'Saves ten hours.' }] },
    { writer: 'llama', draft: [], edited: [{ id: '01-open', narration: 'Meet Ledgerly.' }, { id: '20-to-1', narration: 'Every invoice in one view.' }] },
  ],
  beats: [{ id: '01-open', narration: 'Ledgerly keeps every invoice.' }, { id: '20-to-1', narration: 'Every invoice in one view.' }],
  credit: { qwen: 1, llama: 1 },
  struck: [{ id: '20-to-1', field: 'narration', text: 'Saves ten hours.', why: 'checker qwen: claim not on screen' }],
  ungrounded: [], notes: ['qwen: fine'], frozen: false, calls: 4,
};

test('every writer\'s edited line per beat, the chosen one, and what was struck', () => {
  const md = renderScripts('hero', 2, pass, { tight: 0, echoes: 0 });
  assert.match(md, /^## hero — lap 2/m);
  assert.match(md, /\| beat \| qwen \| llama \| chosen \|/);
  assert.match(md, /\| 20-to-1 \| ~~Saves ten hours\.~~ ✗ \| Every invoice in one view\. \| llama \|/);
  assert.match(md, /Struck: 20-to-1 narration — checker qwen: claim not on screen/);
  assert.match(md, /Writer credit: qwen 1, llama 1 · model calls 4/);
});

test('a pipe in a line does not break the table', () => {
  const p = { ...pass, scripts: [{ writer: 'qwen', draft: [], edited: [{ id: 'a', narration: 'x | y' }] }], beats: [{ id: 'a', narration: 'x | y' }], struck: [] };
  assert.match(renderScripts('hero', 1, p), /x \\\| y/);
});

test('the run report: every film, its history, status, credit and the cap', () => {
  const md = renderRun({
    app: 'demo', laps: 2, stopped: 'every film finished', cap: { used: 9, limit: 24 },
    films: [
      { name: 'hero', status: 'finished', history: [{ lap: 1, score: 10, failures: 1 }, { lap: 2, score: 14, failures: 0 }], credit: { qwen: 3 }, scriptsPath: 'films/hero/work/scripts.md' },
      { name: 'howto', status: 'blocked', history: [{ lap: 1, score: 0, failures: 0 }], credit: {}, scriptsPath: null, why: 'capture failed: app not reachable' },
    ],
  });
  assert.match(md, /# demo — films agent/);
  assert.match(md, /Stopped: every film finished · laps 2 · narration calls 9\/24/);
  assert.match(md, /\| hero \| finished \| 10 → 14 \| 1 → 0 \| qwen 3 \|/);
  assert.match(md, /\| howto \| blocked — capture failed: app not reachable \|/);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test core/scripts-report.test.mjs`
Expected: FAIL. `Cannot find module …/core/scripts-report.mjs`.

- [ ] **Step 3: Implement `core/scripts-report.mjs`**

```js
// @ts-check
/**
 * What the writing team wrote, shown: one table per film and lap with every
 * writer's EDITED line per beat and the one chosen, plus what the checkers
 * struck — and the run's report across films. Markdown, so it reads in an
 * editor and on GitHub alike.
 */

const cell = (t) => String(t ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const creditLine = (credit = {}) => Object.entries(credit).sort((a, b) => b[1] - a[1])
  .map(([w, n]) => `${w} ${n}`).join(', ') || '—';

/** @param {string} film @param {number} lap @param {any} pass @param {{ tight?: number, echoes?: number }} [score] */
export function renderScripts(film, lap, pass, score = {}) {
  const writers = pass.scripts.map((s) => s.writer);
  const struck = new Map(pass.struck.filter((s) => s.field === 'narration').map((s) => [`${s.id}`, s.text]));
  const out = [`## ${film} — lap ${lap}`, '',
    `| beat | ${writers.join(' | ')} | chosen |`, `|---|${writers.map(() => '---').join('|')}|---|`];
  for (const b of pass.beats) {
    const lines = pass.scripts.map((s) => s.edited.find((x) => x.id === b.id)?.narration);
    const from = pass.scripts.find((s, i) => lines[i] === b.narration)?.writer ?? '—';
    const cells = lines.map((t) => (t && struck.get(b.id) === t ? `~~${cell(t)}~~ ✗` : cell(t)));
    out.push(`| ${b.id} | ${cells.join(' | ')} | ${from} |`);
  }
  out.push('');
  for (const s of pass.struck) out.push(`Struck: ${s.id} ${s.field} — ${s.why}`);
  for (const u of pass.ungrounded) out.push(`Ungrounded (kept, no grounded alternative): ${u.id} ${u.field}`);
  for (const n of pass.notes) out.push(`Note: ${n}`);
  out.push(`Score: tight ${score.tight ?? 0} · echo ${score.echoes ?? 0}${pass.frozen ? ' · dialogue frozen' : ''}`);
  out.push(`Writer credit: ${creditLine(pass.credit)} · model calls ${pass.calls}`, '');
  return out.join('\n');
}

/** @param {any} r */
export function renderRun(r) {
  const out = [`# ${r.app} — films agent`, '',
    `Stopped: ${r.stopped} · laps ${r.laps} · narration calls ${r.cap.used}/${r.cap.limit}`, '',
    '| film | status | score | failed beats | writer credit | scripts |', '|---|---|---|---|---|---|'];
  for (const f of r.films) {
    const h = f.history;
    const span = (k) => (h.length ? `${h[0][k]} → ${h[h.length - 1][k]}` : '—');
    const status = f.why ? `${f.status} — ${cell(f.why)}` : f.status;
    out.push(`| ${f.name} | ${status} | ${span('score')} | ${span('failures')} | ${creditLine(f.credit)} | ${f.scriptsPath ?? '—'} |`);
  }
  return `${out.join('\n')}\n`;
}
```

- [ ] **Step 4: Register `@ts-check`.** Add `'scripts-report.mjs',` to `OPTED_IN`.

- [ ] **Step 5: Run the tests**

Run: `node --test core/scripts-report.test.mjs core/collectors.test.mjs && npm run typecheck`
Expected: PASS; typecheck silent.

- [ ] **Step 6: Commit**

```bash
git add core/scripts-report.mjs core/scripts-report.test.mjs core/collectors.test.mjs
git commit -m "scripts-report: every writer's script shown, and the run report

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 6: Per-film state: `core/film-state.mjs`

**Files:**
- Create: `core/film-state.mjs`
- Test: `core/film-state.test.mjs`
- Modify: `core/collectors.test.mjs` (`OPTED_IN` += `'film-state.mjs'`)

**Interfaces:**
- Consumes: `scoreLap`, `progressOf`, `plateaued` (`core/agent-score.mjs`).
- Produces:
  - `filmEvidence({ timeline, effects, dropped, tight, echoes, seen }) → { screens, newScreens, captureFailures, dropped, effects, echoes, tight }`
  - `initFilm(name) → FilmState`, where `FilmState = { name, status: 'open'|'finished'|'blocked', laps: Lap[], best: Lap|null, blocked: number, dialogueDone: boolean, dialogueStale: number, seen: string[], why: string|null }` and `Lap = { lap, score, breakdown, failures, progress, out, pass }`
  - `betterLap(a, b) → boolean` (is `a` better than `b`: fewer failures, then higher score)
  - `recordLap(state, lap) → FilmState` (pure; returns a new state)
  - `recordBlocked(state, why) → FilmState`
  - `MAX_BLOCKED = 1`

- [ ] **Step 1: Write the failing test.** Create `core/film-state.test.mjs`:

```js
/** One film's laps, decided without a browser. node --test core/film-state.test.mjs */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmEvidence, initFilm, recordLap, recordBlocked, betterLap, MAX_BLOCKED } from './film-state.mjs';

const lap = (n, score, failures = 0, extra = {}) => ({
  lap: n, score, breakdown: [{ what: 'screens', count: score, each: 1, points: score }], failures,
  out: { beats: [{ id: `b${n}` }] }, pass: null, dialogueClean: true, ...extra,
});

test('evidence from a capture: screens filmed, new ones, failures, effects', () => {
  const ev = filmEvidence({
    timeline: { beats: [{ chapter: 'Home' }, { chapter: 'Setup' }, { chapter: 'Setup' }], failures: [{ id: 'x' }] },
    effects: [{ change: true }, {}], dropped: 2, tight: 1, echoes: 0, seen: ['Home'],
  });
  assert.deepEqual(ev, { screens: 2, newScreens: 1, captureFailures: 1, dropped: 2, effects: 1, echoes: 0, tight: 1 });
});

test('fewer failures beats a higher score; then the higher score wins', () => {
  assert.equal(betterLap(lap(2, 5, 0), lap(1, 20, 1)), true);
  assert.equal(betterLap(lap(2, 20, 0), lap(1, 5, 0)), true);
  assert.equal(betterLap(lap(2, 5, 0), lap(1, 20, 0)), false);
});

test('the best lap is kept, and a worse lap does not replace it', () => {
  let s = initFilm('hero');
  s = recordLap(s, lap(1, 10, 1));
  s = recordLap(s, lap(2, 14, 0));
  s = recordLap(s, lap(3, 9, 2));
  assert.equal(s.best.lap, 2);
  assert.equal(s.laps.length, 3);
});

test('finished: clean capture, score plateaued, dialogue done', () => {
  let s = initFilm('hero');
  for (const [n, sc] of [[1, 10], [2, 10], [3, 10]]) s = recordLap(s, lap(n, sc, 0));
  assert.equal(s.status, 'finished');
});

test('not finished while a beat still fails, however flat the score', () => {
  let s = initFilm('hero');
  for (const n of [1, 2, 3]) s = recordLap(s, lap(n, 10, 1));
  assert.equal(s.status, 'open');
});

test('not finished while the dialogue is still improving', () => {
  let s = initFilm('hero');
  for (const n of [1, 2, 3]) s = recordLap(s, lap(n, 10, 0, { dialogueClean: false, dialogueImproved: true }));
  assert.equal(s.status, 'open');
});

test('dialogue that stops improving for two laps counts as done', () => {
  let s = initFilm('hero');
  for (const n of [1, 2, 3]) s = recordLap(s, lap(n, 10, 0, { dialogueClean: false, dialogueImproved: false }));
  assert.equal(s.dialogueDone, true);
  assert.equal(s.status, 'finished');
});

test('blocked once is retried; blocked again stops the film with the reason', () => {
  let s = recordBlocked(initFilm('howto'), 'app not reachable');
  assert.equal(s.status, 'open');
  assert.equal(MAX_BLOCKED, 1);
  s = recordBlocked(s, 'app not reachable');
  assert.equal(s.status, 'blocked');
  assert.equal(s.why, 'app not reachable');
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test core/film-state.test.mjs`
Expected: FAIL. `Cannot find module …/core/film-state.mjs`.

- [ ] **Step 3: Implement `core/film-state.mjs`**

```js
// @ts-check
/**
 * One film across laps, decided without a browser: what a capture proved, which
 * lap is its best, and whether it is finished, still open, or blocked.
 *
 * Pure: every function returns a new state. films-agent.mjs owns the side
 * effects; this owns the decisions, so each one has a test.
 */

import { progressOf, plateaued } from './agent-score.mjs';

/** A film blocked this many times is retried; once more and it stops. */
export const MAX_BLOCKED = 1;
/** Laps of dialogue that did not improve before writing stops for a film. */
const DIALOGUE_STALE_LAPS = 2;

/**
 * What one capture of one film proved, as scoreLap evidence.
 * @param {{ timeline?: any, effects?: any[], dropped?: number, tight?: number, echoes?: number, seen?: string[] }} o
 */
export function filmEvidence(o = {}) {
  const chapters = [...new Set((o.timeline?.beats || []).map((b) => b.chapter).filter(Boolean))];
  const seen = new Set(o.seen || []);
  return {
    screens: chapters.length,
    newScreens: chapters.filter((c) => !seen.has(c)).length,
    captureFailures: (o.timeline?.failures || []).length,
    dropped: o.dropped || 0,
    effects: (o.effects || []).filter((e) => e && Object.keys(e).length > 0).length,
    echoes: o.echoes || 0,
    tight: o.tight || 0,
  };
}

/** @param {string} name */
export function initFilm(name) {
  return {
    name, status: 'open', laps: [], best: null, blocked: 0,
    dialogueDone: false, dialogueStale: 0, seen: [], why: null,
  };
}

/** Is lap `a` better than lap `b`? Fewer failed beats first — a clean film ships; then score. */
export function betterLap(a, b) {
  if (!b) return true;
  if (a.failures !== b.failures) return a.failures < b.failures;
  return a.score > b.score;
}

/**
 * Fold one captured lap into a film's state.
 * @param {any} state
 * @param {{ lap: number, score: number, breakdown: any[], failures: number, out: any, pass: any,
 *           dialogueClean?: boolean, dialogueImproved?: boolean, chapters?: string[] }} lap
 */
export function recordLap(state, lap) {
  const laps = [...state.laps, { ...lap, progress: progressOf(lap.breakdown) }];
  const best = betterLap(lap, state.best) ? lap : state.best;
  const stale = lap.dialogueClean || lap.dialogueImproved ? 0 : state.dialogueStale + 1;
  const dialogueDone = state.dialogueDone || Boolean(lap.dialogueClean) || stale >= DIALOGUE_STALE_LAPS;
  const seen = [...new Set([...state.seen, ...(lap.chapters || [])])];
  const clean = lap.failures === 0;
  const flat = plateaued(laps.map((l) => l.progress));
  const status = clean && flat && dialogueDone ? 'finished' : 'open';
  return { ...state, laps, best, dialogueStale: stale, dialogueDone, seen, status, blocked: 0 };
}

/** A lap where the film could not be captured at all. */
export function recordBlocked(state, why) {
  const blocked = state.blocked + 1;
  return { ...state, blocked, why, status: blocked > MAX_BLOCKED ? 'blocked' : 'open' };
}
```

Check before relying on it: `progressOf(breakdown)` and `plateaued(progresses)` are existing exports of `core/agent-score.mjs`. If `plateaued` needs a longer history than three flat laps under its defaults (`PLATEAU_LAPS`), adjust the "finished" test's lap count to `PLATEAU_LAPS + 1`, and record that as a ruling.

- [ ] **Step 4: Register `@ts-check`.** Add `'film-state.mjs',` to `OPTED_IN`.

- [ ] **Step 5: Run the tests**

Run: `node --test core/film-state.test.mjs core/collectors.test.mjs && npm run typecheck`
Expected: PASS; typecheck silent.

- [ ] **Step 6: Commit**

```bash
git add core/film-state.mjs core/film-state.test.mjs core/collectors.test.mjs
git commit -m "film-state: per-film evidence, best lap, finished/blocked — pure

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 7: The lap loop: `core/films-agent.mjs`

**Files:**
- Create: `core/films-agent.mjs`
- Test: `core/films-agent.test.mjs`
- Modify: `core/collectors.test.mjs` (`OPTED_IN` += `'films-agent.mjs'`)

**Interfaces:**
- Consumes: `filmNames`, `selectScreens` (`core/films.mjs`); `scoreLap` (`core/agent-score.mjs`); `initFilm`, `recordLap`, `recordBlocked`, `filmEvidence` (Task 6); `renderRun` (Task 5); `tightLines` (`core/word-budget.mjs`). The cap object (Task 3) arrives as `o.cap` for the report.
- Produces: `filmsAgent(o) → Promise<RunReport & { exitCode: 0|1 }>`, where `o = { flags, log?, now?, deps }` and the injected `deps` are:
  - `walk(flags) → Promise<Walk>` (Walk = `{ name, kind, refuse, screens, skipped, … }`)
  - `cut(walk, film, flags) → Promise<Out>` (Out = `cutTour`'s result)
  - `write(out, film) → Promise<Pass|null>` (null = no write this lap)
  - `save(out, film) → Promise<string>` (writes the profile and returns its dir)
  - `capture(dir) → Promise<{ ok: boolean, timeline: any, effects: any[], why?: string }>`
  - `writeFile(path, text) → void`
  - `mapPath(app) → string`

- [ ] **Step 1: Write the failing test.** Create `core/films-agent.test.mjs`:

```js
/**
 * The films agent's lap loop with every side effect faked: walk, cut, write,
 * save, capture. Decisions only.
 *   node --test core/films-agent.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmsAgent } from './films-agent.mjs';

const SCREENS = [
  { name: 'Home', kind: 'home' },
  { name: 'Setup', from: 'Home', steps: [{ selector: '#s', text: 'Setup' }] },
  { name: 'Step 2', from: 'Setup', steps: [{ selector: '#s', text: 'Setup' }, { selector: '#n', text: 'Next' }] },
];

function harness({ failFor = {}, blocked = new Set(), scores = {} } = {}) {
  const calls = { walk: 0, cut: [], capture: [], write: [], save: [], files: {} };
  let clock = 0;
  const deps = {
    walk: async () => { calls.walk += 1; return { name: 'demo', kind: 'own-app', refuse: [], screens: SCREENS, skipped: [] }; },
    cut: async (walk, film) => { calls.cut.push(film); return { name: 'demo', beats: [{ id: '01-open', chapter: 'Home' }], pacing: {}, dropped: 0, notes: [], screens: walk.screens }; },
    write: async (out, film) => { calls.write.push(film); return null; },
    save: async (out, film) => { calls.save.push(film); return `/p/demo-${film}`; },
    capture: async (dir) => {
      const film = dir.split('-').pop();
      calls.capture.push(film);
      clock += 60_000;
      if (blocked.has(film)) return { ok: false, timeline: null, effects: [], why: 'app not reachable' };
      const n = calls.capture.filter((f) => f === film).length;
      const failures = (failFor[film] || [])[n - 1] ?? 0;
      return { ok: true, timeline: { beats: [{ chapter: 'Home' }], failures: Array.from({ length: failures }, (_, i) => ({ id: `f${i}` })) }, effects: [] };
    },
    writeFile: (p, t) => { calls.files[p] = t; },
    mapPath: (app) => `/p/${app}.map.json`,
  };
  return { calls, deps, now: () => clock };
}

test('lap 1 walks once; later laps do not walk again', async () => {
  const h = harness();
  await filmsAgent({ flags: { films: 'hero,pitch', laps: 3 }, deps: h.deps, now: h.now, log: () => {} });
  assert.equal(h.calls.walk, 1);
});

test('a finished film is not cut or captured again', async () => {
  const h = harness();
  const r = await filmsAgent({ flags: { films: 'hero', laps: 5 }, deps: h.deps, now: h.now, log: () => {} });
  const hero = r.films.find((f) => f.name === 'hero');
  assert.equal(hero.status, 'finished');
  assert.ok(h.calls.capture.length < 5, `captured ${h.calls.capture.length} times`);
});

test('a film blocked twice stops with the reason, and the run exits non-zero', async () => {
  const h = harness({ blocked: new Set(['hero']) });
  const r = await filmsAgent({ flags: { films: 'hero', laps: 3 }, deps: h.deps, now: h.now, log: () => {} });
  assert.equal(r.films[0].status, 'blocked');
  assert.match(r.films[0].why, /app not reachable/);
  assert.equal(r.exitCode, 1);
  assert.equal(h.calls.capture.length, 2, 'once, then one retry');
});

test('the budget stops the run between steps, and says so', async () => {
  const h = harness({ failFor: { hero: [1, 1, 1, 1] } });
  const r = await filmsAgent({ flags: { films: 'hero', laps: 5, budget: '90s' }, deps: h.deps, now: h.now, log: () => {} });
  assert.equal(r.stopped, 'budget reached');
  assert.ok(h.calls.capture.length <= 2);
});

test('a worse last lap leaves the film at its best version', async () => {
  // hero captures clean on lap 1, then fails on lap 2: lap 1's cut is saved back.
  const h = harness({ failFor: { hero: [0, 2] } });
  const r = await filmsAgent({ flags: { films: 'hero', laps: 2 }, deps: h.deps, now: h.now, log: () => {} });
  assert.equal(r.films[0].history.at(-1).failures, 2);
  assert.equal(h.calls.save.at(-1), 'hero', 'the best version was written back last');
  assert.equal(r.films[0].bestLap, 1);
});

test('a film the walk cannot fill is skipped by name, not looped on', async () => {
  const h = harness();
  h.deps.walk = async () => { h.calls.walk += 1; return { name: 'demo', kind: 'own-app', refuse: [], screens: [SCREENS[0]], skipped: [] }; };
  const r = await filmsAgent({ flags: { films: 'howto', laps: 3 }, deps: h.deps, now: h.now, log: () => {} });
  assert.equal(r.films[0].status, 'skipped');
  assert.match(r.films[0].why, /no screen in this walk is reached by more than one click/);
});

test('the run report is written beside the map', async () => {
  const h = harness();
  await filmsAgent({ flags: { films: 'hero', laps: 1 }, deps: h.deps, now: h.now, log: () => {} });
  assert.ok(h.calls.files['/p/demo.agent.md'], Object.keys(h.calls.files).join(', '));
  assert.match(h.calls.files['/p/demo.agent.md'], /# demo — films agent/);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test core/films-agent.test.mjs`
Expected: FAIL. `Cannot find module …/core/films-agent.mjs`.

- [ ] **Step 3: Implement `core/films-agent.mjs`**

```js
// @ts-check
/**
 * `agent --films`: films that improve lap by lap.
 *
 * Each lap, for every film not yet finished: cut (from the saved walk), write
 * (the team), save, capture with repair, score, keep the best. Walking happens
 * once, and again only when a film is starved for screens. Every side effect is
 * injected (`deps`) — cli.mjs supplies the real walk, cut, save and capture — so
 * the loop's decisions are tested without a browser or a model.
 */

import { filmNames, selectScreens } from './films.mjs';
import { scoreLap } from './agent-score.mjs';
import { initFilm, recordLap, recordBlocked, filmEvidence } from './film-state.mjs';
import { renderRun } from './scripts-report.mjs';
import { tightLines } from './word-budget.mjs';

const DEFAULT_LAPS = 3;
const MAX_REWALK_SCREENS = 80;

/** `90s`, `30m`, `1h` → ms; refuses anything else. */
export function parseBudget(s) {
  if (s == null || s === '') return Infinity;
  const m = /^(\d+)(s|m|h)$/.exec(String(s).trim());
  if (!m) throw new Error(`--budget: "${s}" — a duration like 90s, 30m or 1h`);
  return Number(m[1]) * { s: 1e3, m: 6e4, h: 3.6e6 }[m[2]];
}

/** @param {{ flags: any, deps: any, log?: (m: string) => void, now?: () => number }} o */
export async function filmsAgent(o) {
  const log = o.log || ((m) => process.stdout.write(`${m}\n`));
  const now = o.now || (() => Date.now());
  const { flags, deps } = o;
  const names = filmNames(flags.films);
  const laps = flags.laps == null ? DEFAULT_LAPS : Number(flags.laps);
  const deadline = now() + parseBudget(flags.budget);
  const over = () => now() >= deadline;

  let walk = await deps.walk(flags);
  let rewalked = false;
  /** @type {Record<string, any>} */
  const state = Object.fromEntries(names.map((n) => [n, initFilm(n)]));
  /** @type {Record<string, any>} */
  const skipped = {};
  let stopped = `out of laps (${laps})`;
  let lap = 0;

  for (lap = 1; lap <= laps; lap += 1) {
    if (over()) { stopped = 'budget reached'; lap -= 1; break; }
    const open = names.filter((n) => state[n].status === 'open' && !skipped[n]);
    if (open.length === 0) { stopped = 'no film left open'; lap -= 1; break; }
    log(`▸ lap ${lap}: ${open.join(', ')}`);

    for (const film of open) {
      if (over()) { stopped = 'budget reached'; break; }
      const picked = selectScreens(film, walk.screens, flags.aim || null);
      if ('refused' in picked) {
        // Starved: walk again, once, with more room — then give up by name.
        if (!rewalked && (walk.skipped || []).some((s) => /stopped at --max-screens/.test(s))) {
          rewalked = true;
          const more = Math.min(MAX_REWALK_SCREENS, Number(flags['max-screens'] || 40) * 2);
          log(`  · ${film}: ${picked.refused} — walking again with --max-screens ${more}`);
          walk = await deps.walk({ ...flags, 'max-screens': more });
          continue;
        }
        skipped[film] = picked.refused;
        log(`  · ${film}: skipped — ${picked.refused}`);
        continue;
      }
      const out = await deps.cut({ ...walk, screens: picked.screens }, film, flags);
      const pass = await deps.write(out, film);
      if (pass) out.beats = pass.beats;
      const dir = await deps.save(out, film);
      const shot = await deps.capture(dir);
      if (!shot.ok) {
        state[film] = recordBlocked(state[film], shot.why || 'capture failed');
        log(`  ✗ ${film}: blocked — ${state[film].why}`);
        continue;
      }
      const ev = filmEvidence({
        timeline: shot.timeline, effects: shot.effects, dropped: out.dropped || 0,
        tight: tightLines(out.beats, out.pacing || {}).length, echoes: 0, seen: state[film].seen,
      });
      const prev = state[film].laps.at(-1);
      const { score, breakdown } = scoreLap(ev);
      state[film] = recordLap(state[film], {
        lap, score, breakdown, failures: ev.captureFailures, out, pass, tight: ev.tight,
        chapters: [...new Set((shot.timeline?.beats || []).map((b) => b.chapter).filter(Boolean))],
        dialogueClean: !pass || pass.frozen || (ev.tight === 0 && ev.echoes === 0),
        // Improved = fewer lines over budget than last lap (or the first lap).
        dialogueImproved: !prev || ev.tight < (prev.tight ?? Infinity),
      });
      log(`  ${film}  lap ${lap}  ${score >= 0 ? '+' : ''}${score} (${breakdown.map((b) => `${b.points >= 0 ? '+' : ''}${b.points} ${b.what}`).join(', ')})  ${state[film].status}`);
    }
    if (stopped === 'budget reached') break;
  }
  if (lap > laps) lap = laps;
  if (names.every((n) => state[n].status !== 'open' || skipped[n]) && !stopped.startsWith('budget')) {
    stopped = names.every((n) => state[n].status === 'finished' || skipped[n]) ? 'every film finished' : 'no film left open';
  }

  // Each film ends at its best version: a worse last lap is written back over.
  for (const n of names) {
    const s = state[n];
    if (s.best && s.laps.length && s.laps[s.laps.length - 1] !== s.best) {
      log(`  · ${n}: lap ${s.laps.at(-1).lap} was worse than lap ${s.best.lap} — keeping lap ${s.best.lap}`);
      await deps.save(s.best.out, n);
    }
  }

  const films = names.map((n) => ({
    name: n,
    status: skipped[n] ? 'skipped' : state[n].status === 'open' ? (stopped === 'budget reached' ? 'open (budget)' : 'out of laps') : state[n].status,
    why: skipped[n] || state[n].why,
    bestLap: state[n].best?.lap ?? null,
    history: state[n].laps.map((l) => ({ lap: l.lap, score: l.score, failures: l.failures })),
    credit: state[n].laps.reduce((acc, l) => {
      for (const [w, c] of Object.entries(l.pass?.credit || {})) acc[w] = (acc[w] || 0) + c;
      return acc;
    }, {}),
    scriptsPath: state[n].laps.some((l) => l.pass) ? `films/${n}/work/scripts.md` : null,
  }));
  const report = { app: walk.name, laps: lap, stopped, cap: o.cap ? { used: o.cap.used, limit: o.cap.limit } : { used: 0, limit: 0 }, films };
  deps.writeFile(deps.mapPath(walk.name).replace(/\.map\.json$/, '.agent.md'), renderRun(report));
  const exitCode = films.some((f) => f.status === 'blocked') ? 1 : 0;
  return { ...report, exitCode };
}
```

The test "a finished film is not cut or captured again" relies on `recordLap` reaching `finished` after enough clean, flat laps (Task 6's plateau rule). If it needs more laps than the test gives, raise `laps` in the test, not the rule, and record a ruling.

- [ ] **Step 4: Register `@ts-check`.** Add `'films-agent.mjs',` to `OPTED_IN`.

- [ ] **Step 5: Run the tests**

Run: `node --test core/films-agent.test.mjs core/collectors.test.mjs && npm run typecheck`
Expected: PASS; typecheck silent. Read each failing assertion's message before changing code. The loop's decisions are what this task delivers.

- [ ] **Step 6: Commit**

```bash
git add core/films-agent.mjs core/films-agent.test.mjs core/collectors.test.mjs
git commit -m "films-agent: the lap loop — walk once, cut/write/save/capture, keep the best

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 8: Wire `agent --films` into the CLI

**Files:**
- Modify: `core/flags.mjs` (`COMMANDS.agent.flags`)
- Modify: `cli.mjs` (move `scaffoldTour` out of the `tour` block into module scope so both commands use it; add the `agent --films` branch)
- Test: `core/films-agent.test.mjs` (one more test: `parseBudget`)

**Interfaces:**
- Consumes: `filmsAgent`, `parseBudget` (Task 7); `writePass` (Task 4); `parseTeam`, `teamFromServers`, `makeCap` (Task 3); `renderScripts` (Task 5); `walkTour`, `cutTour` (`core/tour-command.mjs`); `deeperFlags` (`core/films-command.mjs`); `filmFlags`, `FILMS` (`core/films.mjs`); `discoverLlms` (`core/llm/discover.mjs`); `budgets` (`core/word-budget.mjs`); `saveWalk`, `loadWalk` (`core/walk-file.mjs`).
- Produces: `cofisample agent --films <list> [--laps N] [--budget D] [--variants N] [--narrations N] [--team SPEC] [--from-map FILE]`.

- [ ] **Step 1: Write the failing test.** Append to `core/films-agent.test.mjs`:

```js
import { parseBudget } from './films-agent.mjs';

test('--budget reads 90s, 30m, 1h, and refuses anything else', () => {
  assert.equal(parseBudget('90s'), 90_000);
  assert.equal(parseBudget('30m'), 1_800_000);
  assert.equal(parseBudget('1h'), 3_600_000);
  assert.equal(parseBudget(undefined), Infinity);
  assert.throws(() => parseBudget('soon'), /a duration like 90s, 30m or 1h/);
});
```

Run: `node --test core/films-agent.test.mjs`
Expected: PASS. `parseBudget` exists since Task 7, so this pins it, not the CLI. The CLI is proven end to end in Task 9.

- [ ] **Step 2: Declare the flags.** In `core/flags.mjs`, add to `COMMANDS.agent.flags` after `'llm-path': { … },`:

```js
  // `agent --films`: films that improve lap by lap (core/films-agent.mjs).
  budget: { arg: 'D', doc: 'with --films: stop after this long — 90s, 30m, 1h (checked between steps)' },
  variants: { type: 'number', arg: 'N', doc: 'with --films: scripts written per film per pass, across the team (default: one per writer)' },
  narrations: { type: 'number', arg: 'N', doc: 'with --films: most model calls this run may spend on dialogue — writers, editor and checker (default 24)' },
  team: { arg: 'SPEC', doc: 'with --films: writer=engine[:model],…,editor=…,checker=… (default: every local model writes, the first edits)' },
```

`films`, `from-map` and `aim` are already inherited from `tour`'s flags.

- [ ] **Step 3: Move `scaffoldTour` to module scope.** In `cli.mjs`, cut the `const scaffoldTour = (out, dir, profileName, { … } = {}) => { … };` definition out of the `if (command === 'tour')` block. Paste it **unchanged** as a top-level function, just above `async function main()`, with `flags` and `log` added as parameters:

```js
function scaffoldTour(flags, log, out, dir, profileName, {
  keepEdits = false,
  kind = flags['third-party'] ? 'third-party' : 'own-app',
  driverName = flags.driver,
} = {}) {
  // … the body, unchanged …
}
```

Then update its three call sites in the `tour` block to pass `flags, log` first: `scaffoldTour(flags, log, out, dir, …)`.

- [ ] **Step 4: Add the `agent --films` branch.** In `cli.mjs`, at the top of `if (command === 'agent') {`, before the existing code, add:

```js
    if (flags.films) {
      const { filmsAgent } = await import('./core/films-agent.mjs');
      const { writePass } = await import('./core/team-pass.mjs');
      const { parseTeam, teamFromServers, makeCap } = await import('./core/writing-team.mjs');
      const { renderScripts } = await import('./core/scripts-report.mjs');
      const { walkTour, cutTour } = await import('./core/tour-command.mjs');
      const { deeperFlags } = await import('./core/films-command.mjs');
      const { filmFlags } = await import('./core/films.mjs');
      const { saveWalk, loadWalk } = await import('./core/walk-file.mjs');
      const { discoverLlms } = await import('./core/llm/discover.mjs');
      const { budgets } = await import('./core/word-budget.mjs');
      const { llmConfigFrom } = await import('./core/llm/config.mjs');

      const base = flags.dir ? resolve(flags.dir) : join(HERE, 'profiles');
      const team = flags.team ? parseTeam(flags.team) : teamFromServers((await discoverLlms()).servers);
      const cap = makeCap(flags.narrations ?? 24);
      const variants = flags.variants ?? team.writers.length;
      log(`▸ team: writers ${team.writers.map((m) => m.model || m.engine).join(', ')}`
        + (team.editor ? ` · editor ${team.editor.model || team.editor.engine}` : '')
        + (team.checker ? ` · checker ${team.checker.model || team.checker.engine}` : ''));
      /** @type {Record<string, number>} */
      const credit = {};
      const lapOf = {};
      let saved = null;

      const res = await filmsAgent({
        flags, log, cap,
        deps: {
          walk: async (f) => {
            if (f['from-map'] && !saved) {
              const doc = loadWalk(resolve(String(f['from-map'])), { driver: f.driver });
              saved = { ...doc.walk, name: f.name || doc.app, kind: doc.kind };
              return saved;
            }
            const w = await walkTour({ flags: deeperFlags(f), log });
            saveWalk(join(base, `${w.name}.map.json`), w, {
              app: w.name, url: f.url ?? null, driver: f.driver && f.driver !== 'auto' ? String(f.driver) : 'cdp',
              kind: w.kind, exploredAt: new Date().toISOString(),
            });
            saved = w;
            return w;
          },
          cut: async (w, film, f) => cutTour(w, { flags: { ...filmFlags(film, f).flags, writer: undefined }, log }),
          write: async (out, film) => {
            lapOf[film] = (lapOf[film] || 0) + 1;
            const pass = await writePass({
              beats: out.beats, team, variants, cap, credit, log,
              base: {
                probe: out.screens[0].probe, digest: out.screens[0].digest,
                digests: Object.fromEntries(out.screens.map((s) => [s.name, s.digest])),
                name: out.name, budgets: budgets(out.beats, out.pacing), profileName: out.name, llm: llmConfigFrom(flags),
              },
            });
            for (const [w, c] of Object.entries(pass.credit)) credit[w] = (credit[w] || 0) + c;
            const dir = join(base, `${out.name}-${film}`, 'work');
            mkdirSync(dir, { recursive: true });
            const page = join(dir, 'scripts.md');
            const prior = existsSync(page) ? readFileSync(page, 'utf8') : '';
            writeFileSync(page, `${renderScripts(film, lapOf[film], pass)}\n${prior}`);
            // Each writer's UNEDITED draft, so what the editor changed is visible.
            writeFileSync(join(dir, 'variants.json'), `${JSON.stringify(pass.scripts.map((sc) => ({
              writer: sc.writer,
              draft: sc.draft.map((b) => ({ id: b.id, caption: b.caption, narration: b.narration })),
            })), null, 2)}\n`);
            return pass;
          },
          save: async (out, film) => scaffoldTour({ ...flags, force: true }, log, out, join(base, `${out.name}-${film}`),
            `${out.name}-${film}`, { keepEdits: true, kind: saved?.kind, driverName: flags.driver }),
          capture: async (dir) => {
            const r = spawnSync(process.execPath, [join(HERE, 'cli.mjs'), 'capture', '--profile', dir, '--repair'],
              { stdio: 'inherit' });
            const tl = join(dir, 'work', 'timeline.json');
            if (r.error || !existsSync(tl)) {
              return { ok: false, timeline: null, effects: [], why: r.error?.message || `capture exited ${r.status}` };
            }
            return { ok: true, timeline: JSON.parse(readFileSync(tl, 'utf8')), effects: effectsFromTake(dir) };
          },
          writeFile: (p, t) => writeFileSync(p, t),
          mapPath: (app) => join(base, `${app}.map.json`),
        },
      });
      log('');
      log(`✓ ${res.stopped} — report: ${join(base, `${res.app}.agent.md`)}`);
      for (const f of res.films) log(`  ${f.name}: ${f.status}${f.why ? ` — ${f.why}` : ''}`);
      process.exitCode = res.exitCode;
      return;
    }
```

`cut` passes `writer: undefined`: the team writes dialogue in `write`, so `cutTour` must not write too.

- [ ] **Step 5: Run every check**

Run:
```bash
node --check cli.mjs && npm test 2>&1 | grep -E '^ℹ (pass|fail)' && npm run typecheck
T=/tmp/fa-t8; rm -rf $T
git stash push -q -- cli.mjs core/flags.mjs && .claude/skills/run-cofisample/compare-tours.sh $T/before; git stash pop -q
.claude/skills/run-cofisample/compare-tours.sh $T/after; diff -r $T/before $T/after && echo IDENTICAL
```
Expected: `fail 0`; typecheck silent; `IDENTICAL` (the `scaffoldTour` move changed nothing for `tour`).

- [ ] **Step 6: Commit**

```bash
git add cli.mjs core/flags.mjs core/films-agent.test.mjs
git commit -m "agent --films: wire the films agent, the writing team and scripts.md into the CLI

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 9: End to end: an `agent-films` scenario

**Files:**
- Modify: `.claude/skills/run-cofisample/driver.mjs` (a new `agentFilms()`, a `case 'agent-films'`; **not** added to `smoke`, because it takes several minutes)
- Modify: `.claude/skills/run-cofisample/SKILL.md` (one line)

**Interfaces:**
- Consumes: `agent --films` (Task 8), `fixtures/origin` (served on `FILMS_PORT` 5183, as the `films` scenario does).

- [ ] **Step 1: Write the scenario.** Add before `const [cmd = 'smoke', …]`:

```js
/**
 * Films that improve lap by lap — two laps, the heuristic writer, the origin
 * fixture. Lap 2 must not walk again, and every film must end finished,
 * plateaued (out of laps) or skipped by name — never blocked.
 */
async function agentFilms() {
  const url = `http://localhost:${FILMS_PORT}/origin/index.html`;
  if (!await waitFor(url, 1)) {
    bg('python3', ['-m', 'http.server', String(FILMS_PORT), '--directory', join(SKILL_DIR, 'fixtures')], 'films-fixture');
    if (!await waitFor(url)) { bad(`films fixture never answered on :${FILMS_PORT}`); return false; }
  }
  const base = join(OUT, 'agent-films');
  rmSync(base, { recursive: true, force: true });
  const run = hc(['agent', '--url', url, '--name', 'hc-af', '--dir', base, '--films', 'hero,howto',
    '--laps', '2', '--team', 'writer=heuristic', '--narrations', '4']);
  const walks = (run.out.match(/▸ touring "hc-af"/g) || []).length;
  walks === 1 ? ok('walked once across two laps') : bad(`walked ${walks} times`);
  const report = join(base, 'hc-af.agent.md');
  existsSync(report) ? ok('run report written') : bad(`no report at ${report}`);
  const text = existsSync(report) ? readFileSync(report, 'utf8') : '';
  /\| (hero|howto) \| blocked/.test(text) ? bad('a film ended blocked') : ok('no film blocked');
  existsSync(join(base, 'hc-af-hero', 'work', 'scripts.md')) ? ok('hero scripts.md written') : bad('no hero scripts.md');
  run.code === 0 ? ok('exit 0') : bad(`exit ${run.code}: ${run.out.trim().split('\n').pop()}`);
  return failed === 0;
}
```

Add `case 'agent-films': await agentFilms(); break;` to the switch.

- [ ] **Step 2: Document it.** In `SKILL.md`, after the `driver.mjs films` line:
```
node .claude/skills/run-cofisample/driver.mjs agent-films # two laps of agent --films; lap 2 does not re-walk (minutes)
```

- [ ] **Step 3: Run it**

Run: `node .claude/skills/run-cofisample/driver.mjs agent-films`
Expected: ends `OK`, every line `✓`.

- [ ] **Step 4: Run the other scenarios**

Run: `for s in films nav controls thirdparty; do node .claude/skills/run-cofisample/driver.mjs $s 2>&1 | tail -1; done`
Expected: `OK` four times.

- [ ] **Step 5: Commit**

```bash
git add .claude/skills/run-cofisample/driver.mjs .claude/skills/run-cofisample/SKILL.md
git commit -m "run-cofisample: agent-films scenario — two laps, one walk, no film blocked

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Self-review against the spec

| Spec | Task |
|---|---|
| Command, flags, `agent` unchanged without `--films` | 8 |
| Walk only when needed (lap 1, starved → re-walk) | 7 (rule: double, cap 80 — deviation 1) |
| Re-cut, capture, repair (`capture --repair`), learn (repair loop records) | 7, 8 |
| Score with `scoreLap` + `tight` | 1, 6, 7 |
| Finished = clean + plateau + dialogue done; finished films untouched | 6, 7 |
| Team roster / discovery / local-first | 3 |
| Writers in parallel, editor on every script, rank, code + model checker | 2, 4 |
| Every script shown (`scripts.md`), drafts kept | 4 (`scripts[].draft`), 5, 8 |
| Cap on every model call; frozen dialogue | 3, 4 |
| Variants split across writers, most credited first | 3 |
| Hand edits never replaced | 8 (`scaffoldTour` with `keepEdits: true`) |
| Best version kept; worse lap reverted | 6, 7 (deviation 2) |
| Budget between steps | 7 |
| Writer failure / all fail / blocked film / non-zero exit | 4, 6, 7 |
| Run report `<app>.agent.md` | 5, 7 |
| E2E scenario | 9 |

Unedited drafts: `work/variants.json`, written in Task 8's `write` dep beside `scripts.md`.
