# Exploratory films: walk once, cut many films

**Status:** design, minimal version approved in conversation 2026-10-04 — this document is for review
**Scope:** one tour that walks an application once and scaffolds several kinds of
film from that walk, each with its own selection, length, pacing and tone, by
reusing the existing pipeline. Target: about 250 lines of new code.

**Context:** today `tour` walks *and* plans *one* hero video, and the walk is sized by
that video's `--target`. The goal is a smart, deep, agnostic exploration feeding
many films. An earlier draft of this spec designed a new map format, two new
commands and an eight-step build; this version gets the same core outcome from what
already exists, and lists everything it defers.

## Decisions taken

| Question | Decision |
|---|---|
| Film types | **hero, walkthrough, spotlight, social, howto, pitch** |
| Application types | Whatever `tour` drives today (web, third-party web, `ax`, `imgui`); new drivers deferred |
| Smart | Structure first, as today; `--llm-explore` remains the model layer |
| What a run produces | All requested films scaffolded from one walk; any film re-aimable from the saved walk |
| Tones | One tone per film preset; variants deferred |
| Shape of the change | **A flag on `tour`, not new commands; a film type is a preset** |

## How it works

```
tour --url U --films hero,howto,pitch
        │
        ├── walk  (walkApp, once, deeper defaults) ──► profiles/<app>.map.json
        │
        └── cut × N  (plan → fit → write, per preset) ──► profiles/<app>-hero/
                                                          profiles/<app>-howto/
                                                          profiles/<app>-pitch/

tour --from-map profiles/<app>.map.json --films spotlight --aim Reports   (no walk)
```

Each film directory is an ordinary profile — `doctor`, `build`, `revoice`, `script`
work on it unchanged, and it is registered in the app registry as `<app>-<film>`.
`tour` without `--films` behaves exactly as today.

### 1. The map is the walk, saved

`walkApp` already returns everything a film needs: `screens` (name, kind, url, route
`steps` + `stepsFrom`, probe, digest, effect, `from`), `skipped`, `tail`, `lessons`,
`help`. `--films` writes that object as JSON to `profiles/<app>.map.json`, with
`{ version: 1, app, url, driver, kind, exploredAt }` alongside; `--from-map` reads it
back instead of walking.

One addition: screens found by the deeper walk (`followForward`) get `from: base.name`,
as breadth screens already do, so a screen's parent is always known.

No `edges`, `groups`, `flows` or `features` sections: a screen's `steps` is its flow
and `from` is the tree.

### 2. Deeper walk, mostly from existing flags

When `--films` is given, the walk defaults to `deep`, `--explore-all-cards`, and
`--max-screens 40` (each still overridable). One new switch visits **every** picker
sibling instead of one (`skipSiblingPicker` off), because a spotlight or how-to may be
aimed at any of them. Nothing else in exploration changes.

### 3. Split `tourCommand` into walk and cut

`tourCommand` today is walk (`walkApp`) followed by cut (`planTour` → `fitToTarget` /
`resolveExclusions` → `composeScript` → `analysisMarkdown`). The cut becomes its own
exported function, `cutTour(walk, preset, flags)`, called once by plain `tour` (as now)
and once per film by `--films`. Behaviour of plain `tour` is verified unchanged with a
before/after output comparison.

### 4. Film presets — `core/films.mjs`

One module, one table, plus two selectors. A preset sets knobs that already exist:

| Film | Screens | `target` | Tone | Press | Pacing |
|---|---|---|---|---|---|
| hero | all | 50s | punchy | yes | default |
| walkthrough | all | none (no cut) | dry | yes | `maxHold` higher |
| pitch | all | 90s | problem | yes | default |
| social | all | 20s | punchy | yes | default |
| spotlight | one top-level screen and its descendants (`from` chain) | 45s | benefit | yes | default |
| howto | one screen and the screens on its `steps` route | none | dry | yes | `maxHold` higher |

- **spotlight** default aim: the top-level screen with the most descendants; `--aim`
  matches a screen name. **howto** default aim: the screen with the longest `steps`
  route; `--aim` matches a screen name.
- A film that cannot be filled is **skipped and named** — e.g. "howto: no screen in
  this walk is reached by more than one click" — never padded.
- **Tone needs a model writer** (`tour` refuses `--tone` with the heuristic writer).
  A preset's tone is applied only when `--writer` names a model; otherwise the film is
  written by the heuristic writer and its notes say the tone was not applied. Presets
  never throw for this.
- **social** is a 16:9 short in this version (see Deferred).

### 5. CLI

- `tour --films <list>`: walk once, write the map, cut each film, scaffold
  `profiles/<app>-<film>/`, register each. `--films all` means all six.
- `tour --from-map <file> --films <list> [--aim <screen>]`: cut from a saved walk; no
  browser. Re-cutting a film keeps the previous `beats.json` as `.bak`, and dialogue a
  person edited is protected the same way `script --from-take` protects it.
- Flags are added in `core/flags.mjs` only; any the web UI can send get a validator in
  `core/server-run.mjs` `OPTIONS`.

## Safety

- Every press in the walk still passes `mayOperate`; the deeper defaults do not touch
  the refusal list or third-party mode.
- Films replay the walk's routes (`steps` + `stepsFrom`), so capture reaches screens
  the way the walk did.
- `--from-map` refuses a file whose `version` it does not know, or whose driver
  differs from the one requested.

## Testing

- **Unit, no browser:** each preset's selection against a hand-built walk (including
  the "cannot be filled" cases); map save/load round trip; `--from-map` refusals.
- **Before/after comparison:** plain `tour` output (log, `beats.json`, `analysis.md`) on
  the fixture sites, in an empty `HOME`, identical before and after the walk/cut split.
- **End to end:** a `films` scenario in `run-cofisample/driver.mjs` — `tour --films all`
  on a fixture, then `capture` each film, asserting no failed beats. The fixture sites
  built during this session (deep-link wizard, tab site, link-then-click site) are
  committed under `.claude/skills/run-cofisample/fixtures/` for it.

## Prerequisite

`core/tour-command.mjs` holds uncommitted `--tone` work (the tone guard and passing
`tone` to the writer). The walk/cut split edits the same function, so that work is
committed first.

## Deferred (each can be added later on top of the saved walk)

- **Model-named features** — spotlight and howto aim by screen name, not by an
  understood feature.
- **Vertical 9:16 social** with an action-following crop, captions-first layout.
- **Tone as delivery** (pacing, caption density, voice per tone) and **tone variants**
  — today a variant is `script --tone X` on a copied film.
- **Typing to explore**, a **finer screen fingerprint**, **language-agnostic** signals.
- **Web UI** map view and re-aim; **map-hash** staleness checks.
- **Mobile** and **CLI** drivers.

## Size

| Piece | Lines (approx.) |
|---|---|
| `core/films.mjs` (presets + spotlight/howto selectors) | 140 |
| walk/cut split in `core/tour-command.mjs` | 40 changed |
| map save/load | 30 |
| `--films` / `--from-map` / `--aim` loop in `cli.mjs` + `core/flags.mjs` | 40 |
| `from` on deeper screens, sibling switch | 5 |
