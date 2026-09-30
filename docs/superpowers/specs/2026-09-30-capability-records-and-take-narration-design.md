# Capability records and narration from the take — design

Date: 2026-09-30
Status: approved in conversation, awaiting spec review
Follow-up (separate spec, later): planning from capabilities

## Problem

Discovery and narration share one missing fact: **what an action did.**

- `exploreApp` records *screens* — places reached by nav links, tabs and card
  grids. It already probes before and after every navigation press
  (`beforeSig` vs the arrival probe, `core/explore.mjs` ~369–430), but uses the
  comparison only to classify new / duplicate / inert, then discards it. The
  video's structure mirrors the app's navigation, not what the app can do.
- Dialogue is written before capture (`explore → plan → fit → write`) from
  `digestEvidence` of each screen *before* any press. A beat that presses
  "Launch" can only draw on the button's label or tooltip; nothing that happened
  afterwards was ever observed. The cloud prompt forbids invention but supplies
  nothing true to say instead, so lines paraphrase labels.

## Decisions (from the brainstorm)

| Question | Decision |
|---|---|
| Scope | Both discovery and narration, via **capability records** |
| Where payoff effects come from | **Capture** records them; nothing is pressed twice. Explore contributes navigation effects for free |
| Spec boundary | Effects + narration-from-take + capability records here. **Planning from capabilities is a later spec**, designed from real records |
| Nouns and adjectives | **Structural**: a label reads "Verb [modifiers] Noun"; last non-numeric word is the head noun, words between are `modifiers`. No word lists, no NLP dependency. Effects report a changed modifier on a kept noun as a **state** change |
| Rewriting dialogue after the take | **Explicit command** `script --from-take`, writes `beats.json`, **hand edits kept**. `build` never rewrites a profile |

## Data flow

```
tour:     explore ──nav diffs──► capabilities (learned store, section "capabilities")
                                      │ (known payoff effects from earlier takes)
          plan → fit → write ◄────────┘
build:    capture ──► work/timeline.json
                 └──► work/effects.json   (per-beat before/after digest diff)
          degap (re-times effects.json alongside timeline)
script --from-take:  effects.json + timeline.json + beats.json + dialogue.generated.json
                     → rewrites non-hand-edited lines in beats.json
                     → folds effects into capability records
then:     overlay → narrate → render   (no re-capture)
```

`work/effects.json` joins `work/` as a stage contract and carries the same
belongs-to-this-run guards as the rest (see Failures).

## Components

All new modules stay under ~300 LOC. `core/capture.mjs` (352 LOC) gets a hook
of a few lines and nothing else.

### `core/effect.mjs` — pure

`diffDigests(before, after, noise?)` → an **effect**, or `null` when nothing
observable changed:

```js
{
  appeared:    { headings: [], buttons: [], tabs: [], items: [] },
  disappeared: { headings: [], buttons: [], tabs: [], items: [] },
  text:   [],                       // new lede / emptyState / status lines
  url:    { from, to } | null,
  counts: { [label]: 'from→to' },   // e.g. { agents: '2→3' }
  states: { [label]: 'from→to' },   // e.g. { 'Agent 1': 'Idle→Running' }
}
```

