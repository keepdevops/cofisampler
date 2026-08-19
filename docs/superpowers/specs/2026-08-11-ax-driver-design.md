# An AX-tree driver, and the observation gap it closes

**Date:** 2026-08-11
**Status:** proposed
**Supersedes nothing. Corrects one claim in** `2026-08-10-learning-across-apps-design.md`
(see "The bridge goes stale, not quiet").

## The problem

cofisample films exactly two kinds of application: anything with a URL (`cdp`), and
a Dear ImGui app that has vendored `cofisample_bridge.cpp` (`imgui`). A native macOS
app that has not been instrumented cannot be filmed at all.

That is the stated gap. Reading the learning loop while designing for it turned
up a second one that is worse, because it is silent and already live: **cofisample
cannot observe the single most important thing that happens to it during a
native tour**, and it records that event as evidence of the opposite.

Both are addressed here. The driver is the smaller half.

## What the spike measured

Written to answer three questions before any design was committed to, on
2026-08-11 against live applications.

The dumper and the three recorded trees are kept beside this spec in
`2026-08-11-ax-spike/` — `axdump.swift`, and
`ax-{aigui,finder,cursor-electron}.json` as flat node lists in the shape
`native-shim tree` will emit. They are the only trees in this design that came
from a real application rather than from the AX documentation, so they are
committed as evidence rather than left in a scratchpad. **Slice 1 promotes them**
to test fixtures beside `imgui-bridge.fixture.json`.

**1. A Dear ImGui window exposes no widgets to AX.** aigui (pid 65141): 143
nodes, of which 125 are standard macOS menu items (Apple / aigui / Window), and
the window's four children are *all title-bar chrome* — close, minimise,
full-screen, and the title `AXStaticText`. The ImGui surface is one opaque
rectangle.

> **AX therefore cannot replace the bridge for an ImGui app.** That option is
> closed by measurement, not by argument. Where AX helps aigui is elsewhere —
> see "The modal watcher".

**2. Real Cocoa apps expose real roles.** Finder (pid 648): 341 nodes,
including an `AXRadioGroup` with 8 `AXRadioButton` children, `AXScrollArea`,
`AXButton`, 20 `AXImage`, and 297 nodes carrying `AXPress`. This is the payoff:
`radios`, `selects` and `tabs` are permanently empty on the ImGui path because
the hook cannot report them, and AX reports them natively.

**3. `AXIdentifier` is common but never universal.** Finder 280/341, aigui
96/143, Cursor 122/176. High enough to be the primary identity; far too low to
be the only one.

**4. Electron withholds its tree.** Cursor: `AXWindowsAttribute` succeeds and
returns **0 windows**; all 176 nodes are menu bar. Electron does not build the
web accessibility tree until `AXManualAccessibility` is set true on the
application element. Reachable, not free. Out of scope for this spec; recorded
as a fixture so the driver's error message can name the cause.

**5. The aigui wall is a different process, and the bridge does not go quiet.**
`extern/tinyfiledialogs/tinyfiledialogs.c` reaches the macOS file panel through
`popen("osascript …")` — synchronously, on the UI thread. Two consequences:

- The dialog is owned by **another pid**. An AX driver scoped to the app's pid
  would see nothing. It needs `AXUIElementCreateSystemWide` and
  `kAXFocusedApplicationAttribute`.
- `cofisample_bridge.cpp` serves from its own `std::thread`, and its comment at
  line 83 says `/help` is served lock-free *specifically so it survives this
  freeze*. The widget snapshot is published between frames under `g_mutex`;
  with no frames, the mutex is uncontended and `/widgets` keeps answering with
  **the last snapshot before the freeze**.

### The bridge goes stale, not quiet

`2026-08-10-learning-across-apps-design.md` records "the app blocks in a native
modal, the bridge goes quiet and `raise` times out". The `raise` timeout is
consistent with what the code does; "goes quiet" is not — a lock-free server
thread answering a stale snapshot is the more likely reading, and it is the
worse failure, because a silent endpoint is detectable and a confidently stale
one is not.

This spec does not assume which. **Slice 3 confirms it by observation**, and the
guard it builds must handle both: no answer, and an answer that has not moved.

