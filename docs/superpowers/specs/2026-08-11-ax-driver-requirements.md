# AX driver — requirements, with the trade-off behind each

**Date:** 2026-08-11
**Status:** proposed
**Companion to** `2026-08-11-ax-driver-design.md`. The design says what is built;
this says what it must satisfy, and what each choice costs.

Requirements are **MUST** (a slice is not done without it) or **SHOULD** (drop it
under pressure and say so). Each is written to be checkable by a test or a
command, because a requirement nobody can fail is decoration.

---

## D1 — Rename the six toolkit-agnostic modules

**R1.1 (MUST)** `npm test` passes with **no test file edited**.
**R1.2 (MUST)** No file under `core/driver/` named `imgui-*` is imported by
`ax*.mjs`.
**R1.3 (MUST)** `imgui.mjs` and `imgui-surface.mjs` keep their names.
**R1.4 (SHOULD)** CLAUDE.md and `docs/` references updated in the same commit.

| Pros | Cons |
|---|---|
| Names stop lying; a reader can tell shared from ImGui-specific | A wide diff across `core/driver/`, `cli.mjs`, `doctor.mjs`, `tour-command.mjs` |
| The AX driver imports honestly instead of via an ImGui-named module | `git blame` noise on six files with dense, valuable comments |
| Forces the question "is this really shared?" before slice 2 depends on it | Conflicts with any in-flight branch touching those files |
| R1.1 makes it self-verifying — behaviour cannot change silently | Pure cost if the AX driver is later abandoned |

**Alternative considered:** leave the names and let `ax.mjs` import `imgui-record.mjs`.
Zero risk, and it converts a one-off rename into a permanent daily confusion
for every future reader. Rejected.

**Verdict:** do it, first, alone, with R1.1 as the gate.

---

## D2 — The `kind: 'browser' | 'native'` capability flag

**R2.1 (MUST)** No module outside `core/driver/` compares a driver name to a
string literal. A test asserts this by grepping the tree, in the spirit of the
existing test that every `server-run.mjs` option has a validator.
**R2.2 (MUST)** Each driver declares `kind`.
**R2.3 (MUST)** Adding a driver requires no edit outside `core/driver/` and
`flags.mjs`'s help text.

| Pros | Cons |
|---|---|
| Eight call sites stop encoding "native" as "imgui" | A second axis to keep true alongside `name` |
| A fourth driver costs nothing; missing a site today is silent | `kind` is a guess about the future — a remote/VM driver may fit neither value |
| R2.1 is enforceable by test, so the drift cannot come back | Slightly indirect: `kind === 'native'` reads less obviously than a name |

**Alternative considered:** finer capability flags (`hasUrl`, `drawsOwnCursor`,
`needsRaise`) instead of one coarse `kind`. More honest, and speculative — three
of them would have exactly one consumer each today. Start with `kind`; split it
when a driver actually disagrees with it.

**Verdict:** one flag now. Note in the code that it is a coarse stand-in.

---

## D3 — Selector identity

**R3.1 (MUST)** A returned selector resolves to **exactly one** node in the tree
it came from, proven by re-resolution, not assumed.
**R3.2 (MUST)** A control with no unique selector is dropped **and reported in
`skipped`** with the reason.
**R3.3 (MUST)** No strategy uses `role + title` alone.
**R3.4 (MUST)** Selectors survive a round trip through `beats.json` — they are
strings, never live `AXUIElement` handles.
**R3.5 (SHOULD)** A beat records both the selector and the label it was anchored
to, so a re-anchor at capture time can be verified rather than guessed.

| Pros | Cons |
|---|---|
| `AXIdentifier` is stable across launches and app rebuilds | Absent in 18% of Finder's tree and whole subtrees have none |
| Positional paths always exist, so there is always a fallback | Positional paths break on any tree reshuffle — a dynamic list invalidates every path after the insertion point |
| R3.1 is the exact check that caught the React Flow collapse | Re-resolution costs a second pass over the tree per probe |
| R3.2 keeps failures visible instead of producing a thin video | Some apps will drop many controls and look worse than they are |

