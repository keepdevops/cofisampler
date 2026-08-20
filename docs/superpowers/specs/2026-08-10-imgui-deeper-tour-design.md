# A deeper tour for the ImGui driver

**Date:** 2026-08-10
**Status:** approved, not yet implemented
**Scope:** Stage 1 only. Stage 2 is named and deliberately excluded — see the last section.

## The problem, measured

`profiles/aigui/dist/hero.mp4` is **14.13 seconds**. `profiles/aigui/beats.json` has
**three** beats — a `hold` on open, one `click` on "View", a `hold` on the outro,
six seconds each — while the bridge on :7788 reports **36 controls**.

That is not a capture that truncated. It is the minimal scaffold, because
`tour-command.mjs` contains no driver awareness at all: `exploreApp()` in
`core/explore.mjs` takes a Playwright `page`, and the ImGui profile therefore
never got a tour. It got `init`'s skeleton and nothing else.

The target is a thorough 2–3 minute walkthrough.

## Why this is a sibling and not a refactor of explore

`explore.mjs` and `explore-walk.mjs` are bound to Playwright far below the
surface, and the binding that matters is not the `page.` calls — it is
**identity**. `page.url()` is how the walker decides a click went somewhere new,
and `page.goto(url)` is how it returns home. A native application has neither a
URL nor a way to navigate to one.

Making `exploreApp` driver-generic would mean removing its notion of identity
from the module the entire browser tour depends on. So:

**New module: `core/driver/imgui-explore.mjs`.** A sibling explorer living in the
driver seam, alongside `imgui.mjs`, `imgui-aim.mjs`, `imgui-session.mjs`.

Its output is the same shape `plan.mjs` already consumes — `{ screens, skipped }`
where each screen carries `{ name, kind, selector, probe, digest }` — so
`plan` → `fit` → `script` → `capture` need no changes. This is the same
principle that made `imgui.mjs` worth building: it "turns that JSON into the
probe object plan.mjs, plan-controls.mjs and scaffold.mjs already read, so
everything downstream of the probe works unchanged."

## Identity without a URL

The bridge is a **flat, per-frame list**. Those 36 items are what is on screen
this instant; a menu's contents do not exist in the payload until the menu is
open. So navigation is not "go to a place", it is "press something and look
again".

**Identity is the set of control selectors**, which the codebase already
computes. `effectOf(before, after)` in `imgui-aim.mjs` diffs two probes by
selector-id set and reports what `appeared` and what `vanished`:

```js
const ids = (p) => new Set(kinds.flatMap((k) => (p?.[k] || []).map((c) => c.selector)));
```

Those ids are ImGuiIDs — unique by construction. Opening the View menu makes
controls appear; that *is* the navigation event, and `effectOf` already detects
it with exact ground truth.

**Do not reuse `signature()` from `explore.mjs` for this.** It is count-based —
`n('buttons')`, `n('checkboxes')`, plus `copy.title`/`h1`/`h2` that an ImGui
probe does not have — so two different menus holding the same number of items
produce the same signature and the second is silently discarded as "nowhere
new". Id sets do not have that failure. `screenName(probe, target, taken)` *is*
reused unchanged: with no `copy.h1` it falls through to the target's text, which
is the menu label — "View", "File" — and it already de-duplicates names.

## Returning home

There is no `goto`. The explorer presses **Escape** after each excursion, via the
shim verb that already exists:

```swift
case "esc":
    // Dismiss whatever is open. State carries over between captures: one run
    // left the View menu open, and the next run's click on View CLOSED it —
    // which is a real change, so verification passed while the video showed a
    // menu shutting.
```

That comment records the precise hazard this explorer would otherwise
reintroduce at every step, and it is why Escape is trusted here: the mechanism
is already proven in capture.

After Escape the explorer re-probes and compares the id set against the **home
set** recorded at start. If home is not recovered, **exploration stops and
reports how far it got.** It does not continue from an unknown state.

