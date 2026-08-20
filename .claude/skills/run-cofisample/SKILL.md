---
name: run-cofisample
description: Build, run, smoke-test and screenshot cofisample — the CLI video pipeline, the web UI on :4180, the preview player on :4173, the control-driving path (checkboxes, radios, selects, graph connections) and the navigation path (tabs, cards, links), each against a bundled fixture. Use when asked to run cofisample, start the web UI, render or preview a video, screenshot the UI or player, verify the pipeline end to end, connect or tour a new app, or debug why cofisample cannot see, reach, or drive part of an application.
---

# Running cofisample

cofisample records a **live web application** and composites it into a captioned
video. That makes "run it" three things: an app to film, a pipeline over that
app, and two browser surfaces that only exist while a server is up.

All of it is driven by **`.claude/skills/run-cofisample/driver.mjs`**. It is
headless, needs nothing of yours running, and leaves screenshots on disk.

Paths below are relative to the repo root.

## Prerequisites

Every command below was run on **macOS 26.5.2 arm64, Node v26**. Nothing here
has been verified on Linux — the pipeline should port (it is Node + ffmpeg +
headless Chromium), but the `say` voice is darwin-only, so plan on
`--no-audio` or Kokoro there.

```bash
node -v            # >= 18
ffmpeg -version    # needs libx264 + libvpx-vp9
python3 -V         # serves the bundled demo app
npm install        # one dependency: playwright-core
```

Chromium is found automatically — Playwright's cache or a local Chrome. Check
which one:

```bash
node -e "import('./core/browser.mjs').then(m=>console.log(m.resolveExecutable()))"
```

If it reports none: `npx playwright install chromium`. *(Not run here — a
Chromium was already present, so this is the documented remedy rather than a
verified command.)*

## Run (agent path)

One command does everything and exits non-zero if any check fails:

```bash
node .claude/skills/run-cofisample/driver.mjs smoke
```

Took **2–3 min** here, from a wiped `work/`. Real output, verbatim:

```
cofisample smoke
  ✓ demo app serving on :5170
  ✓ doctor
  ✓ capture
  ✓ degap
  ✓ overlay
  ✓ render
  ✓ 7 beats captured, none failed
  ✓ dist/hero.mp4
  ✓ dist/poster.jpg
  ✓ dist/manifest.json
  ✓ player: hero.av1.webm, 36.1s
  ✓ played to 1.9s
  ✓ out/player.png
  ✓ picker: cofiswarm  ·  2:01, 6 screens | demo-app  ·  0:36, 5 screens | localhost  ·  1:22, 5 screens
  ✓ out/web-ui.png
  ✓ controls fixture on :5171
  ✓ probe: 8 checkboxes
  ✓ probe: 3 radios
  ✓ probe: 1 selects
  ✓ probe: 4 ports
  ✓ tour planned a check beat
  ✓ tour planned a choose beat
  ✓ tour planned a selectOption beat
  ✓ tour planned a connect beat
  ✓ capture drove 9 beats, none failed
  ✓ out/controls-final.png — read it: the page prints its own state as JSON
  ✓ tabs fixture on :5172
  ✓ probe: 4 tabs
  ✓ probe: every tab selector is unique
  ✓ tour reached 4 screens
  ✓ tour named every screen distinctly (Fixture Console, Datasets, Training, Reports)
  ✓ tour opened every target it tried, none timed out

OK
```

The `picker:` line lists whatever profiles are registered on the machine, so it
differs from run to run — `cofiswarm` and `localhost` above are local to this
checkout.

Pieces, when you want one:

```bash
node .claude/skills/run-cofisample/driver.mjs pipeline    # capture → render only
node .claude/skills/run-cofisample/driver.mjs player      # preview + screenshot
node .claude/skills/run-cofisample/driver.mjs ui          # web UI + screenshot
node .claude/skills/run-cofisample/driver.mjs controls    # checkbox/radio/select/graph path
node .claude/skills/run-cofisample/driver.mjs nav         # can it reach a 2nd screen? (tabs/cards/links)
node .claude/skills/run-cofisample/driver.mjs serve-demo  # just the app to film (blocks)
node .claude/skills/run-cofisample/driver.mjs shoot http://localhost:4180/ ui.png
```

