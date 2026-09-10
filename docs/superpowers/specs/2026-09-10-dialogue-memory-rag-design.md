# Dialogue memory for accurate, non-repeating narration

**Date:** 2026-09-10  
**Status:** approved design (Approach A)  
**Consumers:** batch script writer + incremental `voiceover` agent

## The problem

Hero videos repeat the same openers and restatements ("powerful way to…",
re-introducing the product every few beats) because dialogue has almost no
memory:

- The cloud writer gets the whole plan in one prompt and relies on prose rules.
- The heuristic writer keeps an in-pass `said` set only for that one write.
- The learned store + lexical retrieve already give mid/long-term memory for
  **tour UI** (controls, screens, flows) — nothing feeds captions or narration.

`narrate` only synthesises TTS from lines already on the timeline. Fixing
repetition and factual drift belongs **before** TTS, in script writing and in
any agent that drafts lines beat-by-beat.

## Constraint that shapes the design

`core/knowledge/retrieve.mjs` is deliberately **lexical** (TF-IDF + trigrams),
not embeddings: the corpus is short UI strings, `npm test` needs no API key, and
a local-first user must not send screens to a vendor by accident. Dialogue
memory reuses that retrieve path. No vector DB, no embed API.

Learning adds **data** to mechanisms that already exist (prompt context,
post-write overlap checks, `applyScript` whitelist). It does not add a second
RAG stack or a second refusal system.

## Approach (locked)

**A — Extend the existing lexical learned store.**

| Horizon | Window | Enforcement |
|--------|--------|-------------|
| Short | Working set for the current video / agent walk | Hard: `echoes` drops or forces one rewrite |
| Mid | This profile’s `phrases` (+ last script lines via store) | Soft: top hits in `avoid[]` for the prompt + post-check |
| Long | `_patterns.dialogueStock` + per-profile `claims` | Stock stems banned; claims must not contradict |

Two consumers, one API:

1. **Batch writer** — `composeScript` / tour still writes the whole plan in one
   shot (explore → plan → fit → write order unchanged).
2. **Incremental agent** — `cofisample voiceover` walks timeline/beats one beat
   at a time with the same memory.

## Storage

Same files as tour learning:

```
~/.cofisample/learned/<profile-name>.json   per-app
~/.cofisample/learned/_patterns.json        derived, never hand-written
```

New sections on the profile store (evidence, not verdicts). Stored as **maps**
keyed by normalised text (fits existing `SECTIONS` / object sections), not arrays:

```json
{
  "phrases": {
    "everything lives under projects": {
      "text": "Everything lives under Projects",
      "kind": "narration",
      "beatId": "20-projects",
      "screen": "Projects",
      "runId": "2026-09-10T22:00:00.000Z",
      "uses": 1,
      "lastUsed": "2026-09-10"
    }
  },
  "claims": {
    "deploy starts a swarm on this workspace": {
      "text": "Deploy starts a swarm on this workspace",
      "source": "help",
      "screen": "Launch",
      "runId": "2026-09-10T22:00:00.000Z",
      "uses": 1,
      "lastUsed": "2026-09-10"
    }
  }
}
```

`SECTIONS` in `learned-store.mjs` grows by `phrases` and `claims`. Missing keys
read as `{}`. **Corrupt** dialogue sections (array/string, or an entry without
`text`) **throw** with the file path and a fix — silent wipe looks like a
successful load while discarding curated script memory. Tour UI sections still
soft-mapOr on bad hand-edits.
Cross-app `_patterns.json` gains `dialogueStock`:

```json
{
  "dialogueStock": [
    { "stem": "powerful way to", "apps": 3, "uses": 12 }
  ]
}
```

Hand-deleting a stem or claim is the escape hatch (same as learned refusals).

## Caps

| Bucket | Cap | Eviction / selection |
|--------|-----|----------------------|
| `phrases` per profile | 200 | oldest `lastUsed`, then lowest `uses` |
| `claims` per profile | 80 | same |
| `avoid` from `recallDialogue` | 24 | prefer `narration`, rank uses × recency |
| `stockBan` | 40 stems | top derived stems |
| Working set | unbounded for one video | videos are short |

Over-cap on observe, not on recall — the store stays complete; the pack stays
prompt-sized.

## Phrase vs claim

**Phrase** — every non-empty caption and narration that landed after apply (or
agent accept). Deduped by the shared normaliser (`bareLabel` + `tokenise`):
bump `uses` / `lastUsed`, do not append twins. `kind` is `caption` | `narration`.

**Claim** — only when deterministic rules say the line is evidence-grounded and
assertive (v1, no extra LLM):

1. Mentions a control or heading token from this run’s digest, and
2. Matches a light assertive pattern (show/start/run/create/deploy/connect/save
   …) **or** has high trigram overlap with digest `help` text, and
3. Is not a pure transition and not already on `stockBan`.

If unsure → phrase only. Wrong claims are worse than missing ones.

`source`: `help` | `heading` | `narration` | `evidence`.

## Stock stem derivation

`deriveDialoguePatterns(stores)` runs after a successful `rememberDialogue`
(same cadence spirit as `derivePatterns` for controls):

