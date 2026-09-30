# Agent path beam — graphs, tours, narration, memory

Date: 2026-09-30
Status: approved in conversation, awaiting spec review
Depends on: capability records and narration from the take (shipped)
Follow-up (separate spec): planning from capabilities as the default planner,
not only as retrieval for this beam

## Problem

A hero video of a multi-agent workbench should show **who talks to whom** and
**which model each agent uses**, in language that matches the app. Today the
planner films one arbitrary wire (`pickConnection`) and the writers have no
`connect` / `selectOption` vocabulary. The agent loop already laps and scores
breadth (`core/agent-score.mjs`, `core/agent-strategy.mjs`) but does not search
topologies or remember a scored graph+tour+script.

The operator asked for **all paths, then the optimum tour and narration**, with
**continual improvement** from past attempts — bounded as a remembered beam,
not a Cartesian crawl of a live app.

## Decisions (from the brainstorm)

| Question | Decision |
|---|---|
| Paths | **(c)** Enumerate graphs (wires + model assignments), then for each graph search the tour/narration that sells it |
| Bound on “all” | **(b)** Beam search, remembered. Explored over time; one `agent` run is not exhaustive |
| Ranking | **(a)** Extend `scoreLap` from the take, plus **(c)** `--prefer` / `--prefer-attempt` to lock a winner |
| CLI | **(a)** Extra rungs on `cofisample agent`. Propose-graphs uses **`core/llm/` only** (API, llama-server, Ollama, compatible URL, profile engine). The ladder never turns on a vendor by itself |
| Film budget | **Propose many, film one candidate per lap** — same falsifiability rule as `adapt()` (one change per lap) |

Out of this spec: native-driver graphs, vision, auto `--llm-explore`, `unlearn --keep-lock`, planning the whole beat list from capabilities.

## Data flow

```
agent lap n:
  recall attempts + capabilities + flows
  proposeBeam(page | last probe, prior attempts, llm?)
       → store unseen candidates (no capture)
  pickCandidate: locked? → that graph
                 else unseen with no losing mark
                 else highest score not locked-out
  plan this graph (exactly those connect / selectOption beats)
  fit → write
  tour as today
  if --build: capture → effects.json → overlay/narrate/render as today
  evidence = lapEvidence + path terms from this take
  scoreLap → remember attempts[graphKey]
  if --prefer: lock this attempt
  if --prefer-attempt ID: lock that id (before the lap films, so this lap
     recaptures the locked graph rather than picking a new one)
  adapt() as today, then path rung: if progress stalled and beam has unseen
     and nothing locked → next lap films the next candidate
```

`build` / plain `tour` do not search. Search is opt-in by running `agent`.

## Graph

```js
{
  wires:  [{ from: string, to: string }],   // node labels, app's own words
  models: [{ field: string, value: string }],
}
```

`graphKey(graph)` is a stable string: wires as sorted `from→to` pairs, models as
sorted `field=value`. Empty graph (no ports, no model-like select) is a valid
key `"∅"` — the lap is today's tour and still records an attempt.

