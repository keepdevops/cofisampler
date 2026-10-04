# Films agent: films that improve lap by lap, written by a team of models

**Status:** design, approved in conversation 2026-10-04 — this document is for review
**Scope:** `cofisample agent --films`: a self-improving loop over the films that
`tour --films` scaffolds. Each lap re-cuts, captures, repairs, scores and rewrites
only what still needs it; dialogue is written by a team of models, each script
edited, all of them shown, the best grounded line per beat chosen.

**Context:** sub-project 1 of two agreed on 2026-10-04 ("make the agents
self-improving loops"). Sub-project 2 — Claude-side learning in `.claude/` — is
NOT in this spec. Builds on branch `exploratory-films` (PR #18): `walkTour` /
`cutTour`, the saved walk (`core/walk-file.mjs`), film presets
(`core/films.mjs`) and `filmsCommand`.

## What already exists, and is reused

| Piece | Where | Used for |
|---|---|---|
| Lap loop, adapt-on-stall, plateau | `core/agent-command.mjs`, `core/agent-strategy.mjs` (`adapt`), `core/agent-score.mjs` (`plateaued`) | lap structure, re-walk decisions, "finished" |
| Lap scoring with a breakdown | `scoreLap` — fields incl. `screen`, `newScreen`, `payoff`, `effect`, `dropped`, `captureFailure` (−6), `echo` (−1) | per-film score |
| Best-score baseline | `core/score-record.mjs` (`shouldReplace`, `rememberScore`) | keep each film's best version |
| Capture repair | `core/repair-loop.mjs` | failed beats |
| Learned store | `core/learned-cycle.mjs` | what each lap teaches the next cut |
| Per-line alternatives + ranking | writers emit `alternatives`; `rankBeats` (`core/script/rank.mjs`) scores existing / primary / alternatives, incl. grounding | choosing the best line per beat across the team |
| Wording-only edits | `core/script/apply.mjs` whitelist (caption, narration, chapter, type text) | editor can never change beats or selectors |
| Word budgets | `budgets`, `tightLines` (`core/word-budget.mjs`) | the new `tight` score field |
| Engines | `core/llm/` (compatible, llama-server, ollama, anthropic, openai), `discoverLlms` | the writing team |
| Custom writer objects | `resolveWriter` accepts `{ name, write }` | fake writers in tests |

## Decisions taken

| Question | Decision |
|---|---|
| What is "better" | **Clean capture first** (zero failed beats), **then coverage** for the film's purpose (screens, payoffs, the aimed feature, a complete route), **then dialogue fit** (lines within budget, no repeats, grounded) |
| Bounds | **`--laps` and `--budget`, whichever first**; each lap redoes only what changed |
| Narration | **Variants per film, under a run-wide cap** of model calls |
| Writers | **A team:** several writer models in parallel, an **editor on every script**, a **checker** (code grounding always; a checker model when present). Every script is shown. |
| Shape | **Extend `agent` with `--films`** (approach A of three), in its own module |

## Command

```
cofisample agent --url U --films all \
  --laps 3 --budget 30m \
  --variants 3 --narrations 24 \
  --team writer=local:qwen,writer=local:llama,writer=cloud,editor=cloud,checker=local:qwen
```

`--budget` is a duration: `90s`, `30m`, `1h`. Also `--from-map <file>` (start
from a saved walk) and every `tour` flag.
`agent` without `--films` is unchanged. Flags are declared in `core/flags.mjs`;
any the web UI can send get an `OPTIONS` validator in `core/server-run.mjs`.

## Architecture

New modules (each under 300 lines), `agent-command.mjs` only dispatches:

| Module | Does |
|---|---|
| `core/films-agent.mjs` | the lap loop over films: walk-if-needed → cut → capture → repair → learn → write → score → decide |
| `core/film-state.mjs` | **pure** per-film state machine: lap results in → next action out (`walk`, `cut`, `capture`, `write`, `done`, `blocked`), best-version bookkeeping |
| `core/writing-team.mjs` | roster parsing/discovery; one dialogue pass: writers → editor per script → rank → checker; cap accounting; writer credit |
| `core/scripts-report.mjs` | renders `work/scripts.md` and the run's `<app>.agent.md` |

### One lap, per unfinished film

1. **Walk only when needed.** Lap 1 walks (the `--films` deeper defaults) and saves
   the walk. Later laps re-cut from it. A lap walks again only when a film is
   **starved** — skipped for lack of screens, or its coverage plateaued while the
   walk's `skipped` names targets left for budget — and then with a larger budget,
   chosen by the existing `adapt`.
2. **Re-cut** from the walk with everything learned so far.
3. **Capture** (capture stage only; no render).
4. **Repair** failed beats with `repairLoop`, bounded per film.
5. **Learn:** capture failures and inert presses into the learned store, so the next
   cut avoids them.
6. **Write** (if the film's dialogue is not finished and the cap allows) — see below.
7. **Score** with `scoreLap` plus one new field, **`tight`** (−1 per line over its word
   budget). The breakdown is printed per film per lap.

**Finished:** zero capture failures **and** score plateaued (`plateaued()`) **and**
dialogue finished or frozen. Finished films are not touched again.

### The writing team

**Roster:** `--team role=engine,...` or the profile's `narration.team`; roles are
`writer` (one or more), `editor`, `checker`. Without one: every model engine
`discoverLlms` finds, local first; the first doubles as editor. Cloud engines are
used only when named in the roster or already configured (local-first, per
`CLAUDE.md`). A roster with no model → one heuristic write per film, and the run
says the team needs a model.

**One dialogue pass for a film:**
1. **Writers, in parallel** — each script is a whole script for the same cut. A pass
   makes `--variants` scripts in total, assigned to the writers in turn
   (default: one per writer). With fewer variants than writers, the writers with
   the most credit so far in this run go first; on lap 1, roster order.
2. **Editor on every script** — one call per script: tighten lines to their word
   budgets, rewrite repeats. Wording only (`apply.mjs` whitelist).
3. **Rank, then check** — every edited line from every script into `rankBeats`; the
   code grounding check drops ungrounded lines; a checker model, when present,
   flags unsupported claims and flagged lines fall back to the best grounded
   alternative. The model only flags; code decides.

**Shown:** `films/<film>/work/scripts.md`, one page per film and lap — a table of every
writer's edited line per beat, the chosen one, what the editor and checker changed,
the dialogue score and writer credit. Unedited drafts are kept in
`work/variants.json`, tagged by writer.

**Cap:** `--narrations M` counts **every** model call (writer, editor, checker).
Lap 1 spends one baseline pass per film; after that, passes go to the films whose
dialogue scores worst. At the cap, writing stops, dialogue scores freeze, and the
run says so; capture and coverage keep improving.

**Dialogue finished** for a film: zero `tight`, zero `echo`, all grounded — or no
improvement from variants two laps running.

**Hand edits:** a line a person edited is never replaced, across laps
(`keepHandEdits`, as `tour --films --force` uses).

## Stopping and output

- The run ends when every film is finished, or `--laps` or `--budget` runs out. The
  budget is checked **between** steps; a capture in progress always completes.
- **Best version kept:** a lap that scores a film below its best reverts that film to
  its best cut and script (`shouldReplace`).
- Per lap, one line per film: `hero  lap 2  +31 (+2 screens, −1 tight)  improving · writers: qwen 4, cloud 2`.
- End of run: `profiles/<app>.agent.md` — per film: score history, final status
  (finished / plateaued / out of laps / blocked), narration calls used of the cap,
  writer credit over the run; links to each film's `scripts.md`.
- Scripts, not audio: synthesis stays with `build` / `revoice`.

## Failures

- **A writer fails** (timeout, engine down): logged; that writer sits out the pass.
  **All writers fail:** heuristic fallback for that pass, reported.
- **A film cannot be captured** (app down): `blocked` for the lap, one retry next
  lap, then stopped with the reason. The run exits non-zero if any film ends
  `blocked`.
- **Safety unchanged:** every press passes `mayOperate`; repairs only through
  `repairLoop`; no model output writes a selector; team engines only as configured.

## Testing

- **Unit, no browser and no model:** `film-state` transitions (incl. starved → walk,
  worse lap → revert, blocked → retry → stop); cap accounting across writers,
  editor and checker; writer credit; `scripts.md` rendering; roster parsing and
  discovery fallback; the `tight` score field. The team is tested with fake writer
  objects (`resolveWriter` accepts `{ name, write }`), including a writer that
  throws and one that returns an ungrounded claim.
- **End to end:** an `agent-films` scenario in `run-cofisample/driver.mjs`: two laps
  on `fixtures/origin` with the heuristic writer; asserts lap 2 does not walk,
  does not re-capture finished films, and every film ends finished or plateaued.
- **Behaviour preserved:** `agent` without `--films` and `tour` unchanged — the
  existing agent tests, plus `compare-tours.sh` before/after.

## Out of scope

- Sub-project 2 (Claude-side learning).
- Rendering or voicing films inside the loop.
- Fine-tuning or training models; the team is chosen, not trained.
- New refusal rules, or any widening of what is pressed.
