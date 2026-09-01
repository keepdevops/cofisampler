# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm test                              # the whole suite (~460 tests, node:test)
node --test core/fit.test.mjs         # one file
node --test --test-name-pattern "shortening" core/fit.test.mjs   # one test

./scripts/cofisample help                # every command, grouped
./scripts/cofisample doctor --profile P  # validate a profile + toolchain, records nothing
./scripts/cofisample build  --profile P  # capture → degap → overlay → narrate → render
node cli.mjs <command> [flags]        # same CLI without the shell wrapper

./scripts/cofisample up web              # browser UI, detached (stop web | servers)
./scripts/cofisample up serve            # preview player for the current profile
```

Requires Node >= 18, a Chromium (Playwright cache or local Chrome, found
automatically), and `ffmpeg`/`ffprobe` with `libx264` + `libvpx-vp9`.

**macOS and Linux both.** Almost nothing is platform-specific, because the
pipeline drives a headless Chromium and shells out to ffmpeg — the one real
switch is `core/tts/say.mjs`, which refuses on non-darwin and names the fix
rather than silently substituting a voice.

The exception is filming an application that is already **on screen** in a
logged-in graphical session, where Chromium must attach to a real display
instead of starting its own. On Wayland that needs the display number and X
authority cookie Mutter picked this session, and both move:

```bash
./scripts/cofisample-xwayland.sh          # the Linux entry point — see its header
```

Its header explains what it reads and why, and documents a bug in its final
line that has not been fixed because guessing the intended command would be
worse than naming it.

Run `doctor` before `capture`. It catches a bad selector, a missing binary or an
action typo in a second rather than 40s into a recording.

## The central inversion

**The engine knows nothing app-specific.** Everything about a particular
application lives in a *profile* directory: `profile.mjs` (name, ready selector,
optional custom actions/hooks) plus `beats.json` (the script — copy, timing,
order). Nothing in `core/` should ever grow a branch for a named application.

`beats.json` is the single source of truth for what the video says and how long
it lasts. Editing captions in code instead of there is the wrong layer.

A profile's `actions` are merged **over** the built-ins (`resolveActions`), so an
app can override a built-in it needs to special-case. That is the escape hatch
for anything the declarative actions cannot express — a login handshake, a
streamed response, a bespoke drag gesture.

## Pipeline stages hand off through files

`work/` is the contract between stages, not function calls:

```
capture  → work/base.webm, work/timeline.json
degap    → work/base.degapped.mp4, re-timed timeline.json (degapped: true)
overlay  → work/overlays/*.png, filters.txt, chapters.json
narrate  → work/narration.m4a + narration.json, dist/hero.srt + .vtt
render   → dist/hero.{mp4,webm,av1.webm}, poster.jpg, manifest.json
```

Because stages are re-runnable independently, **every consumer checks that what
it found belongs to this run.** `render.sh` refuses a `base.degapped.mp4` whose
timeline is not marked degapped, and refuses a `narration.m4a` whose recorded
base duration disagrees with the video by more than 0.5s. `narrate.mjs` refuses a
stale cut the same way; `app-summary.mjs` distrusts a timeline whose beat ids no
longer match `beats.json`.

Preserve this pattern when adding a stage. A silent mismatch here produces a
video whose captions are desynced or whose picture is truncated to the length of
a leftover audio track — and it looks like a success.

## The seam repeated four times

`core/tts/`, `core/asr/`, `core/llm/` and `core/script/` are the same shape: an
`index.mjs` registry plus one module per implementation, each exporting

```
name, available(config), unavailableReason(config), <do the thing>(...)
```

`resolveX(requested, config, extra)` takes a name or `'auto'`, and **throws
naming the fix rather than silently falling back** — a run that quietly used the
free voice instead of the paid one ships a public video in the wrong voice.

`core/llm/` is the one all model calls go through; nothing else names a vendor.
`compatible.mjs` (any OpenAI-shaped `/chat/completions`) is tried *before* the
cloud engines on purpose: setting `COFISAMPLE_LLM_URL` is deliberate, an exported
`ANTHROPIC_API_KEY` often is not, and a local-first user must not have their
screens sent to a vendor by accident. Adding a vendor should usually mean adding
nothing — profiles can also supply an engine object directly.

## Two boundaries that are security, not style

**`core/flags.mjs`** is the single source of truth for the CLI: every command,
flag, type and help line. Parsing (`args.mjs`) and `--help` both read it, so a
flag cannot exist in one and not the other. Add flags there, never in `cli.mjs`.

**`core/server-run.mjs`'s `OPTIONS`** is the browser's allowlist. Values from the
web UI become `spawn` argv, so each has a validator that **refuses** rather than
clamping or dropping. Every option a stage declares must have an entry — a test
asserts this. A `-`-leading value must never survive; a regex like
`/^[\w-]+$/` lets `--profile` through because `-` is inside the class.

## What cofisample will and will not press

Autonomous exploration is deliberately *permissive*, and the rules live in four
files. Only the first owns a list — the others import it:

- `core/refusals.mjs` — the whole refusal list; the other three import it
- `core/explore-nav.mjs` — what counts as navigation; links, tabs and card grids
- `core/navigate.mjs` — vets an LLM's chosen control against the page and the
  refusal lists. **The model proposes; code disposes.** It widens what cofisample
  *notices*, never what it *does*
- `core/plan-controls.mjs` — a beat for every checkbox/radio/select/connection

**cofisample presses things — that is the product.** A hero video of an agent
platform that never clicks "Launch Agent Swarm" is a tour of a settings page, so
Deploy, Run, Generate, Submit and Create are all pressed by default. Exploration
follows links, tabs *and* card grids, and every screen contributes a press.

`core/refusals.mjs` holds the entire refusal list, and every path that can
operate a control imports it — `navigate.mjs` (LLM), `plan.mjs` (the per-screen
press), `plan-controls.mjs` (ticking), `explore-nav.mjs` (navigation). Three
copies used to exist and had drifted: only the navigate copy had the
consequential verbs, so a `--allow-click` tour pressed "Deploy to production"
while the docs promised it would not. One module is what makes "cofisample refuses
X" a statement about cofisample rather than about one code path.

Three things are refused, each because it breaks the **recording**, not because
it is momentous:

| Refused | Why |
|---|---|
| log out, sign out, exit | session ends; every later beat films a login screen |
| delete, destroy, reset, deactivate | what later beats were anchored to stops existing |
| pay, purchase, buy, checkout | money leaves an account; no re-run recovers it |

Two properties are load-bearing. **Anchored** — `^delete\b` refuses "Delete
workspace" and permits "Deleted items", which is a destination. And matched
against **`bareLabel()`**, because `/^delete/` never matches `"🗑 Delete"`; that
gap once let the most consequential control on a screen through.

`restore defaults` / `revert to defaults` sit under DESTROYS for a reason worth
keeping: they destroy nothing *named*, so they read harmless, and they undo every
configuration beat filmed before them. A real tour pressed one fourth of five and
the closing beat then demonstrated adding an agent to an empty workspace. Kept
narrow — "Restore from backup" and "Restore session" still get pressed.

Resist widening this further. Every entry costs a capability the video was
supposed to show, and the pressure is always toward caution. Reach for `--refuse`
at the call site before adding a fourth pattern here.

Nothing invents a selector. A beat that cannot be anchored to something a probe
actually saw is skipped and reported.

**A selector must resolve to exactly one element, and `sel()` in
`core/probe-controls.mjs` proves it before returning one** —
`querySelectorAll(s).length === 1 && [0] === el`, then fall through to the next
strategy. This reads like belt-and-braces and is not. When uniqueness was merely
assumed, every strategy still *returned* something plausible: four React Flow
handles all answered to `div.react-flow__handle`, produced the identical dedupe
key `${selector}|${text}`, and collapsed to one port in `take()`. One port is
below the two `pickConnection` needs, so **no connection could ever be filmed on
a node editor** — no error, no warning, just a beat that was never planned. The
same bug hid every column but the first of a role matrix. Add a strategy there
and check it the same way; do not add a per-library special case.

## Length is predicted, not measured after the fact

`core/duration.mjs` predicts a video's length from beats + pacing, calibrated
against real recorded runs (tests assert it reproduces committed timelines).
That is what makes `--target` a fast local loop instead of a render-and-measure
cycle. Its constants are measured — change one only with a recording to justify
it, and note that `goto` skips the settle pause.

`core/fit.mjs` hits a target by squeezing holds first and dropping beats only
once holds are at their floor, ordered by each beat's `weight`. In a tour,
`plan.mjs` weights screens in descending order, so a shorter cut degrades the way
a person would shorten it.

**A beat is never dropped alone.** `needs` names a prerequisite, and fit removes
dependants transitively. This is not tidiness — fit dropped a card click to
reach 1:30 and kept the "Configure Agents" step after it, which is *disabled*
until a card is chosen, so the surviving beat could only ever fail and it took
the beat after it down too. Three chains carry it today: route step → previous
route step, a press → the beat that arrives at its screen, and an `awaitResult`
→ the press that produces the result. Any new beat that assumes an earlier one
must say so, because dropping is coarse and will eventually reach it.

**Order matters: explore → plan → fit → *then* write dialogue.** Fitting first is
what lets the length reach the words: each beat gets a word budget from its final
on-screen time. Fit afterwards and narration written for two minutes gets sped up
to 1.35× to fit thirty seconds.

## Dialogue is two tracks

`caption` is burned into the picture (≤52 chars — most feeds autoplay muted);
`narration` is spoken over the same beat and carries the detail the caption had
no room for. `narration: false` keeps a beat silent; absent, it falls back to the
caption (`subtitles.mjs:spokenText`). A writer may only set `caption`,
`narration`, `chapter` and a `type` beat's text — `core/script/apply.mjs` is a
whitelist, so a bad generation can write a poor caption but never a broken
selector.

## Gotchas worth knowing before you hit them

- **In-page collectors must be self-contained.** Anything handed to
  `page.evaluate` is serialised into the browser, where module scope does not
  exist. A module-level `const` referenced inside is a `ReferenceError` at probe
  time, not a build error. Declare constants *inside* the function.
- **`/api/run` streams SSE, not JSON.** Use `runStage` in `web/runner.js`; a bare
  `fetch(...).json()` fails.
- **`web/*.js` and in-page collectors never execute under `npm test`.** Real
  confidence there means driving a browser — `playwright-core` is already a
  dependency and works for this.
- **Never duplicate a list that already exists.** `doctor.mjs` once carried a
  hand-written copy of the action names and rejected working profiles the moment
  new actions were added.
- **Verify a refactor by running it, not by syntax.** Files here are split to stay
  near ~300 LOC (`explore` / `explore-nav` / `explore-walk`, `plan` /
  `plan-screen` / `plan-controls`, and the shared `native-*` layer under
  `core/driver/` that both native drivers use). Moving code by line ranges has
  silently dropped a `return`, leaving a handler that reported a 409 and then did
  the work anyway — valid syntax, passing tests, wrong behaviour.

## Working on this repo with Claude Code

**`/run-cofisample`** (`.claude/skills/run-cofisample/`) builds, runs and screenshots
the whole thing headlessly — pipeline, web UI and preview player — against the
bundled demo app, so it needs nothing of yours running:

```bash
node .claude/skills/run-cofisample/driver.mjs smoke        # 60–70s, exit 0/1
node .claude/skills/run-cofisample/driver.mjs shoot URL out.png
```

Its `SKILL.md` carries the traps that only show up when you actually run the
pipeline — `doctor` passing with the app down, a failed capture poisoning
`work/`, the demo profile's pinned Kokoro voice failing `build`.

Slash commands live in `.claude/commands/` and are tuned to this codebase:

| | |
|---|---|
| `/grill-me` | interview an idea to a shared understanding; reads the code instead of asking what the code already says |
| `/to-spec` | write that understanding up as a spec — no second interview |
| `/to-tickets` | break it into vertical slices, riskiest assumption first, with blocking stated |
| `/tdd` | drive it test-first, starting from the refusals |
| `/improve-codebase-architecture` | duplicated knowledge, untestable rules, silent failures, unchecked trust |

Where the other capabilities actually bite here:

- **Plan mode** — worth it for anything crossing the probe → plan → fit → write
  chain, because those four have an order that matters and a wrong order is only
  visible in the finished video.
- **Sub-agents** — parallelise per *profile* or per *screen*; they share nothing.
  Do not parallelise pipeline stages: they hand off through `work/` and two
  writers will corrupt a timeline.
- **Vision** — the fastest way to check a render. `dist/poster.jpg` is a frame of
  the real composite; reading it catches a caption overlapping a control, or a
  title card showing an internal slug, in one look. Screenshots from
  `playwright-core` do the same for the web UI, which no test executes.
- **Extended thinking** — the duration model, the fit algorithm and the refusal
  lists are where a wrong answer is expensive and quiet. Spend budget there
  rather than on plumbing.
- **Headless / CI** — `npm test` needs neither a browser nor a key; every API
  key path degrades to an offline default (`--writer heuristic`, `--provider
  say`). A CI run that touches `capture`, `render` or the web UI needs Chromium
  and `ffmpeg`, and cannot run against a live app.
- **Hooks** — none configured. A `PostToolUse` hook running `npm test` after
  edits to `core/**` would fit; it is not set up, so tests are run explicitly.
- **MCP** — none configured for this repo. Chrome automation, when connected, is
  the only way to exercise `web/*.js`.

Default branch is `main-1`. Commit only when asked.

## Style

Comments explain *why*, especially when the code refuses something or looks
over-careful — most guards here exist because the obvious version produced a
broken video. Error messages name the fix, not just the fault.