**States — the adjective case.** When an item disappears and another appears
in the same kind, sharing at least one word and differing in one contiguous
run of at most two words ("Agent 1 · Idle" → "Agent 1 · Running", "Enable
sync" → "Disable sync"), the pair is one item whose modifier changed:
`states: { 'Agent 1': 'Idle→Running' }`, not an add and a remove. Pairs whose
only difference is digits are `counts` and are matched first. Noise applies to
states exactly as to counts.

Operates on `digestEvidence` output, so every case is testable without a
browser. `noise` is a digest-shaped set of fields to subtract (see Noise).
Empty sub-fields are dropped, for the reason `digestEvidence` gives: a list of
nulls reads to a model as "nothing", not "not observed".

`effectWords(effect)` → the compact word form a writer is prompted with.

### `core/capture-effects.mjs` — capture side

For each **state-changing** beat — `click`, `type` with `submit`,
`selectOption`, and any beat with `awaitResult` — take a digest before and
after through the existing `collectCopy` / probe path, diff with
`diffDigests`, and write to `work/effects.json`:

```js
{ run, video, driver: 'cdp', degapped: false,
  beats: { [beatId]: effect | null | { error } } }
```

Written after every beat, as `timeline.json` is, so a failed capture leaves a
consistent partial file. Non-state-changing beats (`hover`, `scroll`, `hold`,
`goto`, `tabTo`) are not probed: the probe time is dead air, and degap cuts
dead air only where the gaps list says so.

**Noise.** A page that changes by itself (clocks, spinners, "updated 3s ago")
would give every beat an effect. The before-digest is read twice, one settle
interval apart; whatever differs between those two reads is that beat's noise
and is subtracted from its diff. Cost: one extra in-page read per
state-changing beat.

### `core/capability.mjs` — pure

The record shape and its two constructors:

```js
{ id, verb, noun, modifiers, variants, object, where, needs, effect,
  source: 'explore' | 'take',
  evidence: { beatId?, screen, run },
  seen, lastSeen }
```

- `fromNavigation(screen)` — from an explore screen (verb from the control that
  reached it, `where` = the screen it was pressed on, effect = the navigation
  diff explore already computed).
- `fromEffect(beat, effect, screen)` — from a captured effect.
- `parseLabel(label, { press })` splits the control's own label (through
  `bareLabel()`, leading icons stripped) **by position**, because UI labels
  read "Verb [modifiers] Noun":
  - press labels: first word is the `verb`; navigation labels: verb is `open`
    ("Reflective Loop" has no verb in it);
  - pure-number words are dropped ("Agent 3" is about agents);
  - the last remaining word is the head `noun`; words between verb and noun are
    `modifiers`; `object` keeps the original words for display;
  - a one-word press label ("Launch") has a verb and no noun.
  It cannot tell an adjective ("Advanced") from a noun used as a modifier
  ("Agent" in "Agent Swarm"); both play the same role in a label, which is why
  the field is `modifiers`. No vocabulary list, no industry nouns — the rule in
  CLAUDE.md about `VIEW_ONLY` applies here too.
- Merge key `where + verb + noun` (object when there is no noun), so "Launch
  Swarm" and "Launch Agent Swarm" are one capability, while "Export CSV" and
  "Export PDF" stay two. Modifiers seen across sightings accumulate in
  `variants`. A repeat sighting bumps `seen` and replaces `effect` with the
  newer non-null one.

### Learned store

`capabilities` becomes a fifth section of the learned store, projected by
`core/knowledge/records.mjs:recordsFrom` so `retrieve` and the navigator's
`knowledge` see it with no new plumbing. Explore writes navigation capabilities
through the existing `remember` call in `tour-command.mjs:walkApp`;
`script --from-take` writes take capabilities.

`core/analysis.mjs` gains a **Capabilities** section listing the records for
this app — where, verb + noun with its variants, and effect in words — so
`dist/analysis.md` becomes an inventory of the things the app manages, not
only a screen list.

### `core/script/from-take.mjs` — the `--from-take` path

1. Load and cross-check `effects.json`, `timeline.json`, `beats.json` (Failures).
2. **Budgets from the take**: each beat's word budget is computed from its
   *measured* degapped slot in `timeline.json` (`end - start`), through
   `word-budget.mjs`'s rate, instead of from `duration.mjs`'s prediction.
3. Build writer input as `composeScript` does today — plan, per-screen digests,
   flow, help, dialogue memory — **plus `effect` per beat** (as `effectWords`).
4. Call the resolved writer (`resolveWriter`, unchanged registry).
5. Apply through `apply.mjs` in `fromTake` mode, filtered by hand-edit
   protection.
6. `rememberDialogue` as today; fold effects into capability records.
7. Print the next step: `overlay → narrate → render` — no capture needed.

### Writers

- **cloud** — prompt gains an `EFFECT` block per beat and one rule: *a press
  beat's narration says what its effect shows, including a state change
  ("Idle → Running"); when its effect is null, claim no outcome.* Rule 1 ("only what the evidence supports") now has an outcome to
  cite.