- 3–5 word n-grams from phrases across apps
- Exclude n-grams that are that app’s own UI vocabulary (digest tokens)
- Keep stems seen in ≥ 3 distinct apps (tests may pin ≥ 2 when few stores)
- Rank by uses; top 40 → `dialogueStock`

## Module and API

New module: `core/dialogue-memory.mjs`.  
Sibling cycle to `learned-cycle.mjs` — **not** folded into tour `recall`, so UI
refusals stay UI-only.

### Working set (short-term, RAM only)

```js
createWorkingSet()
noteLine(ws, { text, kind, beatId, screen })
echoes(ws, text)           // containment / high trigram vs said
contradict(ws, text, pack) // null | { against }
```

### Disk cycle (mid / long)

```js
recallDialogue(name, opts?)  // → Pack { avoid, claims, stockBan }
rememberDialogue(name, lines, opts?)
forgetDialogue(name, opts?)  // clears phrases + claims only
observePhrase(store, o)
observeClaim(store, o)
```

`opts.dir` for tests. `saveLearned` keeps `.bak` as today.

### Knowledge bridge

`recordsFrom(store)` emits `kind: 'phrase' | 'claim'` records.  
`query(idx, text, opts)` gains optional `kinds` filter (default = all, so
navigate callers unchanged). Thin helpers: `queryPhrases`, `queryClaims`.

### Pack shape

```js
{
  avoid: string[],    // ≤ 24 prior phrases
  claims: string[],   // facts already asserted
  stockBan: string[], // cross-app stems
}
```

## Writer integration (batch)

Before `writer.write`: `recallDialogue` → pass `avoid`, `claims`, `stockBan` on
opts. Cloud SYSTEM gains blocks for those lists. Heuristic replaces its private
`said` Set with `echoes` / `noteLine` on a working set.

After successful `applyScript` and writing `beats.json` (not `--dry-run`):
walk applied lines into the working set, then `rememberDialogue`.

Colliding narration after apply: one collide pass in the spirit of
`retryTight` (only offenders), then drop narration or leave caption-only rather
than fail the run.

`narrate.mjs` does **not** call this API.

## Agent: `cofisample voiceover`

```bash
cofisample voiceover --profile P [--writer auto] [--dry-run] [--speak] [--save]
```

Flags only in `core/flags.mjs`.

| Flag | Default | Effect |
|------|---------|--------|
| `--dry-run` | off | print only; no remember, no beats write |
| `--speak` | off | names `narrate` after `--save`; does **not** synthesise. `narrate` stays the only TTS seam so `npm test` needs no voice/model |
| `--save` | off | apply accepted narrations to `beats.json` (`.bak`); off so a bad pass cannot clobber hand-tuned copy |

### Inputs (priority)

1. `work/timeline.json` if present and beat ids match `beats.json`
2. Else `beats.json` via `beatPlan` (+ duration estimates for `words` when possible)
3. Evidence: per-screen digests if available; else one probe of `profile.url`
4. `recallDialogue` + empty working set

### Per-beat loop

Reuse `writer.write({ plan: [oneBeat], … })` — no second LLM schema. On
`echoes` / `contradict`: one rewrite, else `narration: false`. `noteLine` each
accept. `rememberDialogue` once at end if not dry-run. `--save` uses
`applyScript` whitelist only.

### Non-goals (agent)

Re-capture, overlay, full render, navigation/clicking, embeddings, changing
cast/`voice` unless already on the beat. Present/prompter integration is a later
call to the same functions; v1 is CLI-only. `--speak` does not call `core/tts/`
— that would be a second synthesis path beside `narrate`.

## When disk is written

| Event | Write dialogue memory? |
|-------|------------------------|
| recall / noteLine / echoes | no |
| `--dry-run` | no |
| Failed or aborted apply | no |
| Successful beats write (script/tour writer) | yes |
| Agent session end (accepted lines, not dry-run) | yes, once |
| `forgetDialogue` | yes (clear phrases/claims only) |

## Failure modes

| Fault | Behaviour |
|-------|-----------|
| Missing `phrases` / `claims` | `{}` |
| Corrupt `phrases` / `claims` (wrong type / bad entry) | throw with path + fix |
| Timeline beat ids ≠ beats.json | `voiceover` throws with fix (shed / re-capture) |
| Bad profile name / learned I/O failure | throw; do not swallow |
| Over-cap eviction | next successful run may re-add |
| Bad claim blocks a true line | soft `contradict` → one rewrite then allow; or hand-edit / `forgetDialogue` |
| Prompt too long | pack caps only; never dump full store |

## Testing (acceptance)

- Unit: normaliser dedupe, `echoes` containment, caps/eviction, claim extraction
  true/false cases, `kinds` filter on `query`, `forgetDialogue` leaves controls.
- Writer: cloud/heuristic opts carry pack; dry-run does not call remember;
  successful write persists phrases.
- Voiceover: one-beat loop remembers once; `--save` only touches writable
  fields; timeline id mismatch refuses like other stages.
- No network / no embed model required for `npm test`.

## Out of scope

- Embedding or hybrid RAG (revisit only if lexical false-negatives dominate)
- Folding dialogue into `learned-cycle.recall`
- Changing explore → plan → fit → write order
- Teaching `narrate` to invent copy
