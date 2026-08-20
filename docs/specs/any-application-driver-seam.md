# Scaffold any application, one by one, and narrate it

## Why

`cofisample tour --url URL` already claims the autonomous path: explore, plan, fit,
write dialogue, scaffold a runnable profile. Pointed at a real application on
2026-08-10 it produced a profile whose first capture failed **25 beats out of 33**.

The four causes were not one bug:

1. A different application was answering the URL. Every beat that ran, ran fine.
   The result was a complete, confident, entirely wrong recording.
2. Selectors that were true at probe time and false at capture time. Gradio
   regenerates radio group names on any re-render — `input[name="radio-8"]` was
   dead the moment an earlier beat changed state.
3. A beat that destroyed a later beat's precondition. Choosing "SFT" removes the
   quantisation controls two beats depend on.
4. Controls that do not exist — syntax-highlighted `<span>`s inside a `<pre><code>`
   block on a Help tab, planned as graph ports.

All four were repaired by hand. Nothing in the pipeline noticed, retried or
reported that the profile it had just written did not work. And the profile it
wrote was **silent**: `scaffold.mjs:274` emits the narration block commented out,
so every application cofisample scaffolds produces a video with no voice, no
`hero.srt` and no `hero.vtt`.

Separately, one of the applications this must cover — `~/aigui`, native Dear ImGui
over GLFW/OpenGL — has no DOM at all, so none of the above can even be attempted.

## User stories

- As someone with a new application, I want to point cofisample at it and get a
  **narrated** video, so that "scaffold an app" and "have something to publish"
  are the same step.
- As someone whose app is native ImGui rather than a web page, I want cofisample to
  drive it through a bridge I compile in, so that a demo does not require porting
  my UI to a browser.
- As someone adding my fourth application, I want to drop in a vendored header and
  get screens and controls for free, so that support is not re-implemented per app.
- As someone whose first capture failed, I want cofisample to repair the profile and
  tell me what it had to give up, so that a failed run is a starting point rather
  than a manual afternoon.
- As someone about to record, I want cofisample to refuse in a second when the wrong
  application is answering, so that I find out before 92 seconds of video, not after.
- As someone recording a native application, I want the refusal list to mean
  exactly what it means in a browser, so that "cofisample refuses to press Delete" is
  a statement about cofisample and not about one driver.

## Behaviour

### Drivers

`core/driver/` becomes the fifth seam, in the shape of `tts/`, `asr/`, `llm/` and
`script/`: each module exports `name`, `available(config)`, `unavailableReason(config)`,
`probe()`, `act()`, `record()`. `resolveDriver(requested, config)` takes a name or
`'auto'` and **throws naming the fix** rather than falling back — a run that
silently filmed the wrong surface is the same class of failure as one that silently
used the free voice.

`driver/cdp.mjs` is today's Playwright path, extracted unchanged. `driver/imgui.mjs`
talks to a bridge over HTTP. "Any application, one by one" means drivers are added
incrementally and each is done properly; it does not mean one universal mechanism.

**The boundary, stated so it can be kept:** cofisample scaffolds any application you
can either serve over HTTP or rebuild with a vendored header. It does not scaffold
a binary you cannot rebuild. That case forces vision-and-coordinates, which costs
`sel()`'s uniqueness proof, `pickConnection`, predicted length, reproducibility,
and — worst — leaves the refusal list matching against OCR output, where a misread
`De1ete` presses the most consequential control on the screen.

### The ImGui bridge

cofisample **ships** a generic vendored `cofisample_imgui.h`. It walks ImGui's own
visible-widget state and reports labels, rects and `ImGuiID`s for any ImGui
application. It contains no branch for a named application.

Domain structures no generic walk can know about come from the profile, the same
way `actions` merge over the built-ins: aigui's `GraphSnapshot`
(`~/aigui/src/graph_executor.h` — Nodes/Pins/Links, `ExecPin` carrying
Id/Name/Kind/OwnerNodeId) is such a hook, and is what `pickConnection` needs.

`ImGuiID` is a hash of label plus ID stack, so it is real unique widget identity:
the four-handles-collapse documented in CLAUDE.md is structurally impossible there.

**The bridge sends the display label _and_ the id, as separate fields.** ImGui
encodes identity in the label string (`"Reset###reset_btn"` displays as "Reset"),
and if each driver decides how to read that for itself, the refusal list means
different things depending on which driver is running.

`bareLabel()` now cuts at `##` — *unless* whitespace follows, since ImGui ids never
carry a leading space (`##node42`) while decoration does (`## Heading`). Done, in
`refusals.mjs`.

The second field is the part that only showed up while building it. `##delete_all`
is an invisible or icon-only button: it displays **nothing**, so `bareLabel`
correctly reports nothing — and stripping the id would have quietly handed cofisample
the ability to press "delete", which is the precise failure the stripping exists to
prevent. So refusal falls back to the id when there is no visible caption
(`nameForSafety`), and the bridge must therefore send it rather than pre-flattening
the label. Identity and safety are different questions and read different fields.

