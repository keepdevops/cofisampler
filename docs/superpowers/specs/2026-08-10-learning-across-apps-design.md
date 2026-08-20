# What cofisample learns from touring an application

**Date:** 2026-08-10
**Status:** approved, not yet implemented

## The problem, from a real session

Touring aigui produced four facts worth keeping:

- pressing the ImGui `Debug` window leaves a state neither Escape nor a
  re-press recovers, so the walk stops there
- `Load Model...`, `Open Project...`, `Save As...` and `Open UML...` call
  `tinyfd_openFileDialog`; the app blocks in a native modal, the bridge goes
  quiet and `raise` times out
- Escape does not close an ImGui menu in that app; re-clicking the menu bar
  item does
- `LLM Chat` and `Properties` share one dock slot

The third is now handled generically in `backTo()`. The fourth is trivia. The
first two are the valuable kind — and cofisample keeps neither. A profile has no
`refuse` key; `--refuse` is a CLI flag, so the operator retypes
`--refuse "Debug"` every run or the tour stops in the same place forever.

The registry at `~/.cofisample/registry.json` is deliberately not the place for
this: "A profile is self-contained, so the registry is pure convenience …
Nothing in the pipeline depends on it."

## The constraint that shapes the design

`core/refusals.mjs` owns the entire refusal list. CLAUDE.md records why: three
copies once existed and drifted, so a `--allow-click` tour pressed "Deploy to
production" while the docs promised it would not. One module is what makes
"cofisample refuses X" a statement about cofisample rather than about one code path.

**A learned refusal is therefore never a new pattern or a new list.** It becomes
an entry in the `refuse` array that `mayOperate(label, refuse)` already accepts,
matched by the existing `refusedByUser`. Learning contributes *data* to a
mechanism that exists; it does not add a mechanism.

Consequence to accept knowingly: `refusedByUser` matches by **substring**, so a
learned `Debug` also holds back `Debug Log`. That is exactly what `--refuse
"Debug"` does today, the store is plain JSON, and an over-broad entry is one
line to delete. Reusing the coarse match is worth more than a second, exact
matcher that would have to be kept in step with the first.

## What counts as a lesson

Only outcomes `exploreImgui` already computes. Nothing new has to be observed.

| Outcome | Signal | Consequence |
|---|---|---|
| `unrecoverable` | `backTo()` returned false — neither Escape nor a re-press restored the screen | counts toward a refusal |
| `blocked` | the probe stalled, or `raise` timed out, after the press | counts toward a refusal — this is the native-modal case |
| `inert` | pressed; nothing appeared, vanished or toggled | **never** a refusal; ranks the control last |

`inert` staying out of the refusal list is load-bearing. `expectsChange` already
carries the same reasoning for `verify: false`: "Run" can start a background job
and change nothing on screen for a second, and that is exactly the beat a hero
video most wants. Refusing inert controls would remove the product from the
video of the product.

## Storage

```
~/.cofisample/learned/<profile-name>.json   per-app
~/.cofisample/learned/_patterns.json        derived, never hand-written
```

Beside `registry.json`, so it follows the user rather than the checkout. Plain
JSON, readable and editable: when cofisample learns something wrong, the fix must
be visible and one line long.

A record holds **evidence, not a verdict**:

```json
{
  "label": "Debug",
  "selector": "imgui:376584597",
  "attempts": 3,
  "outcomes": { "unrecoverable": 3 },
  "streak": { "outcome": "unrecoverable", "count": 3 },
  "lastSeen": "2026-08-10"
}
```

`selector` is evidence for the report only. Matching is by label, because that
is what `refusedByUser` takes and what survives an app being rebuilt.

Corruption is refused loudly rather than silently reset, exactly as
`loadRegistry` does — discarding what cofisample learned because of a stray comma
is worse than refusing to start.

## Writing back

Writes happen automatically at the end of a tour, with no prompt. The guard is
in **when a record becomes a refusal**, not in whether it is written:

- a refusal needs **two consecutive** observations of the same outcome
- **any success clears the streak** — a control that failed once and later
  worked is explorable again
- every write keeps a `.bak`, the undo `script`, `fit` and `PUT /api/beats`
  already leave

Without the two-strike rule the failure mode is concrete: a control that failed
because the app was still loading is refused forever, and every refusal costs a
capability the video was supposed to show.

The tour reports what it learned in the same block it reports skips, so a
refusal that appears is never a surprise:

```
  · learned: "Debug" — 2nd unrecoverable press, refusing it from now on
```

## Cross-app patterns rank; they do not refuse

`_patterns.json` accumulates label-shape → outcome counts across apps:
`/\.\.\.$/` seen in 4 apps, blocked in 4.

**A pattern never refuses a control in an app that has not itself observed that
outcome.** It lowers the control's position in the explore order and annotates
the report. Nothing else.

The asymmetry is the point. A wrong per-app lesson costs one app and is one line
to delete. A wrong cross-app pattern silently degrades every future tour,
including apps where the same label means something harmless — and it degrades
them in the direction this codebase is already biased toward, which is refusing
too much. Ranking captures most of the value: a `...` control explored last
still gets explored, and if it blocks, the per-app rule learns it honestly.

Patterns are derived from the per-app stores on write, never authored. Deleting
`_patterns.json` costs nothing.

## Files

| File | Change |
|---|---|
| `core/learned.mjs` | **new** — pure: merge an observation, decide refuse/rank, derive patterns |
| `core/learned-store.mjs` | **new** — read/write `~/.cofisample/learned/`, `.bak`, loud on corruption |
| `core/driver/imgui-explore.mjs` | emit structured `lessons` alongside `skipped` |
| `core/driver/imgui-surface.mjs` | read the store, seed `opts.refuse`, write lessons back |
| `core/learned.test.mjs` | **new** |

The pure/impure split matches the driver seam already in place:
`imgui-explore.mjs` holds the rules and touches no filesystem;
`imgui-surface.mjs` is the only module that reads or writes. `learned.mjs`
keeps all the judgement and is testable with no app, no browser and no disk —
like `fit.mjs` and `refusals.mjs`.

Seeding happens in `imgui-surface.mjs` rather than in the explorer, so
`exploreImgui` keeps taking its refusals as a plain array and its whole test
suite stays offline.

## Testing

In `core/learned.test.mjs`, over plain objects:

- one `unrecoverable` observation does **not** refuse; two consecutive do
- a success between two failures clears the streak, so the control stays
  explorable — the transient-failure case that justifies the whole rule
- an `inert` control is never refused, however many times it is observed
- a pattern with four apps behind it still does not refuse in a fifth app that
  has not observed the outcome; it only ranks
- a corrupt store throws naming the file, rather than starting from empty and
  silently discarding what was learned
- a learned label reaches `mayOperate` through the `refuse` array — asserting
  that learning adds no second refusal path

The end-to-end check is the one this session already ran by hand: tour aigui,
watch it stop at `Debug`, tour again, and see it explore past it without
`--refuse` being typed.

## Out of scope

- **The browser explorer.** The store is driver-agnostic (it keys on profile
  name and label), and `explore.mjs` should read it eventually, but wiring both
  at once means neither gets verified against a real app.
- **Learning good things.** Only traps are recorded. "This control revealed a
  screen worth filming" is real knowledge and a separate design; recording it
  now would double the store's shape before the simpler half has been used.
- **Sharing stores between machines or users.** The file is local, and app
  labels are the user's own product surface.