- **heuristic** — composes from the effect in the app's own words
  ("Launch adds Agent 3 to the graph.", "Launch turns Agent 1 from Idle to
  Running."); falls back to today's behaviour when
  there is no effect.
- **Null effect on a press** is reported, not narrated around:
  `20-press-2: "Launch" changed nothing cofisample could read on the page — check the take`.

### `core/script/apply.mjs` — `fromTake` mode

In `{ fromTake: true }`, `WRITABLE` narrows to `caption`, `narration`,
`chapter`. **`typeText` is refused**: it was already typed on camera, and a new
one would narrate one query over footage of another. Enforced in the
whitelist, not by convention.

### Hand-edit protection — `profiles/<p>/dialogue.generated.json`

```js
{ [beatId]: { caption: '<hash>', narration: '<hash>', chapter: '<hash>' } }
```

- Short content hashes of what a writer last wrote. Updated whenever **any**
  writer applies lines: `tour --writer`, `script`, `script --from-take`.
- A field is rewritten only if its current text hashes to the stored value;
  otherwise it is kept and listed: `kept 20-to-1-2 caption (hand-edited)`.
- **No sidecar** (every existing profile) ⇒ every line is treated as
  hand-edited; nothing is overwritten without `--overwrite` or
  `--overwrite-beats`.
- Lives with the profile, not in `~/.cofisample`: hand edits belong to the
  profile file, and a profile cloned to another machine must keep its
  protection.

## CLI and web surface

`core/flags.mjs` (the only place flags are declared):

- `script --from-take` — boolean.
- `script --overwrite` — boolean: every beat may be rewritten.
- `script --overwrite-beats IDS` — comma-separated beat ids, each checked
  against `beats.json`; an unknown id is refused. Two flags rather than one
  optional-value flag, because `args.mjs` has no optional-value type and a bare
  `--overwrite` followed by a positional would parse ambiguously.
- `--from-take --dry-run` prints old → new per field with kept / rewritten and
  why, and writes nothing.

`core/server-run.mjs` `OPTIONS`, `script` stage opts gain:

- `from-take` — strict boolean validator.
- `overwrite` — strict boolean validator.
- `overwrite-beats` — `^[a-z0-9][a-z0-9-]*(,[a-z0-9][a-z0-9-]*)*$` (first
  character cannot be `-`); refuses anything else.

The web UI's `script` stage already streams through `runStage`; refusals
arrive as they are.

## Failures

Every one loud, every message names the fix.

| Condition | Behaviour |
|---|---|
| no `work/effects.json` | refuse: "no effects recorded — re-run capture (effects are recorded from this version on)" |
| `run` / `video` disagree with `timeline.json` | refuse: "effects.json is from a different take — re-run capture" |
| effect beat ids ≠ `beats.json` ids | refuse: "beats changed since the take — re-run capture" |
| timeline degapped, effects not | refuse, mirroring `render.sh`'s degapped check |
| probe throws during capture | log `⚠ effect for <id> not recorded: …`, store `{ error }`, **take continues** — a missing effect never costs a take |
| native driver capture | write `{ driver, unsupported: true }`; `--from-take` refuses naming `cdp` as the driver that supports it |
| sidecar unreadable / corrupt | refuse; never fall back to "all generated" |
| `--overwrite-beats` names an unknown beat id | refuse, listing valid ids |

## Testing

TDD, refusals first.

- `core/effect.test.mjs` — identical digests → `null`; count change; URL
  change; appeared/disappeared per kind; noise subtraction removes a ticking
  heading; a state change pairs; digits-only difference stays a count.
- `core/capability.test.mjs` — `fromNavigation`, `fromEffect`, merge by
  `where + verb + noun` with `variants`, `seen` bump, `parseLabel` (emoji and
  icon prefixes, numbers dropped, one-word press, navigation → `open`).
- `core/capture-effects.test.mjs` — which beat actions are probed; `{ error }`
  on probe throw without rethrow; file written after every beat.
- `core/script/from-take.test.mjs` — every Failures row; `typeText` never
  written; hand-edit matrix (no sidecar / match / mismatch / `--overwrite`
  / `--overwrite-beats` / unknown id); null-effect press reported; budgets taken from
  timeline slots.
- `core/script/apply.test.mjs` — `fromTake` whitelist.
- `core/degap.test.mjs` — effects re-timed and marked `degapped`.
- `core/server-run.test.mjs` — all three validators, including `-`-leading values.
- `core/analysis.test.mjs` — Capabilities section, and its "nothing found"
  wording.
- **Real run** via `/run-cofisample` against the bundled demo app: capture →
  `script --from-take --dry-run` → at least one press beat's proposed narration
  names something in its effect; read `dist/poster.jpg`; confirm degapped
  duration did not grow from effect probing.

## Out of scope

- Planning from capabilities (`plan` choosing and ordering capabilities instead
  of the per-screen template) — its own spec, after this has run on real apps.
- Rehearsal presses during explore.
- Effect capture on native drivers (ax, imgui).
- Vision-based effects (screenshot diffs to a model).
- Automatic rewriting inside `build`.