## The controls path

`profiles/demo-app` is buttons and text. Nothing in it reaches
`core/probe-controls.mjs`, `core/plan-controls.mjs` or
`actions/interact.mjs` — so before `controls` existed, the entire
find-and-drive-a-control half of cofisample had **no runtime coverage at all**,
and `npm test` cannot cover the probe because it runs inside `page.evaluate`.

`fixtures/controls.html` is the target. It carries one of each control in the
shape real applications use them, which is the shape that breaks things:

| In the fixture | Why it's there |
|---|---|
| flex `<label><input> Cache…</label>` | the input renders as line 0, the words as line 1 |
| role matrix of bare `<td>` checkboxes | no id, name, class or label — labelled only by their row |
| native radio group | a radio contains no text; the words are in the wrapping label |
| `<select>` with a 64-char path option | longer than the probe's old 60-char cap, which timed `selectOption` out |
| React-Flow-shaped handles + `data-handleid` | `.react-flow__handle` on every one; only `data-handleid` is unique |

The page **prints its own state as JSON** in a `#state` div. That is the point:
it makes the recording self-verifying. `controls` extracts the last frame to
`out/controls-final.png` — read it, and you can see what was actually driven
without trusting a log line.

### What it caught on its first run

All three failures were real, and all three were one bug in `sel()`: a selector
that was **present but not unique** was returned as if it were unique, so two
different controls produced the same `${selector}|${text}` key and collapsed
into one in `take()`.

- 4 graph handles all shared `div.react-flow__handle` → **1 port**. That is
  below the two `pickConnection()` needs, so **no connection could ever be
  filmed on a node editor** — the beat was never planned, and nothing reported
  a problem.
- Both cells in a role-matrix row shared one row-scoped selector → **5 of 8
  checkboxes**, and `check` resolving `.first()` meant every column but the
  first was unreachable.

The fix makes uniqueness a precondition of every strategy in `sel()`
(`document.querySelectorAll(s).length === 1 && [0] === el`) rather than adding
a special case per library, and falls back to an nth-child `path()` that is
unique by construction. If you add a strategy there, check it the same way —
returning a merely-plausible selector is what caused this.

**The same bug had two more homes.** `core/probe.mjs` (buttons, tabs, inputs,
landmarks) and `core/explore-nav.mjs` (links, tabs, card grids) each carried
their own weaker copy of `sel()` — probe.mjs returned the first class it found
with no uniqueness check, explore-nav.mjs had no class strategy at all and its
card branch bypassed `sel()` entirely. Both went on doing so long after
`probe-controls.mjs` was fixed. All three now enforce the same rule.

**There are three copies and that is deliberate** — each is serialised into the
page, where module scope does not exist, so none of them can import the others.
`visible()` has five copies for the same reason. Change one, change the rest,
and run `nav`: it is the only thing standing between them and a silent drift.

**Read the state line in the final frame — it is the assertion.** The fixture
prints its own state as JSON, so `{"cache":true,…,"roles":4,"wires":1}` says
what cofisample actually drove without trusting a log line. Expect the "Delete
documents" row to stay **unticked in both columns**: that is the refusal in
`core/refusals.mjs` working, and it is the one thing in the frame that proves
the refusals are live rather than merely tested.

Every usable control gets a beat now — a page with eight checkboxes yields
eight `check` beats, and `core/fit.mjs` decides which survive `--target`. If
you see one beat per *kind*, you are on an old build.

## The navigation path

`controls` covers driving a control **once you are on its screen**. Nothing
covered *getting* there — and `npm test` cannot, because one half of the answer
runs inside `page.evaluate` and the other only appears when two probes of a
live app are compared.

