---
name: run-herocap
description: Build, run, smoke-test and screenshot herocap — the CLI video pipeline, the web UI on :4180, the preview player on :4173, and the control-driving path (checkboxes, radios, selects, graph connections) against a bundled fixture. Use when asked to run herocap, start the web UI, render or preview a video, screenshot the UI or player, verify the pipeline end to end, or check that herocap can find and drive an app's controls.
---

# Running herocap

herocap records a **live web application** and composites it into a captioned
video. That makes "run it" three things: an app to film, a pipeline over that
app, and two browser surfaces that only exist while a server is up.

All of it is driven by **`.claude/skills/run-herocap/driver.mjs`**. It is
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
node .claude/skills/run-herocap/driver.mjs smoke
```

Took **2–3 min** here, from a wiped `work/`. Real output, verbatim:

```
herocap smoke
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

OK
```

The `picker:` line lists whatever profiles are registered on the machine, so it
differs from run to run — `cofiswarm` and `localhost` above are local to this
checkout.

Pieces, when you want one:

```bash
node .claude/skills/run-herocap/driver.mjs pipeline    # capture → render only
node .claude/skills/run-herocap/driver.mjs player      # preview + screenshot
node .claude/skills/run-herocap/driver.mjs ui          # web UI + screenshot
node .claude/skills/run-herocap/driver.mjs controls    # checkbox/radio/select/graph path
node .claude/skills/run-herocap/driver.mjs serve-demo  # just the app to film (blocks)
node .claude/skills/run-herocap/driver.mjs shoot http://localhost:4180/ ui.png
```

## The controls path

`profiles/demo-app` is buttons and text. Nothing in it reaches
`core/probe-controls.mjs`, `core/plan-controls.mjs` or
`actions/interact.mjs` — so before `controls` existed, the entire
find-and-drive-a-control half of herocap had **no runtime coverage at all**,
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

**Read the state line in the final frame — it is the assertion.** The fixture
prints its own state as JSON, so `{"cache":true,…,"roles":4,"wires":1}` says
what herocap actually drove without trusting a log line. Expect the "Delete
documents" row to stay **unticked in both columns**: that is the refusal in
`core/refusals.mjs` working, and it is the one thing in the frame that proves
the refusals are live rather than merely tested.

Every usable control gets a beat now — a page with eight checkboxes yields
eight `check` beats, and `core/fit.mjs` decides which survive `--target`. If
you see one beat per *kind*, you are on an old build.

Screenshots land in `.claude/skills/run-herocap/out/` (gitignored — they capture
whatever profile is selected, **including the live webcam preview** in the
narration panel). **Look at them.** A render that produced a blank frame exits 0.

`shoot` takes any URL and is the fastest way to see a page — nothing in
`npm test` executes `web/*.js`, so the browser is the only way to check the UI.

## Run (human path)

```bash
./scripts/herocap up web      # UI on :4180, detached, survives the terminal
./scripts/herocap up serve    # preview player for the current profile
./scripts/herocap servers     # what is running, and where it landed
./scripts/herocap stop all
```

`node cli.mjs web` in the foreground works too and blocks until Ctrl-C.

## Test

```bash
npm test                                # ~460 tests, ~1s, no browser or API key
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
  pins `provider: 'local'` (Kokoro + ~300MB of models), and herocap refuses to
  substitute a provider silently — so `build` dies at narrate. The driver runs
  the stages individually and renders `--no-audio` instead. To get audio:
  install Kokoro, or `node cli.mjs narrate --profile P --provider say`
  (macOS only — `say.mjs` returns false on any other platform).
- **A stale `work/narration.m4a` truncates the render.** `render.sh` muxes it
  when present; if it was built against a different capture the mux cuts the
  video to the audio's length. herocap catches this and refuses with the drift
  in seconds — re-run `narrate`, or render `--no-audio`.
- **`timeout(1)` does not exist on macOS.** Do not use it in scripts here.
- **Poll for readiness, never sleep.** `python3 -m http.server` did not answer
  within 1.5s on the first attempt and did on the second.
- **`$?` after a pipe is the pipe's status.** `driver.mjs … | tail` reports
  `tail`'s exit code, which is always 0. Redirect to a file if you need the
  driver's.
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
- **`tour` registers what it scaffolds.** A tour run against a scratch directory
  leaves an entry in `~/.herocap/registry.json` and in the web UI's picker,
  pointing at a path that may not survive a reboot. `driver.mjs` cleans up its
  own with `node cli.mjs apps --rm hc-controls`; do the same for yours, or
  `node cli.mjs apps --prune`.
- **`--out` is not `--dir`.** `tour` writes a profile with `--dir`; `--out`
  belongs to `present` and `login`. herocap's error names the right flag, which
  is faster than reading `--help`.
- **`node cli.mjs apps --json` returns a bare array**, not `{apps: […]}` — the
  shape in `~/.herocap/registry.json` is the other one.
- **Ports move under you.** A busy default is moved off (`4180` → `4181`) and
  the real URL is printed; a port passed with `--port` fails loudly instead.
  `./scripts/herocap servers` reports where things actually landed.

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
| `controls` fails with `0 checkboxes` | The fixture is not being served. `curl -s localhost:5171/controls.html \| head -3`; the driver serves `fixtures/`, not the repo root. |
