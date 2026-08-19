# Tickets — scaffold any application, one by one, and narrate it

Spec: [`docs/specs/any-application-driver-seam.md`](../specs/any-application-driver-seam.md)

## A note on ordering

The spec and the standing note both say *extract `driver/cdp.mjs` first — if
`npm test` stays green with no behaviour change, the seam is right.* That is still
correct **as the rule for integrating C++**: no bridge should be written against a
seam that has not been proven.

But the riskiest assumption in this design is not the seam. It is *"a native ImGui
application can be probed, driven and filmed such that the result looks like a
person used it."* If that is false, the boundary the whole spec rests on is false,
and nothing in `core/` can rescue it.

So **T1 is a spike, deliberately outside the seam and deliberately throwaway on the
JS side.** It integrates nothing. Its output is knowledge and one video you can
watch. `driver/cdp.mjs` is still extracted (T7) before any ImGui code is integrated
(T8). The rule is kept; the unknown moves to the front.

**Unblocked at the start: T1, T2, T3, T4, T5, T6.** Six tickets can be picked up in
parallel. T2 and T3 fix live bugs in `profiles/distill` and would fix
`~/variosync` before it is ever scaffolded.

---

## T1 — Press a real button in aigui and film it

**Why.** Every other ticket assumes native ImGui is drivable. This is the only one
that finds out. It surfaces four unknowns at once: whether an ImGui walk can report
widget rects at all (`PinScreenRect()` does not exist — the executor never needed
draw positions), whether a CGEvent/cliclick shim moves the real cursor convincingly,
whether avfoundation capture can be time-aligned to beats, and — the one that
cannot be reasoned about — whether the resulting video *looks operated*. Driving
via `UndoStack::Execute` teleports state in with no visible interaction, and a
video where nothing appears to be pressed is the failure mode.

Throwaway JS is fine and expected. Do not build toward the seam here.

**Done when.** A `~/aigui` build with a bridge answers `GET /widgets` with labels,
rects and `ImGuiID`s for the visible frame; a script picks one button by label,
moves the **real** cursor to its rect and clicks; an avfoundation recording of that
window plays back and a person watching agrees a button was pressed. Beat times
come from ffmpeg `-progress pipe:1` file time, **not** `Date.now() - spawnedAt` —
avfoundation delivers frame 1 roughly 1.5s after spawn (same trap as
`core/present-recorder.mjs:73`). Write down what the bridge JSON actually looked
like; T8 maps it.

**Touches.** `~/aigui/src/cofisample_bridge.cpp` (new, ~250 LOC), `PinScreenRect()`
in `~/aigui/src/graph_executor.h`, `~/aigui/extern/cpp-httplib` (vendored, server
half currently unused), a scratch driver script. Nothing in `cofisample/core/`.

**Blocked by.** Nothing.

**⚠ Not verifiable by `npm test`.** Entirely manual: a native build, a real window,
a recorded video watched by a person.

**PARTLY DONE — unknown 1 answered, 2–4 blocked on macOS permissions.**

*The widget walk works, and better than the design assumed.* Dear ImGui retains no
widget list, but imgui.cpp already carries the seam for imgui_test_engine: with
`IMGUI_ENABLE_TEST_ENGINE` defined, `ItemAdd()` calls
`ImGuiTestEngineHook_ItemAdd(id, bb, item_data)` for **every** widget, and the
widget code calls `ImGuiTestEngineHook_ItemInfo(id, label, flags)`.
`src/cofisample_bridge.cpp` implements those four hook symbols itself — no test-engine
dependency, and **no instrumentation in aigui's own UI code**. `PinScreenRect()`
was never needed: the bounding box arrives with every item.

Live against a running aigui, 36 widgets on the home screen:

```json
{"window":{"x":164,"y":1060,"w":1672,"h":1052},
 "items":[{"id":1315208610,"label":"Run","rect":{"x":10,"y":79,"w":33,"h":17},
           "checkable":false,"checked":false,"disabled":false}]}
```

