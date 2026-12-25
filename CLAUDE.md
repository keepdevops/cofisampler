# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm test                              # the whole suite (~2,340 tests, node:test; a test stuck 60s fails by name)
npm run typecheck                     # tsc --checkJs over the policy path
node --test core/fit.test.mjs         # one file
node --test --test-name-pattern "shortening" core/fit.test.mjs   # one test

./scripts/cofisample help                # every command, grouped
./scripts/cofisample doctor --profile P  # validate a profile + toolchain, records nothing
./scripts/cofisample build  --profile P  # capture → degap → overlay → narrate → render
node cli.mjs <command> [flags]        # same CLI without the shell wrapper

./scripts/cofisample up web              # browser UI, detached (stop web | servers)
./scripts/cofisample up serve            # preview player for the current profile

./scripts/cofisample tour --url U --third-party   # tour a site you do not own
./scripts/cofisample revoice --profile P --voice V   # swap the voice, no re-capture
```

Requires Node >= 22, a Chromium (Playwright cache or local Chrome, found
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
capture  → work/base.webm, work/timeline.json, work/effects.json
degap    → work/base.degapped.mp4, re-timed timeline.json (degapped: true)
overlay  → work/overlays/*.png, filters.txt, chapters.json
narrate  → work/narration.m4a + narration.json, dist/hero.srt + .vtt
render   → dist/hero.{mp4,webm,av1.webm}, poster.jpg, manifest.json
stamp    → dist/hero.* become symlinks to hero-<stamp>.*, archive/<stamp>/ a copy
```

**Never write through a stamped link.** After a run, `dist/hero.mp4` (and the
poster and subtitles) are symlinks to that run's files; opening one for writing
overwrote the previous run's `hero-<stamp>.mp4` in place. Every writer of a
linked name drops the link first — `freshOutput()` in `core/stamp.mjs`, and the
loop at the top of `render.sh` — removing links only, never a real file.

Because stages are re-runnable independently, **every consumer checks that what
it found belongs to this run.** `render.sh` refuses a `base.degapped.mp4` whose
timeline is not marked degapped, and refuses a `narration.m4a` whose recorded
base duration disagrees with the video by more than 0.5s. `narrate.mjs` refuses a
stale cut the same way; `app-summary.mjs` distrusts a timeline whose beat ids no
longer match `beats.json`.

Preserve this pattern when adding a stage. A silent mismatch here produces a
video whose captions are desynced or whose picture is truncated to the length of
a leftover audio track — and it looks like a success.

`revoice` is `narrate` + `render` over a `work/` it reads and never writes, so
the drift guard in `render.sh` is satisfied by construction rather than
bypassed — the new narration is measured against the same cut the old one was.
It renders mp4 only unless `--all`; WebM and AV1 are for publishing, which is
`build`. `--save` writes the voice into the profile, and only after the render
succeeds.

`script --from-take` rewrites dialogue from `work/effects.json` — what each
state-changing beat was filmed doing — instead of re-probing the app. It refuses
effects whose `run` differs from `timeline.json`'s, and a take that did not film
every beat. It never changes typed text (already on camera), and never replaces
a line a person edited: writers record hashes in `dialogue.generated.json`
beside the profile, and a profile without one is treated as entirely
hand-edited until `--overwrite` / `--overwrite-beats`. Then overlay → narrate →
render; no re-capture. Like `script`, it is never part of `build`.

## The seam repeated four times

`core/tts/`, `core/asr/`, `core/llm/` and `core/script/` are the same shape: an
`index.mjs` registry plus one module per implementation, each exporting

```
name, available(config), unavailableReason(config), <do the thing>(...)
```

`resolveX(requested, config, extra)` takes a name or `'auto'`, and **throws
naming the fix rather than silently falling back** — a run that quietly used the
free voice instead of the paid one ships a public video in the wrong voice.

### Voice rosters include gender and locale

Every provider's `voices()` now returns `{ id, gender, locale }[]` instead of `string[]`.
`gender` is `'female'` | `'male'` | `'unknown'`; `locale` is BCP-47 (`en-US`) or `null`.
**Gender is never inferred from a voice's name.** Kokoro's ids contain both facts
(`af_heart`), so they are readable without a list. macOS `say` ships 184 voices named
only — guessing gender from "Alice" or "Soumya" would be confident and wrong, and
a misgendered filter is worse than an absent one (the user will filter and never see
what it hid). `core/tts/voice-info.test.mjs` pins every `say` voice to `'unknown'` so
a future name table turns the test red. Cloud engines publish neither fact, so they
report `gender: 'unknown'` and `locale: null` — absent and unknown are different
values on purpose, and neither is `''`. `unknown` is an answer, not a gap — the same as an empty roster
meaning "name one yourself".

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

