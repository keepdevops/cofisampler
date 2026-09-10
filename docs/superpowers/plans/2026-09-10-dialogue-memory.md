# Dialogue Memory Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lexical short/mid/long-term dialogue memory for the batch script writer and a new `voiceover` agent, without embeddings.

**Architecture:** Extend `~/.cofisample/learned/<profile>.json` with `phrases` and `claims` map sections; sibling API in `core/dialogue-memory.mjs`; wire into `composeScript` and `cofisample voiceover`. Fail loudly on corrupt dialogue sections and timeline/beat-id mismatch.

**Tech Stack:** Node ESM, existing `learned-store` + `knowledge/retrieve` (TF-IDF), `node:test`.

**Spec:** [docs/superpowers/specs/2026-09-10-dialogue-memory-rag-design.md](../specs/2026-09-10-dialogue-memory-rag-design.md)

## Global Constraints

- Lexical retrieve only — no embeddings / vector DB / API key for memory.
- `npm test` needs no network and no model download.
- Learning adds data, not a second refusal mechanism.
- Fail loudly: corrupt `phrases`/`claims` throw with path + fix; timeline beat-id mismatch refuses; I/O and bad profile names surface (no silent swallow).
- Absence of keys ≠ corruption → empty `{}`.
- Store `phrases`/`claims` as **maps** keyed by normalised text (fits existing `SECTIONS` / `mapOr` shape); Pack still exposes string arrays.
- Do not commit unless the user asks.

---

### Task 1: Learned store — dialogue sections + fail-loud load

**Files:**
- Modify: `core/learned-store.mjs`
- Modify: `core/learned-store.test.mjs`
- Modify: `core/learned-store.mjs` patterns load/save for `dialogueStock` without wiping control patterns

**Interfaces:**
- Produces: `SECTIONS` includes `phrases`, `claims`; `loadLearned` validates dialogue maps; `loadPatternsDoc` / save preserves `{ patterns, dialogueStock }`

- [x] Tests for missing → `{}`; array/string section → throws naming path; round-trip phrase map; patterns doc preserves `dialogueStock` when saving control patterns array
- [x] Implement validation + patterns doc helpers
- [x] Run `node --test core/learned-store.test.mjs`

### Task 2: `core/dialogue-memory.mjs`

**Files:**
- Create: `core/dialogue-memory.mjs`
- Create: `core/dialogue-memory.test.mjs`

**Interfaces:**
- Produces: `createWorkingSet`, `noteLine`, `echoes`, `contradict`, `observePhrase`, `observeClaim`, `recallDialogue`, `rememberDialogue`, `forgetDialogue`, `deriveDialoguePatterns`, `phraseKey`, caps constants

- [x] TDD working set / echoes / observe / caps / recall pack / remember / forget leaves controls / claim extraction / deriveDialoguePatterns
- [x] Implement module
- [x] Run tests

### Task 3: Knowledge bridge

**Files:**
- Modify: `core/knowledge/records.mjs`
- Modify: `core/knowledge/retrieve.mjs` (`kinds` filter alongside `kind`)
- Modify: `core/knowledge/retrieve.test.mjs` + records tests if any

- [x] TDD phrase/claim records + `kinds: ['phrase']`
- [x] Implement
- [x] Run tests

### Task 4: Wire batch writer

**Files:**
- Modify: `core/script-command.mjs`
- Modify: `core/script/heuristic.mjs`
- Modify: `core/script/cloud.mjs`
- Modify: `core/tour-command.mjs` (if it calls composeScript)
- Tests: extend `core/script-command` / heuristic tests

- [x] composeScript recalls pack into writer opts; after successful beats write (not dry-run) `rememberDialogue`; dry-run does not
- [x] heuristic uses `echoes`/`noteLine`; cloud prompt lists avoid/claims/stockBan
- [x] collide pass after apply (drop echoing narration)
- [x] Run related tests

### Task 5: `voiceover` command

**Files:**
- Create: `core/voiceover-command.mjs` + `.test.mjs`
- Modify: `core/flags.mjs`, `cli.mjs`, `core/server-run.mjs` (OPTIONS + stage)

- [x] Timeline ids must equal beats.json ids joined — else throw with fix (shed/rebuild)
- [x] Loop one-beat write; echoes/contradict → one rewrite then silence; remember once if not dry-run; `--save` via applyScript
- [x] Run tests
- [x] `--speak` kept as a pointer to `narrate` (no second TTS path; `npm test` stays offline)

### Task 6: Verify suite slice

- [x] `node --test core/dialogue-memory.test.mjs core/learned-store.test.mjs core/knowledge/retrieve.test.mjs` (+ voiceover/script tests touched)
- [x] No commit unless asked