## What is already true, and must stay true

`core/driver/index.mjs` is the fifth instance of a shape this codebase repeats
four times. A driver exports `name`, `available(config)`,
`unavailableReason(config)`, `probe`, `act`, `record`, and `resolveDriver`
**throws naming the fix rather than falling back** — a tour that quietly used
the browser driver because a native app was not answering would film the wrong
application entirely, and unlike a wrong voice there is no URL to eyeball
afterwards.

Everything above that line consumes two things and names no driver:

- the **probe object** — `buttons / checkboxes / tabs / inputs / radios /
  selects / ports / scrollables / landmarks / copy`
- a **surface** — `{ probe(), press(control), escape() }`, all `exploreImgui`
  takes

Fill those two and the new driver inherits the press-and-diff tour, screen
identity by control-id set, the learned store, the refusal list, the repair
loop, fit with its `needs` chains, and the script writer — with no new code.
That is the payoff of the seam and this design spends it rather than working
around it.

## Slice 0 — Naming, and one capability flag

Six modules under `core/driver/` are already toolkit-agnostic and only *named*
for ImGui. `imgui-session.mjs` says so in its own header: "so a Linux or Windows
driver later replaces this file rather than picking through one." Importing
`imgui-record.mjs` from a driver with no ImGui in it is the kind of lie that
makes a codebase hard to reason about.

| Now | Becomes |
|---|---|
| `imgui-cursor.swift` | `native-shim.swift` |
| `imgui-session.mjs` | `native-session.mjs` |
| `imgui-record.mjs` | `native-record.mjs` |
| `imgui-aim.mjs` | `native-aim.mjs` |
| `imgui-explore.mjs` | `native-explore.mjs` |
| `imgui-preflight.mjs` | `native-preflight.mjs` |

`imgui.mjs` and `imgui-surface.mjs` keep their names. They *are* ImGui-specific.

**Verification is the point of doing this first:** `npm test` green with **no
test file edited**. If a test needed changing, the rename changed behaviour.
This repo has been bitten by moving code by line ranges — a dropped `return`
left a handler that reported a 409 and then did the work anyway, valid syntax
and passing tests. A rename is import paths only; anything else is a bug.

**And a capability flag replaces eight string comparisons.** `cli.mjs`,
`tour-command.mjs`, `scaffold.mjs`, `doctor.mjs` and `flags.mjs` branch on
`=== 'imgui'` where every one of them means *"native, not a browser"*. Each
driver gains `kind: 'browser' | 'native'` and those branches read it. Otherwise
adding a third driver means finding and correctly editing eight sites, and
missing one is silent — the same reasoning that put the whole refusal list in
one module.

## Slice 1 — `ax-map.mjs`, the part that does the thinking

Pure: AX node list in, probe object out. No I/O, no spawn, tested from recorded
fixtures exactly as `imgui-bridge.fixture.json` is today.

The shim grows two argv subcommands, matching how `frame <pid>` already works —
spawn, JSON on stdout:

```
native-shim tree <pid>        the app's AX tree
native-shim tree --system     the frontmost app, whatever process owns it
native-shim focus             {pid, name, windowTitle, role} only — cheap
```

The tree is emitted **flat, with parent indices**, not nested. `ax-map` has to
reconstruct positional paths itself; handing it a nesting would let it borrow a
path it did not derive, and the path is load-bearing for identity.

### Roles

| AX role | Lands in |
|---|---|
| `AXButton`, `AXMenuItem`, `AXMenuBarItem`, `AXLink`, `AXToolbarButton` | `buttons` |
| `AXCheckBox` | `checkboxes` (`checked` from `AXValue`; 2 = mixed counts as checked) |
| `AXRadioButton` **outside** an `AXTabGroup` | `radios`, grouped by nearest `AXRadioGroup` |
| `AXRadioButton` **inside** an `AXTabGroup` | `tabs` |
| `AXPopUpButton`, `AXComboBox` | `selects` (current choice from `AXValue`) |
| `AXTextField`, `AXTextArea`, `AXSearchField` | `inputs` |
| `AXScrollArea` | `scrollables` |
| `AXStaticText` | `copy.text` |

