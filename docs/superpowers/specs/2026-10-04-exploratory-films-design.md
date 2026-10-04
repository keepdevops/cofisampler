# Exploratory films: map an app once, scaffold many kinds of film from it

**Status:** design, approved in conversation 2026-10-04 — this document is for review
**Scope:** an architecture for exploring any supported application deeply into a
reusable **app map**, and scaffolding **six kinds of film** from that map, each with
its own selection, shape, length, aspect and tone.

**Context:** today one `tour` explores *and* plans *one* hero video, and the walk is
sized by that video's `--target`. The product goal is the opposite: exploration that
is smart, deep and agnostic, feeding many films. This spec covers the whole system
and fixes its build order; each numbered step in **Build order** gets its own
implementation plan.

## What was asked, and what is assumed

**Said:** a smart, exploratory system that is agnostic across many types, finds many
different views of an application, and scaffolds film recordings in different tones
for different kinds of film.

**Decided in conversation:**

| Question | Decision |
|---|---|
| Film types | **Hero, walkthrough, feature spotlight, social short, how-to clip, pitch** |
| Application types | **Own web apps, public sites, macOS (`ax`), ImGui (`imgui`), non-English apps**; **mobile** and **CLI** as new drivers later |
| What "smart" rests on | **Layers:** structure finds and safely operates everything; a model, when available (local first), ranks, groups and labels. Refusals stay in code. |
| What a run produces | **All six films scaffolded automatically**, each re-aimable at a different feature or flow from the map |
| Tones | **One tone per film by default; tone variants on request**, sharing one recording plan |
| Architecture | **Map first, then films** (approach A of three) |

**Assumed:**
- "Views" means distinct screens, states and paths through the application.
- One exploration should feed every film; films never re-explore.
- Success: point it at a supported application → a map of what the application can
  do → six ready-to-record films, each a different kind, none of them invented.

## Principles carried from the existing codebase

- **The engine knows nothing app-specific.** Film types and exploration read
  structure and the map; nothing in `core/` names an application.
- **Stages hand off through files,** and every consumer checks that what it found
  belongs to this run.
- **The model proposes; code disposes.** `core/refusals.mjs` decides what may be
  pressed, on every path, whatever a model suggests.
- **Nothing invents a selector.** A film that cannot be filled from the map is
  skipped with a named reason.
- **Files stay near 300 lines** (the global rule); new modules are split by
  responsibility from the start.

## Architecture

```
explore ──► profiles/<app>/map.json  (+ map.md)
                 │
films ──────────►├─► films/hero/          profile.mjs + beats.json   (a normal profile)
                 ├─► films/walkthrough/
                 ├─► films/spotlight/
                 ├─► films/social/
                 ├─► films/howto/
                 └─► films/pitch/  (+ films/pitch-<tone>/ for variants)
                                       │
                         doctor / build / revoice  — unchanged, per film
```

`tour` keeps working exactly as today. `explore` and `films` are new commands; each
film directory is an ordinary profile, so the existing pipeline needs no new modes.

`profiles/<app>/` is an **app directory**, not a profile: it holds `map.json`,
`map.md` and `films/`. If it already holds a `tour` profile (`profile.mjs`), `explore`
refuses and names `--name` as the way out, rather than mixing the two layouts. Each
film is registered in the app registry as its own profile, named `<app>-<film>`
(e.g. `ledgerly-howto`), so `apps`, the web UI and `--profile` find it as today.

### 1. The app map — `profiles/<app>/map.json`

| Section | Holds |
|---|---|
| `app` | name, kind (`own-app` / `third-party`), driver block, start point, detected language, explored-at, budget used, a **content hash** |
| `screens[]` | stable id (from the screen fingerprint), name, URL, **route** `{ from, steps }` (the replay route introduced in `7a1e436` / `15702aa`), full control descriptors, content digest, effect versus its parent, depth, flags: work surface, form, list/grid, search, node editor |
| `edges[]` | screen → screen via a control, with outcome: `new` / `inert` / `seen` / `blocked` / `refused` (+ reason) |
| `flows[]` | multi-step journeys found structurally: wizard corridor, open → fill → save, launch → await → result, search → results → item |
| `groups[]` | sibling sets (picker cards, listing grids, tab strips) recorded as one group, so a film can choose a member |
| `features[]` | screens + flows grouped into named features with a one-line purpose and an importance score. **Model layer;** without a model, each top-level navigation destination is a feature, named by its label, and importance is structural: observed effect of its presses, work surfaces and flows it contains, then navigation order |
| `notExplored[]` | everything left out, with the reason: budget, refused, unreachable, needs login |

`map.md` is the readable report: a superset of today's `dist/analysis.md`, adding
features, flows and coverage.

### 2. Exploration that fills the map

Built on the current explorer (`explore*.mjs`), through the existing driver seam
(`probe`, `act`, `record`, `surface().exploreLive`):

1. **Its own budget** — screens and wall-clock, independent of any film length.
2. **Every sibling visited,** recorded as a `group` (today: one picker card, one
   listing per grid).
3. **Payoff controls followed as destinations** in map mode (today: pressed but not
   followed unless `--explore-all-cards`).
4. **Typing to explore:** search and filter fields get sample queries so result views
   are mapped. On a third-party site only where the view-only rules already permit
   the field.