**The risk R3.5 addresses.** A positional path is *precise but not stable*, and a
label is *stable but not unique*. Storing only the path means a shifted tree
silently clicks the neighbour — which films as a successful press of the wrong
control, the worst failure mode this codebase has. Storing both lets `act()`
assert the resolved node still carries the expected label and re-search the
subtree by label when it does not.

**Alternative considered:** hold live `AXUIElement` references for the session.
Fastest and genuinely unique — and unserialisable, so `beats.json` could not
name a control and no profile would survive a restart. Rejected outright.

**Verdict:** `AXIdentifier` → positional path, both proven unique, both stored
with the label as a check. R3.5 is promoted to MUST if the fixture app shows any
path instability.

---

## D4 — Presses are synthetic clicks, not `AXPress`

**R4.1 (MUST)** Every press moves the real cursor and clicks at the AX frame.
**R4.2 (MUST)** The target window is raised before **every** press, not the first.
**R4.3 (MUST)** A control not currently visible is scrolled into view before the
click, via `AXScrollToVisible`, or the beat fails naming that reason.
**R4.4 (SHOULD)** `AXPress` is available per beat as `press: 'ax'`, and using it
is recorded in the timeline.

| Pros | Cons |
|---|---|
| The video shows a pointer travelling and a control highlighting — the product | Needs Accessibility *and* Screen Recording; without either, presses are silently dropped |
| Identical to the ImGui path, so `native-act.mjs` serves both | Fails on obscured, clipped or scrolled-out controls, which `AXPress` would not |
| Coordinates are checkable against the recorded frame afterwards | Loses to focus-stealing: a notification mid-press eats the click |
| `AXPress` stays as an escape hatch without becoming the default | R4.3 is new machinery the ImGui path never needed |

**R4.3 is the new finding.** ImGui draws only what is on screen, so an offscreen
control simply is not in the payload. AX reports the **entire tree**, including
rows scrolled out of a table and controls behind a collapsed disclosure. Clicking
their reported frame clicks whatever is at those coordinates now — a different
control, filmed as success. So visibility must be established, not assumed, and
`AXScrollToVisible` is the affordance for it.

This is the container-filter rules and the identity check meeting a third time:
**AX's generosity is the hazard.** ImGui's payload was implicitly filtered by
being a frame; AX's is not filtered at all.

**Verdict:** clicks, with R4.3 treated as a first-class requirement rather than
a refinement.

---

## D5 — Targeting by bundle id

**R5.1 (MUST)** `available(config)` is true only when a target is configured;
never "is the app running".
**R5.2 (MUST)** A configured target that is not running fails at `probe` with a
sentence naming the app and how to start it.
**R5.3 (MUST)** `pid` overrides `bundleId` when both are given, and says so.
**R5.4 (SHOULD)** Two running instances of one bundle id is an error, not a
coin-flip — mirroring `pidFromLsof`'s refusal to guess between two listeners.

| Pros | Cons |
|---|---|
| Stable across launches, unlike a pid | Not every app has one (unbundled binaries, `swiftc` output — including our own fixture app) |
| R5.1 stops `auto` wandering onto AX and filming the wrong app | Bundle ids are invisible to most users; `osascript`/`lsof` needed to find one |
| R5.4 prevents the silent worst case — filming the wrong instance | Extra failure mode for people who legitimately run two copies |

**Note:** the fixture app in D9 is a bare `swiftc` binary with no bundle, which
means R5.3's `pid` path is exercised by our own test suite rather than being a
rarely-trodden branch. That is a small piece of luck worth keeping.

**Verdict:** bundle id primary, pid override, refuse ambiguity.

---

## D6 — Modal detection: throw, do not dismiss

**R6.1 (MUST)** Frontmost-app identity is checked before every beat and inside
every `waitFor` poll.