macOS models a tab as a radio button; the **parent role is the only thing that
separates them**, which is why the mapping walks parents rather than matching
titles.

`ports` stays `[]` — AX has no notion of a graph connection. Empty and never
`undefined`: a missing key becomes a crash deep inside `plan-controls`, a long
way from the cause.

Labels come from `AXTitle`, then `AXDescription`, then `AXValue` — three chances
where ImGui had one. Still dropped when all three are empty and the node is not
a text box, for the settled reason: an unlabelled button can neither be
explained to a viewer nor matched by the refusal list, which matches on
`bareLabel()`. `disabled` comes from `AXEnabled`.

### Containers are filtered by shape, never by name

The rule `imgui.mjs` already applies, and for the reason it gives: "a branch
naming a widget would be the same mistake as a branch in core/ naming an
application."

1. Area ≥ 50% of the window → a window, split group or scroll region.
2. **Zero-size or off-screen frame → dropped.** Load-bearing, and the spike
   proves it: aigui reports 125 `AXMenuItem`s whose menus are *closed*, every
   one at `0x0`. Without this rule a beat anchors to a menu item that is not on
   screen, the click lands on nothing, and the tour reports success.
3. Frame outside the target window's frame → dropped.

**When the app has no `AXWindow`, these rules have no denominator.** Not
hypothetical: the recorded Finder tree has 341 nodes and *zero* windows — no
Finder window was open, and the desktop is exposed as a bare `AXScrollArea`. So
the reference rect is, in order: the app's focused window; else the union of
on-screen node rects; else the main display bounds. Whichever is used is
**recorded on the probe**, because "why was that control dropped" is otherwise
unanswerable, and a silently wrong denominator drops either everything or
nothing.

cofisample films a window, so an app in this state is also a `record` problem, not
only a mapping one — `native-record` crops to a window frame. An app with no
window is refused at `probe` with that named as the reason, rather than filmed
as a full-screen grab of whatever else is on the desktop.

### Identity — the recurring bug, fourth costume

ImGuiIDs were unique by construction. AX has no equivalent, and `role + title`
is exactly the trap that collapsed four React Flow handles into one port and hid
every column but the first of a role matrix.

1. `ax:<AXIdentifier>` when present **and unique in the tree**.
2. Otherwise a positional path — `ax:AXWindow[0]/AXGroup[2]/AXButton[1]`.

Then the proof `sel()` makes in `probe-controls.mjs`: **resolve the candidate
back over the collected nodes and require exactly one match**, else fall through
to the next strategy. Both paths run in every real app — `AXIdentifier` covers
82% of Finder's tree and 0% of some subtrees — so duplicate identifiers are not
hypothetical and the fallthrough is not belt-and-braces.

A control for which no strategy yields a unique selector is **dropped and
reported in `skipped`**. Never silently omitted.

## Slice 2 — The driver

- `ax-walk.mjs` — thin: spawn the shim, parse, hand to `ax-map`.
- `ax.mjs` — `name / kind / available / unavailableReason / probe / act / record`.
- `ax-surface.mjs` — wires probe + cursor into the `{probe, press, escape}`
  `native-explore` already takes, so the tour comes free.
- `native-act.mjs` — extracted from `imgui.mjs`'s `act()`, which is ~90%
  driver-blind (re-probe, aim, raise, click, type, verify-by-diff),
  parameterised by the probe function. One copy, two drivers, and it becomes
  unit-testable for the first time for **both**.

`record` reuses `native-record.mjs` unchanged — avfoundation cropped to the
window frame, `-capture_cursor`, clock calibrated against its own picture. None
of that is ImGui-specific.

### Presses are synthetic clicks, not `AXPress`

`AXUIElementPerformAction(el, kAXPressAction)` is more reliable and needs no
raised window, and it **films nothing**: no pointer travel, no hover state, the
button simply changes. cofisample makes videos. So the cursor moves to the
AX-reported frame and clicks, exactly as the ImGui path does, with the window
raised before **every** press — the app can lose focus mid-capture, and a click
eaten activating the window still leaves the control highlighted, which films as
a press that did nothing.