5. **A finer screen fingerprint** that separates tab panels with similar layout
   (today's thirdparty fixture records "Facts" / "Schools" as "changed nothing").
6. **Language-agnostic signals first:** roles, ARIA state (`aria-selected`,
   `aria-expanded`), form structure, position and grouping. The English vocabularies
   (`ADVANCE`, `VIEW_ONLY`, the refusal verbs) become tie-breakers. Refusals for
   non-English apps need their own decision in step 6's plan; structure alone must
   never *widen* what is pressed.
7. **Model layer, optional:** per-screen purpose and naming, feature grouping and
   importance — local engine first, through `core/llm/` as every model call already
   is. Every model decision is logged into the map.

### 3. Film types — `core/films/`

The repo's seam pattern: `index.mjs` registry plus one module per type, each
exporting `name`, `defaults`, and `select(map, aim)` → an ordered list of screens and
flows, or a named refusal.

| Film | `select` takes | Shape | Length | Aspect | Tone |
|---|---|---|---|---|---|
| hero | top 3–4 features by importance, each one's strongest moment | title → moments → outro | 45–60s | 16:9 | punchy |
| walkthrough | every feature in navigation order, each with its main flow | one chapter per feature | 2–5 min | 16:9 | dry |
| spotlight | one feature (default most important; `aim` re-targets) in depth | intro → depth → result | 30–60s | 16:9 | benefit |
| social | the 2–3 strongest moments | hook → moments, captions first | 15–30s | 9:16 | punchy |
| howto | one flow (default most important; `aim` re-targets), every step, typing visible | steps in order, instructional lines | 20–90s | 16:9 | dry |
| pitch | the app's own problem statement (help / landing copy), then features as solutions | problem → solutions → result | 1–2 min | 16:9 | problem |

"Strongest moment" is defined structurally first — a press with an observed effect,
a launch → result flow, a connection — and refined by model importance when present.

### 4. Tone as delivery, and variants

Tone grows from a writing brief (`core/script/tones.mjs`) into a **delivery** block:
brief + pacing (`maxHold`, `settle`, `typeDelay`) + caption density + voice and rate.
A film type sets defaults; a tone adjusts them.

`--variants <film>` scaffolds sibling films (`films/pitch-dry/`, …) with an
**identical recording plan** (same capture beats) and different dialogue and
delivery. A variant therefore needs one capture shared with its siblings and a
re-voice, not a re-shoot.

### 5. Commands

| Command | Does |
|---|---|
| `cofisample explore --url U [--driver …] [--third-party] [--budget N]` | writes `map.json` + `map.md` into the app directory |
| `cofisample films --app A [--only hero,howto] [--variants pitch]` | scaffolds films from the map and registers each one |
| `cofisample films --app A --aim spotlight=<feature>` / `--aim howto=<flow>` | re-aims one film; previous kept as `.bak`; hand-edited dialogue protected exactly as `script --from-take` protects it (`dialogue.generated.json` hashes) |
| `cofisample tour …` | unchanged |

Flags are added to `core/flags.mjs` only (the single source of truth); any option the
web UI can send gets a validator in `core/server-run.mjs` `OPTIONS`.

### 6. Web UI (later step)

A map view (features, flows, screens, coverage) and one card per film with a re-aim
picker. CLI first; the UI reads the same files.

## Safety and error handling

- Each film records the map's content hash. `doctor` warns when the map changed after
  the film was made; `films` refuses a map whose app or driver does not match.
- Films replay routes from the map, so capture reaches each screen the way the
  explorer did (`stepsFrom` + steps).
- A film type that cannot be filled is skipped and named — e.g. "howto: the map has
  no multi-step flow", "pitch: the app states no problem in its own copy".
- No model available → structural map, and the map says so.
- Every press, in exploration and in films, passes `mayOperate`; third-party mode
  keeps its allowlist. Exploration's deeper reach (typing, payoff controls) never
  bypasses it.

## Testing

- **Unit, no browser:** map building from walk results; each film's `select` against
  fixture maps (including the refusal cases); film definitions; delivery merging.
- **Fixtures:** the sites built during this session (deep-link wizard, tab site,
  link-then-click "origin" site) become committed fixtures under
  `.claude/skills/run-cofisample/fixtures/`, alongside the existing tabs, controls,
  thirdparty, listing and help pages.
- **End to end:** a `films` scenario in `run-cofisample/driver.mjs` — explore a
  fixture, scaffold all films, `capture` each, assert no failed beats.
- **Behaviour-preserving changes** to existing code paths are verified with
  before/after output comparisons (planTour results; full tours in an empty `HOME`),
  as used for this session's splits.

## Build order

Each step gets its own implementation plan.

1. **Map + deeper exploration** (web drivers): `map.json`, `map.md`, items 1–5 and 7
   of §2.
2. **Film types + `films` command:** hero, walkthrough, spotlight, howto, pitch.
3. **Social short:** 9:16 render with a crop that follows each beat's target rect;
   captions-first layout.
4. **Tone as delivery + variants.**
5. **Web UI:** map view, film cards, re-aim.
6. **Language-agnostic signals** (§2 item 6), including the refusal decision for
   non-English apps.
7. **Mobile driver** (simulator / emulator) behind the existing driver seam.
8. **CLI driver** behind the same seam.

## Out of scope

- Windows and Linux desktop drivers (not requested).
- Defeating bot detection, logins on third-party sites, or any widening of the
  refusal list.
- Automatic rendering of every film without review (decided: scaffold, then review).
- Changing `tour`'s behaviour.