This is deliberately conservative and it is the same reasoning that makes logout
a refusal: an unrecoverable state means every later beat films the wrong thing
and reports success. A tour that stops early is short. A tour that wanders is
wrong, and looks fine until someone watches it.

## What gets explored

**Depth is capped at 2** — a menu bar item, then its contents. No recursion
beyond that. ImGui menus are the only genuinely hidden surface worth the walk,
and an unbounded diffing explorer is how a tour opens a modal settings dialog
and never returns.

**Every candidate passes through `core/refusals.mjs` unchanged.** No new list,
no per-driver copy — that module holds the entire refusal list precisely so
"cofisample refuses X" is a statement about cofisample rather than about one code
path. It matters more here than anywhere in the browser: a `File` menu holds
**Quit** (refused: exit), an `Edit` menu holds **Delete** (refused), and
`Reset` / `Restore defaults` is refused for the reason CLAUDE.md records. A menu
bar is the densest concentration of refused verbs in any interface.

Matching is on `bareLabel()`, which `probeFromBridge` already applies — and note
it also drops items that draw no text (`##delete_all`), which is the case where
a refusal would otherwise match the empty string and let the most consequential
item through.

## The three changes

| File | Change |
|---|---|
| `core/driver/imgui-explore.mjs` | **new** — the menu walk, id-set identity, Escape-home, depth cap |
| `core/tour-command.mjs` | dispatch on the resolved driver instead of assuming a page |
| `core/plan-controls.mjs` | no change expected — it reads a probe object, and `imgui.mjs` produces one. Verify against the real bridge; if it reaches for a page, that is the one edit. |

`plan-controls.mjs` already plans a beat per checkbox/radio/select. The aigui
probe yields `buttons` and `checkboxes`, so the 36 visible items should produce
beats with no new code. This is the cheapest material in the whole design and it
is why it is in Stage 1.

## Testing

`imgui-explore.mjs` is pure over probe objects, and `imgui-bridge.fixture.json`
is already checked in. Offline, with no app and no browser:

- a menu whose contents appear is followed, and named from its label
- two menus holding the same number of items are two screens, not one
  — the regression that reusing `signature()` would have caused
- `Quit`, `Delete` and `Restore defaults` inside a menu are refused
- depth stops at 2
- a probe that does not return to the home id set stops the walk and reports
  the screens gathered so far, rather than continuing

`tour-command.mjs`'s dispatch gets a test that an imgui-driver profile does not
reach the browser path.

What cannot be tested offline is whether the walk finds anything in a real
application. That is verified the way the window-state fix was: run it against
aigui with the bridge up, and read the beat count and the rendered length.

## Expected length — stated as an outcome, not a promise

Four menus plus roughly 36 visible items is on the order of 25–40 beats. At the
profile's current 6-second holds that overshoots and `fit` trims it; at tighter
holds it lands nearer 90 seconds.

**Stage 1 alone may not reach a thorough 2–3 minutes.** The honest expectation is
that it multiplies the current 14 seconds by something like five, and that
reaching three well-filled minutes needs Stage 2. The length is to be measured
after Stage 1 and reported, not designed toward.

## Stage 2 — excluded, and not blocked on cofisample

Treating each ImGui window, tab bar or dockable panel as a screen — the closest
native analogue to a route — is **out of scope for this spec**.

The reason is concrete: the bridge payload carries `id`, `label`, `rect`,
`checkable`, `checked`, `disabled` and nothing else. There is no parent or
window field, so cofisample cannot tell which panel an item belongs to. Grouping by
`rect` containment was considered and rejected: overlapping and docked ImGui
windows make it a guess, and a guess about identity is the failure mode this
codebase has paid for most often.

Stage 2 therefore requires `cofisample_bridge.cpp` in the aigui repo to emit a
window id per item. That is a change to a different repository, it is small, and
it should be made only once Stage 1's measured length shows how much more is
needed.