`AXPress` remains as a documented per-beat escape hatch for a control a real
click cannot reach. Using it is recorded in the timeline, because a viewer sees
an unexplained change and someone reviewing the cut needs to know why.

### Targeting

`driver: { name: 'ax', bundleId: 'com.example.App' }`, resolved through
`NSRunningApplication`; `pid` as an override for an app with no bundle id.
Bundle id because a pid changes every launch and a stale one silently films
whatever process inherited that number — the reasoning that made `findPid`
derive the pid from the bridge port rather than ask for one.

`available(config)` is true **only when a target is configured** — not "is the
app running", which is a question `probe` answers with a real error. A driver
reporting itself unavailable because the app had not started yet would send
`auto` quietly to the browser and film a web page instead of the native app
someone asked for.

## Slice 3 — The modal watcher, and the staleness guard

### `ax-modal.mjs`

`native-shim focus` before every beat and inside every `waitFor` poll — cheap by
construction, no tree walk. If the frontmost pid is not the target, something
took the screen.

**Default reaction: throw, naming what stole focus.** Not dismiss. Two reasons.
It converts an invisible freeze into an attributable failure; and it plugs into
machinery that already exists — `learned.mjs` refuses a control after two
consecutive bad outcomes and says so in the run that decides it. Today it cannot
detect the block, so it learns nothing.

Opt-in beyond that: a beat may carry `dialog: { action, selector }`, driven
through the same `ax-map` and `native-aim` path, because the dialog **is** a real
AX tree. Subject to the existing rule — nothing invents a selector; it must be
one a probe of that dialog actually reported.

**Slice 3 never dismisses a dialog on its own.** Slice 4 adds Escape-based
recovery, and it is deliberately later: cofisample must first be able to *see* the
modal and record having met one, or "Escape cleared it" is a claim with nothing
behind it. Neither slice ever presses a control inside a dialog.

### The staleness guard

The bridge snapshot gains a `frame` counter, published with the rest between
frames. `imgui.mjs` can then separate two things it currently cannot:

- press landed, app redrew, nothing changed → **the beat did nothing**
- press landed, **frame counter never advanced** → the app is not rendering; the
  beat is *blocked*, not ineffective

Deliberately **not** a blanket "refuse any non-advancing frame" rule: an ImGui
app with power-saving redraws on events, so an idle counter is normal and a
general check would fail honest runs. It fires only where cofisample demands
freshness — after a press that `expectsChange()`, and during `waitFor` polling.
Frozen counter **plus** stolen focus is conclusive; frozen counter alone warns.

Back-compat: a vendored bridge with no `frame` field warns once and carries on.
Copies of `cofisample_bridge.cpp` exist in other checkouts and failing them on an
upgrade would be gratuitous.

**This slice spans two repositories.** The C++ half lands in
`~/aigui/src/cofisample_bridge.cpp`; the cofisample half must work against both old
and new bridges.

## Slice 4 — The learning loop

Three defects, found by reading `learned.mjs` and `imgui-explore.mjs` together.

### Defect 1 — `blocked` is defined and never emitted

`TRAPS = new Set(['unrecoverable', 'blocked'])`. `imgui-explore.mjs` calls
`learn()` with `'ok'`, `'inert'` and `'unrecoverable'` — never `'blocked'`. Half
the trap vocabulary is unreachable, and it is the half that names the freeze.

### Defect 2 — a freeze writes false evidence about every control after it

With a stale snapshot, `after` has the identical id-set, so `appeared.length === 0`
and the control is recorded `'inert'`. `backTo(fromIds)` then finds the ids
already match and returns true, so **the tour keeps walking a frozen app**,
pressing coordinates at a dialog. Every remaining control also reads inert.

One dialog therefore records "does nothing" against a dozen controls that were
never tried — and `rankOf` returns 1 for inert, so those controls are explored
**last on every future run**. The tour degrades permanently from a single freeze.

`inert` is deliberately never a trap, for a good reason the code states: "Run"
can start a background job and look identical. So the signal that matters most
is being folded into the one bucket guaranteed to be ignored.

### Defect 3 — refusal is an absorbing state