> **Corrected 2026-08-11 during Task 3, by measurement.** This spec and the
> design doc both specified `AXUIElementCreateSystemWide` +
> `kAXFocusedApplicationAttribute`. On macOS 26 that call returns
> `kAXErrorAttributeUnsupported` (-25204): the system-wide element does not
> answer the attribute at all. It reported pid 0 for every call — so it would
> have declared "nothing has focus" during the exact freeze it exists to detect,
> which is worse than not having the check. The shim uses
> `NSWorkspace.shared.frontmostApplication` instead: same question, no
> Accessibility grant needed, cannot fail that way. The focused window's title
> still comes from AX scoped to that pid, since there is no other source.
**R6.2 (MUST)** The check costs one cheap shim call, never a tree walk.
**R6.3 (MUST)** Focus held by another pid throws, naming the app and window.
**R6.4 (MUST)** The failure is recorded as `blocked-modal`, distinct from `inert`.
**R6.5 (MUST)** Slice 3 never dismisses anything.

| Pros | Cons |
|---|---|
| Turns an invisible freeze into an attributable failure | The take still fails — the operator restarts the run |
| Feeds `learned.mjs`, which then refuses the opener after two occurrences | Two wasted tours before cofisample avoids it |
| No button is pressed in a window cofisample has not proven it identifies | Slower than auto-dismissing, which would rescue the run immediately |
| Cheap enough to run on every beat | A legitimate focus change (the operator clicks away) fails the run |

**The last con is real.** cofisample films what is on screen, so an operator
alt-tabbing mid-capture has already ruined the take — failing loudly is the
correct response and matches `raise`'s existing "click the app once and run
again". Worth stating in the error text so it does not read as a cofisample bug.

**Alternative considered:** dismiss automatically and carry on. Rescues the take,
and — if dismissal means *pressing* something — presses a button in an
unidentified window, the exact thing the refusal list exists to prevent.
Deferred to D8, which resolves it the cheap way: Escape, which presses no
control at all.

**Verdict:** detect and throw. Recovery is a later, narrower capability.

---

## D7 — Freeze detection: bridge `frame` counter

**R7.1 (MUST)** A frozen counter is only consulted where freshness is demanded —
after a press that `expectsChange()`, and during `waitFor`.
**R7.2 (MUST)** A bridge without the field warns once and still works.
**R7.3 (MUST)** Frozen counter **and** stolen focus is conclusive; frozen counter
alone warns.
**R7.4 (MUST)** A `blocked-frozen` observation **ends the walk**, so no false
`inert` evidence is recorded for the controls after it.

| Pros | Cons |
|---|---|
| Catches any render-loop freeze, not only focus-stealing ones | Spans two repositories; needs an aigui rebuild to take effect |
| Distinguishes "did nothing" from "could not run" for the first time | A power-saving app that redraws on events has a legitimately idle counter — hence R7.1 |
| R7.4 fixes the false-evidence cascade by *not recording*, which is cheap | Back-compat means two code paths for a while |
| The check is pure over `{frameBefore, frameAfter, focusPid}` and unit-testable | The `frame` field is one more thing every vendored bridge must carry |

**Alternative worth taking seriously: AX-only detection, no C++ change.** The
modal watcher (D6) already catches the observed case — tinyfd steals focus — with
zero changes to aigui and no back-compat burden. The frame counter's extra
coverage is a freeze that does *not* steal focus, which nobody has yet observed.

| | AX-only | + frame counter |
|---|---|---|
| Fixes the known tinyfd wall | yes | yes |
| Repos touched | 1 | 2 |
| Catches a non-focus-stealing hang | no | yes |
| Distinguishes `blocked-frozen` from `blocked-modal` | no | yes |
| Needs every vendored bridge upgraded | no | yes |

**Verdict:** ship D6 alone first and let it prove itself. Add the counter in the
same slice **only if** slice 3's observation shows `/widgets` answering stale —
if the bridge turns out to genuinely go quiet, a timeout already catches it and
the C++ change buys much less. This makes slice 3's first task a measurement, not
a build.

---

## D8 — Recovery: Escape, deliberately