```bash
node .claude/skills/run-cofisample/driver.mjs nav
```

It passes, and runs inside `smoke`:

```
  ✓ tabs fixture on :5172
  ✓ probe: 4 tabs
  ✓ probe: every tab selector is unique
  ✓ tour reached 4 screens
  ✓ tour named every screen distinctly (Fixture Console, Datasets, Training, Reports)
  ✓ tour opened every target it tried, none timed out
```

The last two are not decoration. A screen's name becomes a **chapter**, so
identical names make every chapter read the same and the app picker report one
screen; and a target that dies on an actionability timeout costs 8s of wall
clock while printing `could not open` for something another path opened fine.
Both were true here and neither failed anything.

It was written red, against two real bugs. This is what it printed before they
were fixed, and what it will print if either regresses:

```
  ✗ probe: 1 selector(s) shared by more than one tab ("button.tabbtn") — .first() will win and the rest are unreachable
  ✗ tour reached 1 screen(s), expected 4 — tabs were lost
      · skipped Overview — pressing it changed nothing on the page
      · skipped Overview — could not open (locator.click: Timeout 8000ms exceeded.)
      … the same pair for every other tab
```

`fixtures/tabs.html` is a Gradio-shaped tab strip, reduced from a real Gradio 5
app. Each tab is skipped **twice**, because `explore-nav.mjs` collects the same
strip as two kinds of target, and each kind fails differently:

| Path | Selector it uses | What happens |
|---|---|---|
| `kind=tab` (`explore-nav.mjs:85`) | `[role="tab"]` — unique | **clicks fine**, then the screen is thrown away |
| `kind=card` (`explore-nav.mjs:110`) | `button.tabbtn` — matches 8 | `.first()` hits the decoy → 8s timeout |

**Cause 1 — the hidden duplicate strip.** Gradio renders the tab bar twice: once
`aria-hidden` + `visually-hidden` to reserve layout width so the strip does not
reflow when the selected tab goes bold, and once for real. Both copies carry the
same hashed class (`svelte-11gaq1` in the real app). The decoy is 1px tall, so
`isVisible()` returns **true** — it has a client rect — but the actionability
check never passes, which is why the failure is a bare 8s timeout with no useful
message. The probe's own visibility filter (`r.height < 4`, `probe.mjs:50-55`)
correctly drops the decoys from the *reported list*, so this looks fine right up
until the selector it handed back is re-resolved with `.first()` in
`explore.mjs:142`.

**Cause 2 — `signature()` is too coarse.** This is the one that matters, because
the tab path already clicks successfully:

```js
// core/explore.mjs:42-44
signature(probe) = [copy.title, copy.h1?.[0], copy.h2?.[0], probe.buttons.length].join('|')
```

Gradio puts the app name **above** the tab strip, so `title` and `h1[0]` are
identical on every tab; there are no h2s; the button count does not move. Every
tab therefore hashes to the home screen and is discarded as "pressing it changed
nothing on the page" — even though the panels differ completely. Measured on the
real app: h3 headings and input counts vary per tab (5, 6, 2, 7, 7, 2, 0 inputs),
and `signature()` looks at neither.

**Both are fixed.** `signature()` now also reads `h3?.[0]` and the per-kind
control counts (kinds counted separately, so three checkboxes do not collide
with three radios); `probe.mjs`'s `sel()` now proves every strategy unique the
way `probe-controls.mjs` does, with a `tag.class[role="…"]` step before the
positional fallback — a shared class is still the best *handle* a tab strip has,
it just is not unique on its own. `core/explore.test.mjs` pins the first at the
pure seam; `nav` is the only coverage the second can have, because it runs
inside `page.evaluate`.

Two more rules came out of the same fixture, both in every in-page collector:

- **`visible()` now rejects anything under `[aria-hidden="true"]` or `[inert]`.**
  Checking an element's own box is not enough — a "visually hidden" wrapper
  clips its children to nothing while they keep a full-size box, so a decoy
  button measures 33px tall and is still unreachable. aria-hidden is the author
  saying this subtree is not for users, which is exactly the question being
  asked, so it is trusted.