### Selectors that survive

`sel()` (`probe-controls.mjs:87`) proves a selector resolves to exactly one element
*now*. That check is load-bearing and stays. But **uniqueness is not durability**,
and that distinction is the second failure above.

`input[name="radio-8"][value="MiniLLM"]` was unique — it passed `uniq()` — and it
was worthless, because Gradio renumbers the group on re-render. The stable anchor
was one node up: `label[data-testid="MiniLLM-radio-label"]`. `sel()` only looks for
`data-testid` on the element itself (line 99), so it fell through to the `name`
strategy (line 122) and returned a selector guaranteed to rot. NiceGUI has the same
shape from the other direction: `id="c123"` passes the id check at line 95 and
churns as the component tree changes.

So the collector stops *picking* and starts *reporting*: it returns every unique
candidate it found, and a pure Node-side ranking prefers names that survive a
re-render — `data-testid` on the element or a labelling ancestor, author-supplied
`data-*`, `ImGuiID` — over framework-generated ones. **The page proposes; Node
disposes**, the same division `navigate.mjs` already uses for the model.

The rule is expressed as *shapes* (a generated-looking id, a name that is an index),
never as a named framework. No branch mentions Gradio, NiceGUI or Quasar.

Two adjacent fixes ride along: candidates from inside `pre`/`code` are never
connection ports, and a selector may be scoped to the panel the app is showing when
that is what makes it unique.

### Narration

Scaffolded profiles are narrated, aiming high: `provider: 'local'` (Kokoro),
written live rather than commented out. Nothing new is needed to fail loudly —
`doctor.mjs:23-36` already resolves the configured provider and reports
`UNUSABLE — <reason>`, and line 105 makes it a **problem**, so `doctor` refuses
before a frame is recorded and names the install. The existing comment there
already states the reasoning: an enabled-but-unusable voice otherwise fails
partway through `build`, after the expensive part.

### The wrong application

`scaffold` records a fingerprint of what it toured — title, ready selector,
navigation labels. `doctor` compares it against what is answering now and refuses:

```
cofisample: this profile was scaffolded against "Distillation Launcher".
         http://localhost:7860 is serving "Universal Model Evaluator".
         Start the right app, or re-scaffold:  cofisample init --url ...
```

This is the pattern the pipeline already uses everywhere else — `render.sh` refuses
a `base.degapped.mp4` whose timeline is not marked degapped, `narrate.mjs` refuses a
stale cut, `app-summary.mjs` distrusts a timeline whose beat ids drifted. A driver
makes it more important, not less: `driver/imgui.mjs` attaching to the wrong running
binary has no URL to eyeball.

### Repair

After a capture with failures, cofisample may repair the profile and try again.
`capture.mjs:156` already writes the input: `timeline.failures` as `[{id, error}]`,
and a failed beat does not abort the run, so one capture yields the whole set.

What a repair may do is a **whitelist**, mirroring `script/apply.mjs:29` — where a
writer may set only `caption`, `narration`, `chapter`, `typeText`, so a bad
generation writes poor copy and never a broken selector. A repair may:

- re-anchor a selector, **only to a candidate a fresh probe actually reported**
- reorder beats
- drop a beat, with a reason

It may never author a selector that was not observed, never touch the refusal
lists, and never widen permissions (`--allow-click` and friends) to make a beat
work.

**It drops and reports.** The report says what the video lost, not only which ids
went. There is no silent truncation: an agent scored on "0 failed" otherwise
deletes its way to an empty video that reports success — which is why `fit.mjs`
already drops by `weight`, transitively via `needs`, and says so.

Repair drops need the vocabulary `needs` does not have. `needs` names a
prerequisite; nothing expresses **"this beat destroys that one"**. Choosing SFT
removed the quantisation group two later beats depended on, and no chain of
prerequisites can say that. An `excludes` field, written when a repair discovers
one, turns a two-minute experiment into a fact the profile keeps.

Repair invalidates dialogue written before it, exactly as re-fitting does.
`tour-command.mjs:160-168` already warns when lines no longer fit their beat and
names the command that rewrites them; repair reuses that warning.

`capture --only <ids>` validates a repaired beat in seconds instead of a full pass,
but it skips the beats that established state — a beat depending on tab position
passes in isolation and fails in the full run. Repair may validate with `--only`;
it may never declare convergence from one.

## Seams

Most of this is testable without a browser, a network or a key, because the pure
core already is: `plan.mjs`, `plan-controls.mjs`, `plan-screen.mjs`,
`probe-controls.mjs`, `fit.mjs` and `duration.mjs` contain **zero**
`page.`/`locator(`/`evaluate(` between them; `refusals.mjs` and `evidence.mjs`'s
only matches are those words inside comments. Everything downstream of the probe
object is already driver-agnostic — nobody has to make it so.