An earlier draft of this section specified hunting the AX-declared cancel
affordance (`AXCancelButton` subrole / `kAXCancelAction`) and pressing it. That
is **cut**, for a reason worth recording: it was the one requirement in this
design resting on an assumption nobody measured. Every other decision here is
backed by the spike — the chrome-only aigui tree, Finder's radio group, 82%
identifier coverage, `tinyfd` reaching the panel through `popen(osascript)`.
Whether a real dialog *declares* a cancel affordance was never checked, and the
motivating case is an AppleScript-driven panel owned by `osascript`, which may
well not declare one. Building a mechanism for a case it might not cover, in a
design whose credibility comes from having measured the others, is the wrong
trade.

What the cut version conflated is worth separating:

- **rescue the beat** — film the dialog and carry on. Low value: "Load Model… →
  dialog → Cancel" demonstrates nothing about the product and reads as a mistake
  in the cut.
- **rescue the tour** — keep walking past a control that would otherwise end the
  walk. `unrecoverable` does `return false`, so a tour dying at menu item 3 of 12
  loses nine screens. Real value.

**And rescuing the tour needs no new pressing capability.** The surface contract
is already `{probe, press, escape}`, and `escape()` is `osascript … key code 53`
sent to **whatever is frontmost** — during a tinyfd freeze, that is the dialog.
Escape cancels a macOS file panel, `osascript` returns, `popen` returns, the app
resumes. The mechanism exists; nothing ever reaches it, because the freeze is
recorded as `inert` and `backTo` then succeeds trivially (Defects 1 and 2).

**R8.1 (MUST)** On `blocked-modal`, send Escape via the existing `escape()`,
re-probe, and record whether the id-set returned to its prior value.
**R8.2 (MUST)** At most one Escape attempt per beat.
**R8.3 (MUST)** A modal still present after Escape is `unrecoverable`, and the
walk ends. No second attempt, and no other key or click.
**R8.4 (MUST)** Both outcomes are recorded as observations — `recovered-escape`
and `unrecoverable` — so how often Escape works becomes data rather than opinion.
**R8.5 (MUST NOT)** Press any control inside a dialog. No cancel-button hunt, no
label matching, nothing.

| Pros | Cons |
|---|---|
| Uses machinery that already exists and is already trusted elsewhere (`backTo`) | Only covers dialogs Escape closes |
| Presses no control in a window cofisample has not identified — R8.5 is absolute | A dialog Escape ignores still ends the tour |
| The tour keeps its remaining screens instead of dying at the first modal | Escape goes to the frontmost app, whatever that is — if focus moved somewhere unexpected, it lands there |
| R8.4 turns the cut requirement into a measurement | Nothing rescues the *beat*, only the walk |

**The follow-up this enables.** R8.4 answers the question the cut version assumed:
*how often does Escape fail to clear a modal?* If never, the cancel-affordance
path was never needed. If sometimes, we will have a dumped tree of a dialog that
resisted, and can see whether it declares one — which is the measurement that
should have preceded the original spec. Revisit only then.

**Verdict:** Escape-based recovery, in slice 4, on by default because it presses
nothing new. The cancel-affordance path is a conditional follow-up gated on
R8.4's data.

---

## D9 — Cross-app shapes from AX roles

**R9.1 (MUST)** Patterns affect **ranking only**, never refusal. Unchanged.
**R9.2 (MUST)** A shape records the **driver kind** that produced it.
**R9.3 (MUST)** `PATTERN_MIN_APPS` counts apps **of the same kind**.
**R9.4 (MUST)** A shape is derived from an OS-level role, never from app text
beyond the existing ellipsis heuristic.

| Pros | Cons |
|---|---|
| Roles are a real ontology — `AXMenuItem` means the same everywhere | Only Cocoa apps produce them; ImGui and browser tours produce none |
| Generalisation stops resting on one text heuristic | The store now holds two vocabularies that must not mix |
| R9.1 preserves the invariant `rankOf` argues for | More features means more ways to learn a wrong pattern |