Once a label is refused it enters `refuse` → `mayOperate` blocks it → it is never
pressed → `learn()` is never called for it (deliberately: "recording them would
let a refusal reinforce itself into permanence") → **the streak can never be
cleared**. `learned.mjs` documents the entry condition with care — two
consecutive — and provides no exit. Two transient failures on a busy afternoon
blind cofisample to that control for ever. `lastSeen` is written and never read.

Not AX-specific. True on the browser path today.

### The fixes

**Signal, not algorithm.** The store is already a serviceable reinforcement
scheme: streaks rather than tallies, evidence rather than verdicts, cross-app
patterns gated at two apps, and patterns allowed to *rank* but never to *refuse*.
Its problem is that it cannot see. Tuning a learning rate on top of an outcome
vocabulary that cannot observe its most important event would be roofing a house
with no walls. **No weights, no bandit, no model.**

1. **Emit `blocked`, split in two.** `blocked-modal` (another pid holds focus —
   recoverable) and `blocked-frozen` (frame counter stopped, focus unchanged —
   not). Different lessons, and today both are recorded as `inert`.

2. **Stop the tour on a freeze.** A `blocked-frozen` observation ends the walk
   the way `unrecoverable` does, rather than letting it manufacture false
   `inert` evidence for everything downstream. Defect 2 is fixed by *not
   recording*, which is cheaper and safer than recording better.

3. **A real shape vocabulary.** `shapeOf()` returns `'ellipsis'` or `null` —
   one text heuristic is the entire cross-app generalisation capacity. AX roles
   are an OS-level ontology that means the same thing in every Cocoa app, which
   is exactly what a generalising feature needs and what an ImGui label can
   never be. Shapes become `{role, subrole, ellipsis, hasSubmenu}`;
   `AXMenuItem + ellipsis` is a dialog-opener everywhere.

   **The invariant holds unchanged: patterns rank, per-app evidence refuses.**
   `rankOf`'s comment states why — a wrong per-app lesson costs one app and is
   one line to delete; a wrong pattern degrades every future tour, in the
   direction this codebase already over-corrects toward.

4. **Recovery by Escape, so a modal ends a beat rather than the whole tour.**
   `unrecoverable` does `return false`, so a walk that meets a dialog at menu
   item 3 of 12 loses nine screens. On `blocked-modal`, send Escape through the
   existing `escape()` — `osascript … key code 53`, which goes to whatever is
   frontmost, i.e. the dialog — re-probe, and record `recovered-escape` or
   `unrecoverable` accordingly.

   **No control inside a dialog is pressed.** Not a cancel button, not a
   label match, nothing. An earlier draft specified hunting the `AXCancelButton`
   affordance; that is cut as the one requirement resting on an unmeasured
   assumption — whether a dialog declares one was never checked, and the
   motivating case is an AppleScript panel owned by `osascript`. R8.4 turns it
   into data: how often Escape fails is then known, and the affordance path is
   revisited only if it does. See D8 in the requirements companion.

5. **An exit from the absorbing state, built from machinery that exists.**
   `core/fingerprint.mjs` already detects that an app changed. A refusal records
   the fingerprint it was learned under; when the app's fingerprint changes
   materially the refusal is **demoted to rank-2 (explored last), not dropped**,
   so a rebuilt app gets one honest retry. Plus an age decay so a transient pair
   expires. The exit stays visible in a hand-editable JSON file, which is the
   stated point of that store being plain JSON.

## Errors

Every message names the fix, per house rule.

| Situation | Message names |
|---|---|
| not AX-trusted | the Accessibility pane, and that presses are silently dropped without it |
| no window / minimised | reuses `windowFrame`'s sentence and its `detail` field |
| tree is chrome only | *"AX sees 4 elements, all window chrome — this app draws its own widgets and needs `--driver imgui` with a bridge"* |
| no unique selector | the control, and that it was skipped |
| Electron, 0 windows | `AXManualAccessibility`, as cause and fix |
| focus stolen mid-capture | the app and window that took it |

`doctor` reports the native layers **separately** rather than as one pass/fail:
Accessibility trust, Screen Recording, `swiftc`, shim build, a window on screen
for the target, and a tree with more than chrome in it. The last is finding 1
turned into a check — far better than a tour that finds nothing and blames the
app.

## Testing

`npm test` runs no window server, no `swiftc` and no app. So the weight goes
where it can be carried:

- **`ax-map.mjs` is pure and holds most of the logic.** Fixtures recorded from
  the live spike, not invented: aigui (chrome-only), Finder (radio groups, real
  identifiers), Cursor (Electron zero-window). Real trees are the difference
  between testing the mapping and testing assumptions about AX.
- **`native-explore.mjs`** is already driven by an injected surface, so the AX
  tour is tested over plain objects with no app.
- **`native-act.mjs`**, once extracted, is unit-testable for both drivers.
- **`ax-modal` / staleness** are pure decisions over `{focusPid, targetPid,
  frameBefore, frameAfter}`; the judgement is testable, the probing is not.
- **The shim, `ax-walk` and `record`** cannot be unit-tested. They get a smoke
  driver, as `.claude/skills/run-cofisample/driver.mjs` provides for the browser
  path.

**And a fixture app**, because the smoke driver needs something to point at:
~80 lines of SwiftUI in `core/driver/ax-fixture.swift` — one window with a
button, a checkbox, a radio group, a popup, a tab view and a text field, one per
branch of the role table. Built on demand into `~/.cofisample/bin` exactly as the
shim is, so it adds no dependency (`swiftc` is already required) and no vendored
binary. Touring a real app such as Finder was the alternative, and it means the
smoke test clicks things in the operator's actual Finder.

That fixture is what makes "the AX driver works" checkable by running it, which
this repo already insists on: verify a refactor by running it, not by syntax.

## Slices, in order

| | Slice | Blocked by | Riskiest assumption it settles |
|---|---|---|---|
| 0 | renames + `kind` flag | — | the six modules really are toolkit-agnostic |
| 1 | `ax-map.mjs`, shim `tree`, fixtures | 0 | AX roles map onto the probe object without app-specific branches |
| 2 | `ax.mjs`, `ax-surface`, `native-act`, SwiftUI fixture | 1 | a synthetic click at an AX frame actually operates the control |
| 3 | modal watcher, `frame` counter, emit `blocked` | 1 | the bridge goes stale rather than quiet |
| 4 | outcome split, AX shapes, Escape recovery, fingerprint expiry | 3 | better signal is enough; no new algorithm needed |

Slices 0–2 deliver the stated ask. Slices 3–4 are where the autonomous agent
gets better, and they are last because slice 4 is worthless without slice 3's
signal.

## Risks

1. **Positional selectors are fragile** across tree changes. Mitigated by
   re-probing per beat, as `native-aim` already does, and by preferring
   `AXIdentifier` — but a heavily dynamic app will lose beats, and they will
   appear in `skipped`.
2. **AX can be slow** on large trees: every attribute is an IPC round-trip. The
   spike's trees were 93–341 nodes and returned instantly, so node caps and lazy
   subtree walking are a watch-item, not a designed-for problem. Revisit if a
   real app costs seconds per probe.
3. **Slice 3 spans two repositories** and must work against un-upgraded bridges.
4. **The slice 0 rename touches many imports.** The verification *is* the design:
   `npm test` green with no test file edited.
5. **Escape may not clear every modal.** Then the tour still ends, exactly as it
   does today — recovery is an improvement on the current behaviour, never a
   guarantee. Deliberately *not* mitigated by pressing something else: the
   pressure here is always toward pressing one more thing, and R8.4 will say
   whether the gap is real before anything is built for it.

## Out of scope

- **Linux and Windows.** AT-SPI2 over D-Bus and UI Automation are different
  object models, and Ubuntu's default Wayland session blocks synthetic input
  outright — a platform policy, not a porting task. The tree/input/record/window
  split is shaped so each is one new file, and nothing here presumes macOS above
  the `native-*` layer.
- **Electron.** Reachable via `AXManualAccessibility`; `cdp` is strictly better
  when a debug port exists. The fixture and the error message are all this spec
  spends on it.
- **Replacing the ImGui bridge.** Closed by finding 1.