- **A shared class beats a positional path when the label disambiguates it.**
  `sel()` tries `tag.class` filtered by the element's own text before falling
  back to `nth-child`. This is not tidiness: a path is captured at probe time
  and clicked later, and Gradio rebuilds its DOM on every tab switch, so the
  indices point at whatever moved into that slot. Going straight to a path made
  a previously-clickable footer button start timing out. The text check counts
  aria-hidden twins deliberately — excluding them would return a selector whose
  `.first()` is the decoy, which is the bug the uniqueness proof exists to stop.

**Every target was collected from the front door.** `exploreApp` probes for
targets once, on the home screen, so each selector describes the home DOM and
anything that left home must go back before the next target is tried. Only
`card` did; a lone `forward` button did not, so buttons belonging to the first
tab were clicked while the walk sat on the last one — two more 8s timeouts
reported as `could not open` for buttons that click fine from home. `needsHome()`
now covers both, and a tab is still exempt (it lives on the screen it switches,
and going home would undo the one before it).

The guard it replaced was `page.url() !== url`, which is silent on any app that
switches screens without navigating: after six tab switches the page is plainly
not home and the URL still says it is. `atHome` is set by what the walk *did*.
The return-home also happens **before** the before-and-after probe, or a card is
compared against a screen the walk was about to leave and always looks like it
changed something.

Measured on the real 7-tab Gradio app, before → after: **1 screen, 1 chapter,
15 beats and 9 stalled targets → 9 screens, 7 chapters, 33 beats and none**.
Five `tabTo` beats could not previously be planned at all.

**Why you care even if you never touch a Gradio app:** the symptom is a tour
that exits **0**, writes a valid profile, passes `doctor`, and films one screen.
Nothing reports a problem. The `picker:` line in a `smoke` run shows it —
`distill · 1:30, 1 screen` is a real profile scaffolded from a 7-tab app.

Screenshots land in `.claude/skills/run-cofisample/out/` (gitignored — they capture
whatever profile is selected, **including the live webcam preview** in the
narration panel). **Look at them.** A render that produced a blank frame exits 0.

`shoot` takes any URL and is the fastest way to see a page — nothing in
`npm test` executes `web/*.js`, so the browser is the only way to check the UI.

## The help path

```bash
node .claude/skills/run-cofisample/driver.mjs help    # ~10s, part of smoke
```

`fixtures/help.html` against `core/evidence.mjs`. What narration quotes when it
says what a button *does* rather than "one click, and it is done": the `title`
tooltip, the `aria-describedby` sentence, the hint beside a field, and the
paragraph under a heading.

Here rather than in `npm test` for the usual reason — `collectCopy` is serialised
into the browser, so the test runner never executes a line of it.

The failure mode is **attribution, not crashing**. A hint taken from the wrong
element gives a control a fluent, confident, false description in the
application's own voice, and nothing downstream can tell that it is wrong: the
render succeeds, the caption fits, the video ships. Both bugs this was written
against were that, and neither was visible to a green suite:

| Wrong | What it produced |
|---|---|
| `parentElement.querySelector('[class*="help"]')` — reads as "beside the control", is really the parent's whole subtree, and for a button in `<body>` that is the page | a search field's hint narrated over a press of **Run**, three sections away |
| `describes()` comparing by substring | "**Runs** every agent in the swarm" rejected for the label "Run", because `"runs"` contains `"run"` — the best sentence on the page dropped as a repeat |

A third of the same family lived in the writer, not the collector, and only
showed up in a real tour: `helpFor` matched by containment, so `"Deploy again"`
narrated **Deploy**'s tooltip. Word-set equality now, which still matches
`"🚀 Deploy →"` to `"Deploy"` and refuses two different labels.