| Seam | Pure function | Test without |
|---|---|---|
| Driver choice | `resolveDriver(name, config)` over engine objects | browser — stub `available()` false, assert it throws naming the fix |
| Selector durability | `pickSelector(candidates)` ranking, in Node | browser — the collector's output is data |
| ImGui labels | `bareLabel()` learning `##`/`###` | anything; it is already pure and already tested |
| Fingerprint | `compareFingerprint(recorded, observed) → problems[]` | browser — two plain objects |
| Repair whitelist | `applyRepair(beats, edits) → {beats, notes}` | an LLM — edits are data, exactly as `script/apply.mjs` is tested |
| `excludes` | `fit.mjs`'s drop pass | anything |
| ImGui probe mapping | bridge JSON → probe object | C++ — a recorded bridge response as a fixture |

**What moving the ranking out of the page buys is the seam itself.** `sel()` runs
inside `page.evaluate`, so it can only be exercised by driving a browser, and an
in-page collector cannot import a module-scope helper — a closure over one is a
`ReferenceError` at probe time, not a build error. Having the page report
*candidates* and Node *rank* them puts the rule that actually failed on 2026-08-10
on the testable side of the boundary, without duplicating a list.

**What can only be verified by running it:**

- `cofisample_imgui.h` and the aigui bridge — C++ in another process.
- Whether the extraction of `driver/cdp.mjs` preserved behaviour. This is the whole
  point of doing it first: if `npm test` stays green with no behaviour change, the
  seam is cut in the right place. If it does not, no C++ will fix it.
- The repair loop end to end — capture, repair, re-capture, converge. Each part is
  unit-testable; that it *terminates* is not.
- `record()`, for either driver.

## Touches

| Module | Becomes responsible for |
|---|---|
| `core/driver/index.mjs` *(new)* | the registry and `resolveDriver`, throwing rather than falling back |
| `core/driver/cdp.mjs` *(new)* | today's Playwright path, extracted from the ~15 files that touch it |
| `core/driver/imgui.mjs` *(new)* | the bridge client; mapping its JSON to a probe object |
| `vendor/cofisample_imgui.h` *(new)* | a generic ImGui visible-widget walk, plus `PinScreenRect()`. No named application. |
| `core/probe-controls.mjs` | reporting selector *candidates* instead of picking one; keeping `uniq()` |
| `core/selector-rank.mjs` *(new)* | the durability ranking, pure, expressed as shapes not frameworks |
| `core/refusals.mjs` | `bareLabel()` understanding ImGui's `##`/`###` |
| `core/scaffold.mjs` | writing narration live (`provider: 'local'`); writing the fingerprint |
| `core/doctor.mjs` | comparing the fingerprint and refusing before the recording |
| `core/fit.mjs` | honouring `excludes` alongside `needs` |
| `core/repair.mjs` *(new)* | the edit whitelist and the drop-and-report |
| `core/tour-command.mjs` | taking a driver rather than assuming `flags.url` (line 48 derives the profile name from `new URL(...)`) |
| `core/flags.mjs` | `--driver`, `--repair`; nowhere else, it is the single source of truth for the CLI |
| `core/server-run.mjs` | an `OPTIONS` validator per new flag — a test already asserts every stage option has one |

**Must stay out of `core/`:** the `GraphSnapshot` hook and anything else specific to
one application — those live in the profile. And the durability rule may never grow
a branch for Gradio, NiceGUI, Quasar or ImGui by name; if it needs one, the rule is
wrong and the shape has not been found yet.

## Open questions

- **Is `record()` the driver's job, or a separate compositor seam?** `probe()` and
  `act()` are clean — the pure core proves it. `record()` is not: the cursor is
  drawn *in the page* today (`cursor.mjs`), and overlays composite against a browser
  recording. ImGui has no page to draw a cursor in, so the real cursor moves via
  CGEvent and recording is avfoundation. Worth deciding **before** extracting
  `driver/cdp.mjs`, because that extraction is what fixes the contract in place.
  (Known trap either way: avfoundation delivers frame 1 ~1.5s after spawn, so beat
  times must come from ffmpeg `-progress pipe:1` file time, never
  `Date.now() - spawnedAt` — the same trap as `present-recorder.mjs:73`.)
- **How many repair laps before it stops?** Each is a full capture. Drop-and-report
  is settled; the budget is not.
- **What is the drop floor?** Drop-and-report was chosen over stop-and-explain, but
  a repair that reaches zero failures by removing two thirds of the video has
  technically succeeded. Whether that is a warning, a refusal, or just a loud line
  in the report is undecided.
- **Do native applications need a wider refusal list?** Parked during the interview
  and never closed. A browser sandbox is a floor under a wrong click; a native
  binary with filesystem access has none.