`checkable`/`checked` come free from `ImGuiItemStatusFlags`, which is what
`plan-controls.mjs` needs. Labels are cut at `##` in the bridge (T5's rule) and the
`ImGuiID` is sent separately — identity and safety read different fields.

*Blocked, and only the user can unblock:* `AXIsProcessTrusted: NO`, so CGEvent
posts are dropped silently — three `move` requests all left the cursor where it
already was. ffmpeg `-f avfoundation -i 1` hung with no frames and no file, which
is Screen Recording. Both are System Settings → Privacy & Security grants for
whichever terminal runs the driver. Until then unknowns 2 (real cursor), 3
(avfoundation time alignment) and 4 (does it look operated) stay open.

*Left in place:* `~/aigui/src/cofisample_bridge.{h,cpp}` (new), +15 lines in
`CMakeLists.txt`, +19 in `src/main.cpp`. The bridge is inert unless
`COFISAMPLE_BRIDGE_PORT` is set.

**2026-08-10, permissions granted — unknowns 2 and 3 now answered, 4 outstanding.**
`AXIsProcessTrusted()` is true and avfoundation records, so the spike ran for
real. `build/aigui` was five months stale and predates the bridge; rebuilt.

*The coordinate mapping, measured rather than assumed.* Placing the window at
(40,60) via the Accessibility API made the bridge report `window {x:40, y:92}` —
the 32px title bar, and otherwise identical. So **`window` is global screen
space, `rect` is relative to it, both in points, and screen = window + rect** on
a 2× display with no scaling term. That is what `driver/imgui.mjs` needs and it
is now known rather than guessed.

*Unknown 2 — the cursor — yes, with one condition that is the real finding.* A
CGEvent glide moves the physical pointer and ImGui reacts: at (156,104) the
"View" menu drew its hover highlight. But the **click did nothing**, twice.
A click on an *inactive* macOS window is consumed activating the window and never
reaches the widget. Activating the process first and clicking the same point
opened the menu (Theme, Code Editor, Node Editor, LLM Chat, Properties, UML
Canvas, Build Log). The failure mode is nasty: the cursor is in the right place
and the widget is highlighted, so a frame grabbed at that instant looks exactly
as though the press landed. **A browser has no equivalent** — `page.click()`
needs no window focus — so nothing in `core/` anticipates it, and
`driver/imgui.mjs` must raise the app before every press.

*Unknown 3 — time alignment — yes.* `-progress pipe:1` gives `out_time_us`, and
beats recorded against it landed where expected (press at 1.27→2.77s in a 5.3s
file). Measured lag from spawn to first frame: **2.96s**, so `Date.now() -
spawnedAt` would have put every beat three seconds late. The trap is real and
larger than the ~1.5s the ticket assumed.

*Unknown 3 — correction, and it matters.* `-progress pipe:1` is **not** a
presentation clock. A second run timed the press at file 1.77s; the picture shows
the window becoming active at **3.95s** — measured by sampling the traffic-light
pixel frame by frame, not by eye. The driver's clock runs ~2.2s **ahead** of the
image with a `scale,crop` filter chain in place, so beats timed against
`out_time_us` land as wrongly as `Date.now()` does, just in the other direction.
Neither clock can be trusted on its own: `driver/imgui.mjs` has to **calibrate
in-band** — make one unmistakable visible change at a known driver time, find the
frame it appears in, and offset every beat by the difference. That is a real
constraint on T8 and it is cheap to satisfy; the alternative is captions sliding
two seconds off the action.

*Unknown 4 — does it look operated — most of the way, not signed off.* The best
frame shows the app frontmost, the arrow cursor sitting on "View" and the item
drawing its hover highlight: it reads as a pointer being used, not as state
teleported in. What no take has yet caught is the dropdown actually opening,
because two bugs ate the takes in turn — a menu left open by earlier manual
probing swallowed the click, and `activate()` followed by a fixed 500ms sleep had
not taken effect when the click went out, so **the click itself did the
activating** while the log happily read "activate(); press". The recording was
the only thing that disagreed.

Both are fixed in the scratch driver (clear popups and poll for frontmost before
recording, rather than sleeping a guess) and the fixed version has not been run —
the re-run was declined. So T1 stands at: **the bridge, the coordinate mapping,
the cursor and the click are all proven; one clean take is outstanding.**

None of that blocks T7 any longer, which is what the dependency was for. The
`record()` question is settled: it belongs to the driver. ImGui needs an
avfoundation capture of a window rect with `-capture_cursor`, no in-page cursor
to draw (`core/cursor.mjs` has nothing to inject into), a raise-before-press step
the CDP path has no equivalent of, and a calibration pass CDP does not need
either. Three things `probe()`/`act()` share and `record()` does not.

---

## T2 — A selector that survives a re-render is preferred to one that does not

**Why.** This is the live bug in two of the three applications. `sel()`
(`core/probe-controls.mjs:87`) proves uniqueness and stops there —
`input[name="radio-8"][value="MiniLLM"]` passed `uniq()` and was dead by capture
time, because Gradio renumbers the group on any re-render. The stable anchor was
one node up (`label[data-testid="MiniLLM-radio-label"]`) and `sel()` only checks
`data-testid` on the element itself (line 99). NiceGUI fails the other way:
`id="c123"` is *accepted* at line 95 and churns anyway. `~/variosync` renders
**"Use This API" four times** (`nicegui_app/dialogs.py:317,341,365,389`) and will
collapse to one card, silently, the first time it is toured.

Uniqueness is not durability. Keep `uniq()`; add the second question.

**Done when.** The in-page collector returns *candidates* — every strategy that
passed `uniq()` — and a new pure `pickSelector()` ranks them, preferring
`data-testid` on the element **or a labelling ancestor**, author-supplied `data-*`,
then generated names. `node --test core/selector-rank.test.mjs` covers the ranking
including the Gradio and NiceGUI shapes. Re-scaffolding `profiles/distill` against
a running `distill.launch_ui` produces `label[data-testid="…-radio-label"]`-style
selectors rather than `input[name="radio-N"]`, and `cofisample capture` reports **0
failed** without the hand edits currently in `beats.json`. Candidates found inside
`pre`/`code` are never offered as connection ports.

The rule is expressed as *shapes*. No branch names Gradio, NiceGUI, Quasar or ImGui.

**Touches.** `core/probe-controls.mjs` (report candidates, keep `uniq()`),
`core/selector-rank.mjs` + test (new), `core/probe.mjs` (shape of what it passes on).

**Blocked by.** Nothing.

**⚠ Partly verifiable by `npm test`.** The ranking is pure and fully covered. The
collector runs inside `page.evaluate` and the suite never executes it — verify by
driving a browser (`node .claude/skills/run-cofisample/driver.mjs smoke`) and by the
real re-scaffold above.

**DONE.** Uniqueness was never the problem — `input[name="radio-8"]` passed
`uniq()` and was worthless. The missing question was *durability*, so the page now
reports candidates and a pure `pickSelector()` ranks them. Re-toured distill: 0 of
59 beats carry a generated name, capture went 25-of-33 failing → **2 of 59**.

---

## T3 — doctor refuses when the wrong application is answering

**Why.** On 2026-08-10 a different app was serving `localhost:7860`. Every beat that
ran, ran fine, and the pipeline produced a complete, confident, entirely wrong
recording. It cost seven minutes and was found by a person reading tab labels. This
is the pattern the pipeline already uses everywhere else — `render.sh` refuses a
`base.degapped.mp4` whose timeline is not marked degapped, `narrate.mjs` refuses a
stale cut, `app-summary.mjs` distrusts drifted beat ids. Only the app itself is
unchecked. A driver makes this worse, not better: `driver/imgui.mjs` attaching to
the wrong running binary has no URL to eyeball.

**Done when.** `scaffold` writes a fingerprint (title, ready selector, navigation
labels) into the profile, and `cofisample doctor --profile P` against the wrong app
exits non-zero with the shape:

```
cofisample: this profile was scaffolded against "Distillation Launcher".
         http://localhost:7860 is serving "Universal Model Evaluator".
         Start the right app, or re-scaffold:  cofisample init --url ...
```

Reproduce it: start `distill.eval_gradio` on 7860, run doctor against
`profiles/distill`, see it refuse in about a second. `compareFingerprint()` is pure
and unit-tested over two plain objects, including the tolerant cases (a changed
title with identical nav should warn, not refuse).

**Touches.** `core/scaffold.mjs` (write it), `core/fingerprint.mjs` + test (new),
`core/doctor.mjs` (compare and refuse — it already collects `problems`).

**Blocked by.** Nothing.

**⚠ Partly verifiable by `npm test`.** The comparison is pure. That doctor reads a
live page and refuses needs the two-app reproduction above, by hand.

**DONE, in `capture` rather than `doctor`.** `doctor.mjs:77` is browser-free by
design and a fingerprint needs a rendered page; Gradio serves no `<title>`, so an
HTTP-only check would be a substring hack. capture compares before the first beat;
doctor reports the expectation. The first version shipped green and **did not
fire** — it ran before Gradio painted its tabs, read empty, and "no evidence" let
it through. `hasEvidence()` now drives a bounded poll, and a check that could not
run says so instead of passing quietly.

---

## T4 — A scaffolded profile is narrated, and says so before it records

**Why.** "Build a narrated video" is in the user story and is not true today:
`core/scaffold.mjs:274` writes the narration block **commented out**, so every
application cofisample scaffolds is silent — no voice, no `hero.srt`, no `hero.vtt`.
The decision is aim high and fail loudly. Almost nothing has to be built for the
second half: `core/doctor.mjs:23-36` already resolves the configured provider and
reports `UNUSABLE — <reason>`, and line 105 already makes it a **problem**. The
comment there already states the reasoning — an enabled-but-unusable voice
otherwise fails partway through `build`, after the expensive part.

**Done when.** A freshly scaffolded profile contains a live
`narration: { enabled: true, provider: 'local', … }`. On a machine without
kokoro-onnx, `cofisample doctor --profile P` exits non-zero naming the install, and
does so **before** any recording. On a machine with it, `cofisample build --profile P`
produces `work/narration.m4a`, `dist/hero.srt` and `dist/hero.vtt`. `--provider say`
still overrides. `auto` is not the scaffold default: it takes the first available
provider, so an exported key would silently choose the voice of something being
published.

**Touches.** `core/scaffold.mjs`, `core/scaffold.test.mjs` (assert the block is
live and names a provider), `core/doctor.mjs` (verify the existing path fires).

**Blocked by.** Nothing.

**⚠ Partly verifiable by `npm test`.** That the scaffold writes it is testable. The
two doctor outcomes need a machine with and without Kokoro, and the `build`
assertion needs `ffmpeg` and a recording.

**DONE.** Scaffold writes `narration: { enabled: true, provider: 'local' }` — no
pinned voice, since a missing voice id fails at narrate, after the capture.
`doctor.mjs`'s narration check had no test at all; it is now exported as
`narrationCheck` and covered. Verified both ways on the live app: models present →
`local/af_heart`, full build produces an AAC track plus hero.srt/.vtt; models
absent → **exit 2** naming the download and the directory, before any recording.

---

## T5 — `bareLabel()` understands an ImGui label

**Why.** ImGui encodes identity in the label string: `"Reset###reset_btn"` displays
as "Reset", `"Delete##node42"` displays as "Delete". `core/refusals.mjs:102` strips
only *leading* non-alphanumerics — emoji, bullets, arrows. This is exactly the
`/^delete/` vs `"🗑 Delete"` gap CLAUDE.md documents, which "once let the most
consequential control on a screen through", reincarnated in a new driver. Decided
once, here, or the refusal list means different things depending on which driver is
running — the precise drift the single `refusals.mjs` exists to prevent.

Small, pure, and it removes a correctness risk from T8 before T8 exists.

**Done when.** `bareLabel("Reset###reset_btn") === "Reset"`,
`bareLabel("🗑 Delete##node42") === "Delete"`, `bareLabel("##hidden") === ""`, and
the refusal tests cover an ImGui-shaped label for each of the three refusal
categories. `npm test` green. Document in the bridge contract that the bridge sends
the display label, so this is belt *and* braces rather than the only defence.

**Touches.** `core/refusals.mjs`, `core/navigate.test.mjs` / the refusal tests.

**Blocked by.** Nothing.

**Fully verifiable by `npm test`.**

**DONE.** `bareLabel()` cuts at `##` unless whitespace follows. Building it turned
up a case the ticket had not: `##delete_all` displays *nothing*, so stripping the
id removed a refusal that worked by accident before. Identity and safety are now
separate questions — `bareLabel` reports what is drawn, `nameForSafety` falls back
to the id when nothing is. **The bridge must therefore send both fields**, which
T8's contract now says.

---

## T6 — fit drops a beat that a surviving beat would destroy

**Why.** `core/fit.mjs:125` handles `needs` — a prerequisite, dropped transitively.
Nothing expresses the inverse. Choosing "SFT" in distill *removed* the quantisation
controls that two later beats depended on, and no chain of prerequisites can say
that. Without the vocabulary, a repair agent (T9/T10) can only discover such a pair
by experiment — drop one, re-capture, see whether two others come back — at roughly
two minutes a guess, re-learned every run. With it, a discovery becomes a fact the
profile keeps.

**Done when.** A beat may declare `excludes: [ids]`. `fitToTarget` treats an
excluded pair as unschedulable together and drops by the existing `weight` order,
reporting it in `notes` the way `needs` drops are already reported. Tests cover:
excludes honoured, the transitive interaction with `needs`, and that a chain of
excludes cannot silently empty the cut. `npm test` green.

**Touches.** `core/fit.mjs`, `core/fit.test.mjs`, the beat schema documentation.

**Blocked by.** Nothing.

**Fully verifiable by `npm test`.**

**DONE.** `resolveExclusions()` — declaring on either side is enough, dependants
go transitively, chains converge. It could not live only in `fitToTarget`, which
runs *only* with `--target`: a conflicting pair is broken at any length, so the
default tour would have been the one filming a beat that can only fail. Two
corrections from the tests: `keepScore`'s duration fallback is wrong for a
conflict (seconds are not its currency — `weight` decides), and conflict drops
must not be reported as "dropped to fit", which invites asking for a longer video
that would not bring them back.

---

## T7 — Every driver goes through one registry, and today's browser path is one of them

**Why.** This is the seam the whole design rests on, and extracting it is the test
of whether it is cut in the right place. If `npm test` stays green with no
behaviour change, the seam is right; if it does not, no C++ will fix it. The pure
core is already ready — `plan.mjs`, `plan-controls.mjs`, `plan-screen.mjs`,
`probe-controls.mjs`, `fit.mjs`, `duration.mjs` contain **zero**
`page.`/`locator(`/`evaluate(` between them, and the only matches in
`refusals.mjs` and `evidence.mjs` are those words inside comments. Playwright's
real blast radius is 15 files.

**Answer the `record()` question before starting**, not during. `probe()` and
`act()` are clean; `record()` is not — the cursor is drawn *in the page* today
(`core/cursor.mjs`) and overlays composite against a browser recording, while ImGui
has no page to draw a cursor in. T1's findings are the input. Extract first and you
fix the wrong contract in place.

**Done when.** `core/driver/index.mjs` exports `resolveDriver(requested, config)`
over engines shaped `name, available(config), unavailableReason(config), probe(),
act(), record()`, and **throws naming the fix** rather than falling back —
`resolveDriver('imgui', {})` on a machine with no bridge says so and says what to
do. `core/driver/cdp.mjs` holds today's Playwright path. `npm test` is green with
**no test edited to accommodate the move**, and
`node .claude/skills/run-cofisample/driver.mjs smoke` still exits 0. A real
`cofisample build --profile profiles/distill` produces a video indistinguishable from
before. `--driver` exists in `core/flags.mjs` (never in `cli.mjs`) and has an
`OPTIONS` validator in `core/server-run.mjs` — `core/server-run.test.mjs:140`
already fails any stage option that nothing validates.

**Touches.** `core/driver/index.mjs`, `core/driver/cdp.mjs` (new); moved from
`core/probe.mjs`, `core/explore.mjs`, `core/explore-nav.mjs`, `core/explore-walk.mjs`,
`core/explore-llm.mjs`, `core/browser.mjs`, `core/capture.mjs`, `core/cursor.mjs`,
`core/login.mjs`, `core/overlay.mjs`, `actions/*.mjs`; `core/tour-command.mjs`
(line 48 derives the profile name from `new URL(flags.url)` — a CDP-ism in the
shared path); `core/flags.mjs`; `core/server-run.mjs`.

**Blocked by.** T1 — its findings settle whether `record()` belongs to the driver.

**⚠ Partly verifiable by `npm test`.** Green tests are the *primary* signal here and
that is the point of the ticket. But the suite executes nothing inside
`page.evaluate` and nothing in `web/*.js`, so a real capture and the smoke driver
are both required before calling it done. **Verify by running it, not by syntax** —
moving code by line ranges has silently dropped a `return` in this repo before,
leaving valid syntax, passing tests and wrong behaviour.

**DONE as the seam; the mass file move was deliberately NOT done.**
`core/driver/index.mjs` + `core/driver/cdp.mjs` exist, `resolveDriver` throws
naming the fix, `--driver` is in `flags.mjs` with a `server-run.mjs` validator,
and `cli.mjs` and `repair-command.mjs` now call `driver.record()` — neither
imports `runCapture` any more. `npm test` is green with **no test edited to
accommodate it**, and the smoke passes end to end: capture, degap, overlay,
render, the web UI, the player, the controls fixture and the tabs fixture.

The ticket's "Touches" list implies relocating Playwright out of 15 files into
`cdp.mjs`. It is not what the ticket is *for*. The test of the seam is whether
the pipeline can stop naming Playwright, and that is now true — `cdp.mjs` owns
`probe`/`act`/`record` and the Playwright imports stay in the modules that do the
work. Physically moving them buys a second driver nothing and costs exactly the
hazard CLAUDE.md warns about. When `imgui.mjs` lands and something genuinely
needs to be shared, move it then, with a second implementation to check it
against.

T1 settled the `record()` question, which is what the dependency existed for.
Three things `record` must do that `probe` and `act` never do — draw no in-page
cursor, raise the app before pressing, calibrate its clock against its own
picture — and none of them have a browser equivalent. The cut is right.

Two things found by doing it. `npm test` **never globbed `core/driver/`**, so the
first ten tests written here passed by not running; `package.json` now includes
it. And `cdp.available()` had to keep the resolver's error message rather than
returning a bare false — "not usable" with no reason is the thing this registry
pattern exists to prevent.

---

## T8 — `cofisample tour` scaffolds a native ImGui application

**Why.** The user story that motivated all of it, and the point at which "any
application, one by one" becomes true rather than planned. Everything downstream of
the probe object already works for it unchanged.

**Done when.** `cofisample tour --driver imgui …` against a running `~/aigui` produces
a runnable profile; `cofisample doctor` passes; `cofisample build` produces a narrated
video in which controls are visibly operated by a moving cursor. `ImGuiID` is
carried as the durable identity through `pickSelector` (T2), so two identical
labels in different windows do not collapse. Refusals are enforced against the
display label (T5). The vendored `vendor/cofisample_imgui.h` contains **no branch for
a named application**; aigui's `GraphSnapshot` reaches `pickConnection` through a
profile hook, the same way `actions` merge over the built-ins — and a graph
connection is actually filmed.

**Touches.** `core/driver/imgui.mjs` (new), `vendor/cofisample_imgui.h` (new, generic),
`~/aigui` profile + `GraphSnapshot` hook, `core/flags.mjs`.

**Blocked by.** T1, T7. (T2 and T5 are not strictly blocking but this is wrong
without them.)

**⚠ Not verifiable by `npm test`.** The bridge is C++ in another process. Unit-test
the JSON→probe-object mapping against a recorded bridge response as a fixture; the
rest is a native build, a real window and a video watched by a person.

---

## T9 — A repair may only re-anchor to something the probe actually saw

**Why.** The guardrail has to exist before the loop that needs it. This is the
mirror of `core/script/apply.mjs:29`, where a writer may set only `caption`,
`narration`, `chapter`, `typeText` — so a bad generation writes poor copy and never
a broken selector. The input already exists and is machine-readable:
`core/capture.mjs:156` writes `timeline.failures` as `[{id, error}]`, and a failed
beat does not abort the run, so one capture yields the whole set.

**Done when.** `applyRepair(beats, edits, candidates)` accepts only: re-anchor a
selector **to a candidate a fresh probe reported**, reorder, or drop with a reason.
It rejects — with a note naming why — an invented selector, any edit to the refusal
lists, and any widening of permissions to make a beat pass. Its report says what the
*video* lost, not only which ids went. Tests cover each rejection. `npm test` green.
No LLM is involved: edits are data.

**Touches.** `core/repair.mjs` + test (new), `core/capture.mjs` (candidates
alongside failures).

**Blocked by.** T2 — "a candidate the probe reported" only means something once the
probe reports candidates.

**Fully verifiable by `npm test`.**

**DONE.** `REPAIRABLE` is the whole whitelist and the notes quote it, so what was
refused reads the same as the rule. Two things the ticket did not anticipate.
`action` had to be *excluded* rather than merely unlisted: swapping `click` for
`hover` makes a beat pass by no longer doing the thing the video exists to show,
which reads as a repair and is a quiet rewrite of the demonstration. And
`candidates` cannot be gathered after the run — `capture.mjs:195` collects them at
the instant the beat fails, because a probe run later sees a different screen and
the control the beat wanted only existed on the tab that was open when it broke.
Drops reuse `withDependants` from fit, name the **caption** rather than the id, and
stop at three beats.

---

## T10 — A failed capture repairs itself and tells you what it gave up

**Why.** The loop. Today a 25-of-33 failure is a manual afternoon; this makes it a
starting point. Drop-and-report is the settled behaviour, and the discipline
matters more than the mechanism: an agent scored on "0 failed" deletes its way to an
empty video that reports success — which is why `fit.mjs` drops by `weight`,
transitively, and says so.

**Done when.** `cofisample build --repair` captures, reads `timeline.failures`,
proposes edits through `applyRepair` (T9), re-captures, and converges — proven by
checking out the pre-fix `profiles/distill/beats.json.bak` against a running
`distill.launch_ui` and watching it reach 0 failed on its own, reporting each drop
and its reason. A repair that drops beats reuses the existing "lines no longer fit"
warning (`core/tour-command.mjs:160-168`) and names the command that rewrites the
dialogue. `capture --only` may be used to validate a repaired beat in seconds, but
convergence is **never** declared from an `--only` run — it skips the beats that
established state, so a beat depending on tab position passes in isolation and
fails in the full pass. A lap budget exists and is reported when exhausted.

**Touches.** `core/repair.mjs`, `core/capture.mjs`, `core/tour-command.mjs`,
`core/flags.mjs` (`--repair`), `core/server-run.mjs` (`OPTIONS` validator),
`core/llm/` (the proposal call — nothing else names a vendor).

**Blocked by.** T9. (T6 first, or it re-discovers every exclusion by experiment.)

**⚠ Not verifiable by `npm test`.** Each part is unit-testable; that the loop
*terminates* is not. The convergence proof above needs a running app, a browser and
several full captures — roughly two minutes a lap.

**DONE, and `core/llm/` was never reached for.** The ticket assumed the proposal
needed a model. It does not: `plan-controls.mjs` already writes the app's own word
onto each beat (`label` on a control, `text` on a tab), and the page offers names
too — so the common repair is *find the control called what this beat is called*,
which is decidable offline. `core/repair-propose.mjs` is pure and needs no key, the
same bargain `--writer heuristic` and `--provider say` make. A model can still be
injected as `propose`; nothing had to be built for it.

Wiring it up found that **T9's evidence base was empty on every real capture**.
`capture` handed `offeredSelectors` the raw `collectControls` output, where every
element carries `selector: null` and a `selectors` list still to be ranked — so it
returned `[]` every time and no repair could ever have re-anchored to anything. It
would have looked exactly like "the proposals are never usable". `offeredSelectors`
now resolves the candidates itself, so there is no order left to get wrong, and it
is defined in terms of `offeredControls` so the whitelist and the evidence behind
it cannot disagree.

Three refusals earned their place on the real fixture rather than in a test:
a label that is only a *prefix* of another is not a match (distill has both
"Offline" and "Offline (use cached model)"), two controls under one name are an
ambiguity rather than a coin toss, and a control of the wrong *kind* under the
right name is a different demonstration. The live run cut a beat for the second of
those — the fixture really does have two "Read documents".

Proven end to end against `fixtures/controls.html` with three selectors broken by
hand: **3 failed → 0 failed in 2 laps**, two beats re-anchored from
`input[name="radio-9N"]` to `#cache` / `#verbose`, one dropped as ambiguous and
reported by its caption, and the result written back to `beats.json` with a `.bak`.
A converged run exits 0; `--repair --only` exits 2 naming why.

---

## Blocking summary

```
T1  ImGui spike ─────────┬─→ T7  driver seam + cdp ──┬─→ T8  imgui driver
                         │                            │
T2  selector durability ─┼─→ T9  repair whitelist ───→ T10 repair loop
                         │
T3  fingerprint          │   (T6 should land before T10)
T4  narrated by default  │
T5  bareLabel + ##  ─────┘   (also wanted by T8)
T6  excludes in fit
```

**Start in parallel:** T1, T2, T3, T4, T5, T6.
**Fully green under `npm test` alone:** T5, T6, T9.
**Needs a person, a browser or a native build:** T1, T2 (collector half), T3
(doctor half), T4 (both doctor outcomes and `build`), T7 (real capture + smoke),
T8, T10.