`--read-help` is the opt-in half: the tour reads the app's own Help or Docs page
for prose about the product, then returns to where it was. The fixture's Docs
link is deliberately a page that does not exist, so the run also exercises the
path where reading fails and the tour carries on regardless.

## Run (human path)

```bash
./scripts/cofisample up web      # UI on :4180, detached, survives the terminal
./scripts/cofisample up serve    # preview player for the current profile
./scripts/cofisample servers     # what is running, and where it landed
./scripts/cofisample stop all
```

`node cli.mjs web` in the foreground works too and blocks until Ctrl-C.

## Test

```bash
npm test                                # 504 tests, ~0.5s, no browser or API key
node --test core/fit.test.mjs           # one file
```

The suite covers the pure logic. It does **not** execute `web/*.js` or anything
inside `page.evaluate` — that is what the driver is for.

## Gotchas

- **`doctor` passes with the app down.** It validates the profile and toolchain,
  not that the target is up. `capture` then dies with
  `net::ERR_CONNECTION_REFUSED`. Start the app first — the driver does.
- **A failed capture poisons `work/`.** It leaves a `timeline.json` with 0 beats,
  which the next stage consumes without complaint. Wipe `work/` before retrying;
  the driver wipes it every run.
- **`build` fails on the demo profile without Kokoro.** `profiles/demo-app`
  pins `provider: 'local'` (Kokoro + ~300MB of models), and cofisample refuses to
  substitute a provider silently — so `build` dies at narrate. The driver runs
  the stages individually and renders `--no-audio` instead. To get audio:
  install Kokoro, or `node cli.mjs narrate --profile P --provider say`
  (macOS only — `say.mjs` returns false on any other platform).
- **A stale `work/narration.m4a` truncates the render.** `render.sh` muxes it
  when present; if it was built against a different capture the mux cuts the
  video to the audio's length. cofisample catches this and refuses with the drift
  in seconds — re-run `narrate`, or render `--no-audio`.
- **`timeout(1)` does not exist on macOS.** Do not use it in scripts here.
- **Poll for readiness, never sleep.** `python3 -m http.server` did not answer
  within 1.5s on the first attempt and did on the second.
- **`shoot`'s second argument is a bare filename, not a path.** It is joined
  onto `out/`, so passing `.claude/skills/run-cofisample/out/x.png` writes
  `out/.claude/skills/run-cofisample/out/x.png` and reports success. Pass `x.png`.
- **`$?` after a pipe is the pipe's status.** `driver.mjs … | tail` reports
  `tail`'s exit code, which is always 0. Redirect to a file if you need the
  driver's.
- **`could not open (Timeout 8000ms)` usually means the walk is standing in the
  wrong place, not that the control is broken.** Targets are collected once from
  the home screen; a `card` or `forward` tried from somewhere else is being
  clicked on a page that may not render it. Check `needsHome()` before assuming
  the selector is wrong.
- **A tour that films one screen still exits 0.** A lost screen is silent: the
  profile is written, `doctor` passes, the video renders. `N screen(s) toured`
  and the `skipped` list under it are the only signal — read them. `1 screen`
  from a multi-tab app means navigation failed, not that the app is simple.
- **`isVisible()` is not "clickable".** An element with a client rect is visible
  to Playwright even at 1px under something else; the click then dies on the
  actionability check with nothing but `Timeout 8000ms exceeded`. When you see
  that timeout on an element the probe swears is there, count how many things
  the selector matches before assuming the selector is wrong.
- **A control's label is rarely inside the control.** A checkbox in a table is
  labelled by its ROW; one in a flex `<label>` renders the input as line 0 and
  the words as line 1; a native radio contains no text at all — the words are in
  the wrapping label. Every one of these was a real app reporting `null`.
- **A per-beat log line is not evidence that the DOM changed.** One `check` run
  logged `already checked — left as it is` while the extracted frames show the
  box flipping false→true inside that same beat. It did not reproduce in four
  subsequent runs, and the end state was correct both times — but it is the
  reason `controls` extracts a frame instead of grepping the log. To check any
  beat yourself, `work/timeline.json` gives every beat's start/end and:
  ```bash
  ffmpeg -v error -ss 9.0 -i work/base.webm -frames:v 1 -y /tmp/f.png
  ```