**Propose without LLM.** Distinct source/target pairs from `pickConnection`'s
usable ports, **cap `BEAM_CAP` (8)**, preferring different `node` labels. Model
beam: at most **three** options of the first select whose label/options look
like a model (name contains `model` / `llm` / `gguf` as **substrings of the
control's own text**, not a domain vocabulary list). Combinations: each wire
paired with at most one model pick, not a full product. Remaining combinations
stay unlisted until a later propose pass.

**Propose with LLM.** Same cap. **One seam:** `resolveLLM` + `complete()` in
`core/llm/index.mjs` — identical to `script --writer cloud`. No extra HTTP
client, no llama.cpp fork inside the agent.

| How you point at a model | Engine |
|---|---|
| `COFISAMPLE_LLM_URL` / `COFISAMPLE_LLM_MODEL`, or `--llm-url` / `--llm-model` | `compatible` — OpenAI `/v1/chat/completions` (llama-server OpenAI mode, llama.cpp *server* that speaks that API, vLLM, LM Studio, LiteLLM, Groq, …) |
| `--llm ollama` | `ollama` — named, never `'auto'` (default port 11434) |
| `--llm llama-server` | `llama-server` — named, never `'auto'` (the process `cofisample up llama` started) |
| `--llm anthropic` / `--llm openai` | cloud keys, same as today |
| `profile.mjs` `llm: { name, complete, … }` | in-house engine, same five-export contract as TTS |

`'auto'` still tries `compatible` first, then cloud. Named engines stay
opt-in so a clone without Ollama does not hang on :11434. A llama.cpp
binary that only does raw completion is not a new engine: put
**llama-server** (or any OpenAI-compatible proxy) in front and pass
`--llm-url`.

The model returns graphs; **code drops** any wire/option whose labels were
not on the last probe. `complete` already returns a parsed object. Failure
or `unavailableReason` → non-LLM beam, logged, lap continues. Screens go to
a vendor only when the operator named that engine or already had that key
for `script`.

## Attempts (learned store)

Fifth-plus section already exists (`capabilities`). Add **`attempts`** to
`SECTIONS`. Treat like **dialogue**: corrupt map **throws**, never soft-empty.

Record:

```js
{
  id,            // short hash of graphKey + first beat id set, 12 hex
  graphKey,
  graph,
  score,
  breakdown,     // scoreLap breakdown
  run,           // capture run id when --build, else null
  beatIds,       // planned ids this lap wrote
  locked: false,
  seen: 1,
  lastSeen,
  lost: false,   // true if last film scored below PATH_LOSER (see Scoring)
}
```

Merge on `graphKey`. `seen` increments. A later higher score replaces `score` /
`breakdown` / `run` / `beatIds` unless `locked`.

`unlearn` wipes `attempts` with the rest of the profile's learned file.

## Scoring

Extend `FIELDS` / `POINTS` (whole numbers only, refuse unknown fields as today):

| Field | Points | Counted from |
|---|---|---|
| `wires` | +4 | distinct named `connect` beats that captured without failure |
| `models` | +3 | distinct `selectOption`/`choose` values that captured |
| `effects` | +2 | state-changing beats whose `effects.json` entry is a non-null effect |
| `echoes` | −1 | narrations stripEchoNarration dropped this write |

Existing terms unchanged. Path terms are **this lap's take** when `--build`;
without `--build` they are 0 (no silent invention from the plan).

`PATH_LOSER`: if this lap's **progressOf** is below `PLATEAU_GAIN` **and**
`wires + models + effects` is 0 while the candidate claimed a non-empty graph,
mark `lost: true` so pick skips it.

`--prefer` after a scored lap sets `locked: true` on that attempt (clears other
locks for this profile). `--prefer-attempt ID` sets that lock before filming;
unknown id **refuses**, listing valid ids.

A locked graph is what `pickCandidate` returns until `unlearn` or a new
`--prefer` / `--prefer-attempt`.

## Planner and writers

- `controlBeats` / screen plan: for a picked candidate, emit **those** wires and
  model selects instead of a single `pickConnection` pair. Still one connect
  beat per pair, still `seen` on the sorted selector pair.
- `beatPlan`: pass `from`/`to` for `connect`, `option` + `target` for
  `selectOption`/`choose`.
- Heuristic `writeBeat`: connect → caption `From → To`, narration names a
  handoff using those labels; select → caption `Field: value`.
- Cloud `SYSTEM`: one rule — connect/selectOption narrate the named edge or
  chosen value; do not paraphrase a different button.

## Flags and web

`core/flags.mjs` on `agent` only:

- `--prefer` boolean — lock this lap's attempt after it is scored.
- `--prefer-attempt ID` — `^[a-z0-9][a-z0-9-]*$` (first char not `-`).

`server-run.mjs` `OPTIONS`: matching validators; refuse `-` leading values.

`--prefer` without `--from-take` stays ignored on `script` (already true).
`--prefer` on `agent` without `--build` still locks the graph/tour **plan**
(score path terms 0); the log says the lock is unfilmed.

## Failures (loud, name the fix)

| Condition | Result |
|---|---|
| corrupt `attempts` | refuse; do not wipe |
| `--prefer-attempt` unknown | refuse, list ids |
| LLM proposal invalid JSON / labels not on page | log, fall back to non-LLM beam |
| candidate's port gone this lap | log, mark lost, pick next if laps remain |
| `--build` capture fail | existing captureFailure score; do not lock on `--prefer` unless the operator passed it anyway — **refuse `--prefer` if this lap had captureFailures > 0** |
| no LLM and no ports | empty graph, one attempt `∅`, no error |

## Testing (TDD, refusals first)

- `graphKey` / beam cap / drop unknown LLM labels
- propose uses `resolveLLM` (stub engine); does not import a vendor SDK
- `--llm ollama` / `--llm llama-server` / `--llm-url` reach the same config
  bag as `script` (`llmConfigFrom`)
- `scoreLap` new fields; unknown field still throws
- pick: skip `lost`, honour `locked`, one film per lap
- `--prefer-attempt` unknown refuses before tour
- `--prefer` refused when this lap had capture failures
- writers: connect/selectOption lines from plan labels
- `attempts` corrupt throws; `unlearn` clears
- `server-run` validators for the two flags
- Real run: `agent --laps 2 --build` on the controls fixture — lap 2 must not
  re-film the same wire pair if lap 1 scored it (unless locked)

## Spec split

This spec is the **search loop + memory + writer plan fields**. A later spec
redesigns `plan.mjs` to choose capabilities by value using real `attempts` and
`capabilities` from production runs.