### On a site cofisample does not own, all of that inverts

A profile with `kind: 'third-party'` (from `--third-party` on `tour` or `init`)
replaces the denylist with an **allowlist**: nothing is pressed unless it
provably only changes what you see, and `workBoost` gives way to `viewBoost` so
"Submit" and "Send" stop being hunted as the hero shot. The reason is not
squeamishness — on your own app "Deploy" is the shot, and on a listings site the
same instinct presses "Contact agent" and mails a stranger.

`VIEW_ONLY` carries the verbs and **must stay generic UI English**. It shipped
for a day with `map`, `photos`, `gallery` and `street view` in it — one
industry's nouns wearing a general rule's clothes, which is the same mistake as
a branch in `core/` for a named app: it grants nothing on the next site, which
sells insurance. Domain vocabulary is the STRUCTURAL half's job and needs no
list. A "Photos" tab carries `role="tab"`; a "Map" view is a link. When a noun
is tempting in the verb list, the structural rule is what wants extending.

Transmitting structure **overrides** view-only wording: a control in a form
carrying an email, tel or password field is refused whatever its label, which is
what catches a lead-capture form whose button says "Search homes near me".

**A missing field reads as "no", not "unknown"** — which is how this inverted
once already. Structure is collected by three separate in-page collectors that
cannot import each other, and when only `probe-controls.mjs` carried the fields,
every button, tab and nav target arrived at `mayOperate` as a bare label: the
disclosure was refused, the chevron was refused, and the lead form was pressed.
`mayOperate` now refuses an incomplete descriptor outright and says which
collector is short, and `collectors.test.mjs` reads all three as text so one
cannot grow a field the others lack. Do not answer that error by widening a
rule; answer it by writing the whole descriptor.

Third-party mode is logged out, public pages, human pace. cofisample does not
defeat bot detection: `challengeVerdict` in `core/access.mjs` refuses a captcha
page rather than filming forty seconds of one — that failure is silent
otherwise, because a challenge page captures perfectly. `core/consent.mjs`
dismisses a cookie wall BEFORE the ready check and outside the beat system, for
a reason worth keeping: the allowlist would correctly refuse "Accept all
cookies", and every frame would then film through the wall.

A tour also writes `dist/analysis.md` — screens, navigation, search vocabulary
and the conversion surface. That last section is the refusals, listed: naming
every control that would reach a person is a side effect of not pressing them.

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
- **In-page collectors never execute under `npm test`.** (`web/*.js` now has ten
  `web/*.test.mjs` files, which do run; the browser half is still uncovered.) Real
  confidence there means driving a browser — `playwright-core` is already a
  dependency and works for this.
- **Never duplicate a list that already exists.** `doctor.mjs` once carried a
  hand-written copy of the action names and rejected working profiles the moment
  new actions were added.
- **`node_modules` is not in git.** `main-1` used to track `playwright-core`, so
  moving any checkout from an old commit to a current one deletes it from disk.
  Every browser test then fails at import. `npm install` puts it back.
- **A test never owns a fixed port or path.** The suite runs files in parallel
  and other cofisample servers may be up: bind port 0 or one the test held and
  released (`serve.test.mjs`, `discover.test.mjs`), and bound every wait.
  `npm test` fails anything stuck for 60s by name. Writing under `/proc` to
  provoke an error hangs on Linux instead of failing.
- **Kill a child process before throwing past it.** `openCursor` threw on a
  failed handshake before its caller held a handle, so the shim outlived the
  run — and in tests, the file that spawned it never exited. That was the
  suite's intermittent hang; it only showed under load, when a spawn outran an
  80ms timeout.
- **Kokoro runs on the GPU only when `ONNX_PROVIDER=CUDAExecutionProvider`.**
  kokoro-onnx's own GPU check never fires, and `tools/kokoro_tts.py` refuses
  when the provider asked for is not the one running. narrate logs which.
- **A Kokoro venv must sit on a short path.** espeak-ng keeps its data path in
  160 bytes; past that it falls back to a build-server path and fails with
  "Error processing file '/home/runner/work/espeakng-loader/…/phontab'". The
  default `~/.cofisample/venv` is fine; a venv under a deep temp dir is not.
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
node .claude/skills/run-cofisample/driver.mjs smoke        # ~12 min, 85 checks, exit 0/1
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