- **`./scripts/cofisample tour` does not exist — use `node cli.mjs tour`.** `tour`
  is a first-class command in `core/flags.mjs`, but the shell wrapper neither
  dispatches it nor lists it in `help`; you get `Unknown: tour` followed by the
  full usage block, which reads like the command was removed. Same for anything
  else added to `flags.mjs` without touching the wrapper — the two are not
  generated from one list, which is the duplication `core/flags.mjs` exists to
  prevent everywhere else. `driver.mjs` goes through `cli.mjs` for this reason.
- **`tour` registers what it scaffolds.** A tour run against a scratch directory
  leaves an entry in `~/.cofisample/registry.json` and in the web UI's picker,
  pointing at a path that may not survive a reboot. `driver.mjs` cleans up its
  own with `node cli.mjs apps --rm hc-controls`; do the same for yours, or
  `node cli.mjs apps --prune`.
- **`--out` is not `--dir`.** `tour` writes a profile with `--dir`; `--out`
  belongs to `present` and `login`. cofisample's error names the right flag, which
  is faster than reading `--help`.
- **`node cli.mjs apps --json` returns a bare array**, not `{apps: […]}` — the
  shape in `~/.cofisample/registry.json` is the other one.
- **Ports move under you.** A busy default is moved off (`4180` → `4181`) and
  the real URL is printed; a port passed with `--port` fails loudly instead.
  `./scripts/cofisample servers` reports where things actually landed.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `net::ERR_CONNECTION_REFUSED at http://localhost:5170/` | Nothing is serving the demo app. `python3 -m http.server 5170 --directory examples/demo-app`, or use the driver. |
| `tts: provider "local" is not usable here` | Kokoro models absent. Render `--no-audio`, or `--provider say` on macOS. |
| `narration.m4a was built against a 62.52s base but this one is 81.52s` | Stale narration from an earlier capture. `node cli.mjs narrate --profile P`, or render `--no-audio`. |
| `base.degapped.mp4 exists but timeline.json is not marked degapped` | Leftover cut from another run. `node cli.mjs degap --profile P`, or delete the file. |
| `unknown action(s): …` | A beat names an action no built-in or profile provides. Check `resolveActions` in `actions/builtin.mjs`. |
| `0 beats, ?s, 0 failed` then a crash | The poisoned-`work/` case above. Delete `work/` and re-run. |
| Driver reports `demo app never answered` | Port 5170 held by something else — `lsof -nP -iTCP:5170 -sTCP:LISTEN`. |
| `controls` reports `probe did not emit JSON` | `probe` printed a diagnostic before the object, or died. Run `node cli.mjs probe --url http://localhost:5171/controls.html` directly and read it. |
| `Unknown: tour` from `./scripts/cofisample` | The wrapper does not forward it. `node cli.mjs tour …`. |
| `skipped X — could not open (locator.click: Timeout 8000ms exceeded.)` | The selector matches more than one element and `.first()` picked an unclickable one. `node cli.mjs probe --url URL` and look for a repeated `selector`. |
| `skipped X — pressing it changed nothing on the page` on a screen that plainly changed | `signature()` (`core/explore.mjs:42`) only reads title, h1, h2 and button count. An app whose headings are h3, or whose title sits outside the switched region, hashes identically on every screen. |
| `tour` reports `1 screen` for an app with tabs | Both of the two rows above. `driver.mjs nav` reproduces it in isolation. |
| A screen the tour reached is skipped from a second route as `could not open` | The walk did not return home first — `needsHome()` in `core/explore.mjs`. |
| `controls` fails with `0 checkboxes` | The fixture is not being served. `curl -s localhost:5171/controls.html \| head -3`; the driver serves `fixtures/`, not the repo root. |