**R9.2 and R9.3 are the new finding, and without them the feature is a bug.**
`derivePatterns` promotes a shape once it has trapped in `PATTERN_MIN_APPS` (2)
applications. With AX roles added, one Cocoa app and one browser app could
together promote a shape neither vocabulary shares — a pattern derived from two
populations that have nothing in common, then applied to both. Provenance is not
bookkeeping here; it is what keeps the 2-app gate meaningful.

**Verdict:** proceed, with provenance as a MUST.

---

## D10 — An exit from the absorbing state

**R10.1 (MUST)** A refusal records the app fingerprint it was learned under.
**R10.2 (MUST)** A materially changed fingerprint **demotes** refusals to
rank-2, never deletes them.
**R10.3 (MUST)** At most one probation retry per tour.
**R10.4 (MUST)** Probation retries run **last in the walk**.
**R10.5 (MUST)** The report names what was retried and what happened.

| Pros | Cons |
|---|---|
| Breaks the permanent blindness two transient failures cause today | Re-presses something already known to trap |
| Fingerprint reuses machinery that exists rather than inventing decay | Fingerprint change is a proxy — a control can start working with no app change |
| R10.4 bounds the damage: a bad retry ends a tour that already collected everything | A tour ending early still loses its closing beats |
| R10.5 keeps the store's "wrong lesson you can find" property | More state per record |

**R10.4 is the load-bearing one.** A probation retry is by definition a press of
something that trapped. Run in walk order it can end the tour halfway; run last,
the worst case is a tour that collected every screen and then stopped. Same risk,
a fraction of the cost.

**Alternative considered:** pure time decay ("refusals expire after 30 days").
Simpler, needs no fingerprint, and guarantees a retry on a schedule unrelated to
whether anything changed — so it re-walks into genuine traps forever. Fingerprint
plus a bounded probation is strictly better targeted.

**Verdict:** fingerprint demotion, one probation per tour, taken last.

---

## D11 — The SwiftUI fixture app

**R11.1 (MUST)** Contains one control per branch of the role table.
**R11.2 (MUST)** Built on demand into `~/.cofisample/bin`, mtime-compared, exactly
as the shim is.
**R11.3 (MUST)** The smoke driver asserts a press **changed the app**, not that a
click was dispatched.
**R11.4 (MUST NOT)** Run under `npm test`.

| Pros | Cons |
|---|---|
| The only way to prove a synthetic click at an AX frame operates a control | Opens a real window; cannot run headless, so not in CI |
| No new dependency — `swiftc` is already required for the shim | One more artefact to keep in step with the role table |
| Avoids the alternative: clicking things in the operator's real Finder | First run pays a compile |
| Exercises the no-bundle-id path (D5) for free | Proves AX works on *our* app, which is the easiest possible case |

**The last con is the honest limit.** A fixture we wrote will have a clean tree.
It verifies the mechanism, not the messiness of real applications — so it must
not be mistaken for evidence the driver handles arbitrary apps.

**Verdict:** build it, and pair every fixture-app claim with a run against one
real third-party app before calling slice 2 done.

---

## What this changes in the design doc

Three things are promoted or moved:

1. **`AXScrollToVisible` (R4.3)** becomes a slice-2 requirement. It was absent,
   and the reasoning behind it — AX reports offscreen nodes, ImGui never did — is
   the same hazard as the container filter, met a third time.
2. **Shape provenance (R9.2/R9.3)** becomes a MUST. Without it, adding AX roles
   silently corrupts the cross-app gate.
3. **The frame counter (D7)** is downgraded from "build it" to "measure first,
   build if the measurement says so". D6 alone may close the known wall for one
   repository instead of two.
4. **Recovery (D8) is cut back to Escape**, which presses nothing and already
   exists. The cancel-affordance path becomes a follow-up gated on data from
   R8.4. Slice 4 shrinks and stops depending on an unmeasured assumption.

Two of these three — D7 and D8 — replace a build with a measurement. That is the
same instinct that produced this design in the first place: the spike settled
five questions in ten minutes that would otherwise have been settled by writing
the wrong code and finding out later.
