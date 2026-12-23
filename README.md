# cofisampler

Record a **real application UI** and composite it into a captioned video.
No mockups, no faked numbers, no screen-recording by hand.

```
capture ──▶ degap ──▶ overlay ──▶ narrate ──▶ render ──▶ player
 (real)     (cut)     (callouts)   (voice)     (ffmpeg)   (play/pause/chapters)
                                   optional
```

The engine knows nothing about your app. Everything app-specific — the URL, the
DOM handles, the beats, the readiness checks, the design tokens — lives in a
**profile**.

Diagrams of the flow, what a tour visits and how the voice is chosen:
[docs/pipeline-map.md](docs/pipeline-map.md).

## Start here

Two front ends over the same core — use whichever suits:

```bash
./scripts/cofisample ui      # terminal wizard
./scripts/cofisample web     # browser UI on :4180
```

Both let you pick one of your connected applications or connect a new one. There
is no per-app setup to write first.

The **browser UI** adds a visual element picker: it screenshots your app and
draws a labelled hotspot over every handle it found, so you can see what cofisample
will drive before scaffolding. The happy path is two buttons — **Check setup**,
then **Make video**. It also edits beats (caption, narration, order, hold),
streams the log live, and plays the rendered video inline. Extra pipeline
stages, the agent loop, and a camera take live under **Advanced**. **Walk the
app again** and **Forget lessons** overwrite `beats.json` at the length you
picked (the Re-cut chips) and delete the last video in `work/` and `dist/`, so
the next cut is not the previous length and captions. Forget also wipes what
the agent learned about that app (`cofisample unlearn` does the wipe and sheds
the video; the next walk writes the new script).

How-to for walking an exact route, pointing at a local model, waiting for a
result, and the rest: `cofisample help` lists the topics; `cofisample help wait`
prints how awaitResult films a finished reply. The browser UI has the same text
under **Help**.

> It shows a **still** rather than an iframe on purpose: most applications send
> `X-Frame-Options` or a `frame-ancestors` CSP, so the very apps this is for
> cannot be embedded. A screenshot plus element geometry works everywhere.

The server binds to `127.0.0.1` only — it runs pipeline stages and writes files,
which is not something to expose.

To connect an app without the wizard — cofisample opens the URL, looks at the page,
and scaffolds a profile from what it actually finds:

```bash
./scripts/cofisample init --url http://localhost:5173
./scripts/cofisample init --url http://localhost:5173 --writer auto   # …and write the dialogue
./scripts/cofisample apps                    # everything you have connected
./scripts/cofisample probe --url http://...  # just show me the handles you'd use
```

A scaffolded profile runs immediately but says generic things. `--writer` reads
what the app says about itself and writes captions and narration from that —
see [Writing the dialogue](#writing-the-dialogue). You can also run it later,
as often as you like, with `cofisample script`.

If a probe comes back nearly empty, the app had not finished rendering. Give it
longer — `--settle` is in seconds, default 1.5, and the browser UI has the same
control in its connect dialog:

```bash
./scripts/cofisample probe --url http://localhost:5173 --settle 6
./scripts/cofisample init  --url http://localhost:5173 --settle 6
```

`init` writes `profile.mjs` + `beats.json` using only built-in actions, so the
result **runs immediately** — then you edit `beats.json` to make it good. It
never invents a selector: a beat it cannot anchor to something real is skipped
and reported.

Two things worth knowing about a scaffold:

- **A click beat really clicks your app, and `init` does not apply the refusal
  list.** `tour` refuses to press log out, delete and pay (see [what it will and
  will not press](#what-it-will-and-will-not-press)); the single-screen scaffold
  in `core/scaffold.mjs` picks its button on score alone, so on a screen whose
  best-scoring button is "Delete workspace", that is the beat you get. **Read the
  generated `beats.json` before capturing.** The `type` beat deliberately does
  not submit (`submit: false`) for the same reason.
- The probe sees the page in **one** state, so state-changing beats are placed
  last, where they cannot invalidate the handles the other beats were built
  from. Reorder once you know what your app does.

## Is the app-then-cofisample order the same for every app?

**Yes for the order, no for the steps.** cofisample films a *live* UI, so the target
app must be running before you capture — that never changes. What differs is how
you bring it up, and whether there is more than one phase:

| App | Bringing it up |
|---|---|
| a plain dev server | `npm run dev` — one step, done |
| a multi-process stack | bring the services up, **then** press Launch in the UI — the parts that cost money often do not start themselves |
| anything behind auth | start it, then log in — or script the login as a custom `preflight`/action |

Because that is app knowledge cofisample cannot infer, a profile **declares** it:

```js
export default {
  name: 'my-app',
  beats: './beats.json',
  startup: [
    'cd ~/my-app && npm run dev',
    'wait for http://localhost:5173 to answer',
  ],
};
```

`doctor`, the wizard and the web UI (under **Advanced**) all show those steps,
so whoever runs the capture sees the prerequisites instead of guessing. Two
related hooks make it enforceable rather than advisory:

- **`preflight({ url, log })`** — throw to abort *before* recording when the app
  is not actually ready. This is where "is the backend up?" belongs.
- **`ready`** — a selector that must appear after load, so a page that never
  booted fails in the first second.

`cofisample startup --profile DIR` prints the steps for scripting.

Then drive the pipeline, on any connected app:

```bash
./scripts/cofisample build      # capture → degap → overlay → render
./scripts/cofisample status     # what is in work/ and dist/, and is it consistent
./scripts/cofisample serve      # preview with working seek + chapters
```

Profile resolution for those: `--profile DIR` > `$COFISAMPLE_PROFILE` >
`.cofisample-profile` (set with `cofisample profile DIR`) > `./profile.mjs`.

`.cofisample-profile` holds an absolute path to one of *your* applications, so it
is git-ignored: it belongs to a clone, not to the repository. A fresh checkout
therefore has no default profile — pass `--profile`, or set one once with
`cofisample profile DIR`.

| Command | Reads | Writes |
|---|---|---|
| `capture` | the live app | `work/base.webm`, `work/timeline.json` |
| `degap` | `work/*` | `work/base.degapped.mp4`, re-timed `timeline.json` |
| `overlay` | `work/timeline.json` | `work/overlays/*.png`, `filters.txt`, `chapters.json` |
| `render` | `work/*` | `dist/hero.mp4`, `.webm`, `.av1.webm`, `poster.jpg`, `manifest.json` |
| `build` | — | all four, in order |
| `serve` | `dist/*` | preview on :4173 (honours HTTP `Range`, so seeking works) |
| `doctor` | the profile | validates it and the toolchain, records nothing |

Run `doctor` first. It catches a bad selector path, a missing `ffmpeg`, or an
action typo in a second rather than 40s into a recording.

## A profile

A directory with a `profile.mjs` default-exporting one object. The smallest
useful profile needs three fields:

```js
export default {
  name: 'my-app',
  beats: './beats.json',
  ready: '#app',            // must be visible after load, or the app never booted
};
```

Everything else is optional:

| Field | Purpose |
|---|---|
| `actions` | custom actions, merged **over** the built-ins (same name wins) |
| `themeTokens` | path to the app's CSS custom properties, parsed for the caption palette |
| `ready` | selector that must appear after load |
| `assertSelectors(page, log)` | validate DOM handles up front, fail loudly |
| `preflight({ url, log })` | check the backend is alive; **throw to abort** before recording |
| `work` / `dist` | output directories (default `<profile>/work`, `<profile>/dist`) |

`themeTokens` is parsed for `--color-primary`, `--color-bg-base`,
`--color-text-body` and friends, so captions match your brand. Omit it and you
get a neutral dark palette. A **renamed** token throws rather than silently
drifting off-brand.

The preview player picks up `--color-primary` and `--color-accent` from the same
place, via the manifest — its buttons, chapter ticks and progress bar take your
hue with **no fork of the player**. Every other primary-family value is derived
from `--color-primary` in CSS, including the darkened variants light mode needs,
so those two values re-tint the whole chrome. Its background, text and borders
stay deliberately neutral and keep following the viewer's light/dark preference:
the video is the brand, and the page around it should not compete with it.

## Beats

`beats.json` is the script — the single source of truth for copy, timing and
order. Edit it there, never in code.

```json
{
  "video":  { "width": 1600, "height": 900, "fps": 30, "url": "http://localhost:3000/",
              "title": "My App", "tagline": "A two-minute tour" },
  "pacing": { "settle": 0.45, "captionFade": 0.35, "typeDelay": 45 },
  "beats": [
    { "id": "01-open", "chapter": "Intro", "caption": "This is the thing.",
      "action": "hold", "selector": "#app", "hold": 3, "position": "center" },
    { "id": "02-click", "chapter": "Use it", "caption": "One click does the work.",
      "action": "click", "selector": ".btn", "text": "Run", "expect": ".result",
      "hold": 2.5, "highlight": ".result", "position": "bottom" }
  ]
}
```

Per-beat keys the engine reads: `id`, `action`, `chapter`, `caption`,
`position` (`top`/`bottom`/`left`/`right`/`center`), `highlight` (a selector
ringed in the overlay, measured *after* the action runs), `hold` (seconds to
dwell once the action finishes), and `narration` (see below).

Three more govern what happens when a video has to get shorter:

| Key | Means |
|---|---|
| `weight` | how much this beat is worth keeping; `fit` drops the lightest first |
| `pinned` | never dropped, whatever the target |
| `needs` | the id of a beat this one cannot work without |

`needs` is the one that is easy to leave out and expensive to miss. A route's
second step only works because the first one ran — "Configure Agents" is
disabled until a card is chosen — so dropping the card click to save four
seconds leaves a beat that can only fail. `fit` drops dependants along with
their prerequisite, transitively. A tour sets it automatically on route steps,
on a press, and on the `awaitResult` that follows a press; set it by hand when
you write a beat that assumes an earlier one.

## Starting and stopping the servers

Two commands do not finish: `web` (the browser UI) and `serve` (the preview
player). `up` starts one detached so it outlives the terminal, and `stop` puts
it down again:

```bash
./scripts/cofisample up web                 # browser UI, detached
./scripts/cofisample up serve               # preview player for the current profile
./scripts/cofisample up llama               # llama.cpp on :9001, for writing dialogue
./scripts/cofisample servers                # what is running, and where it landed
./scripts/cofisample stop web               # or: stop serve, stop all
```

`up` waits for the server to actually answer before reporting a URL, and says
so when one dies on startup instead of claiming success. It reports where the
server **landed** rather than where it was aimed: a busy default port is moved
off (`4180` → `4181`), while a port you asked for with `--port` fails loudly,
because that one was a decision.

`up llama` serves one GGUF on `:9001` (`COFISAMPLE_LLAMA_PORT`). It uses the file
in `COFISAMPLE_LLAMA_MODEL`; without one it searches `COFISAMPLE_LLAMA_MODELS_DIR`
(one folder or several, `:`-separated, subfolders included; default
`/opt/matrix/models`, then `/Users/Shared/llama/models`) for Qwen2.5-14B, then
Llama-3.1-8B, and stops naming both variables when it finds neither. Put the
export in your shell profile to set it once.

**`stop` will not kill a process that is not cofisample's.** A pidfile is not
enough on its own — PIDs are reused and a stale file outlives a crash — so every
signal is gated on the process still existing *and* its command line still
matching the server the pidfile claims. Servers started some other way have no
pidfile and are found by their port instead, with the same check. `stop` sends
`TERM` first, since these hold open sockets and a streaming response, and only
escalates to `KILL` for something that ignores it.

## Adding applications

The picker in the browser UI lists everything in your registry (`~/.cofisample`).
An application appears there the moment it is registered, which happens three
ways:

```bash
cofisample tour --url http://localhost:5173 --target 1:00 --writer auto   # walk it and register
cofisample init --url http://localhost:5173                               # one screen, register
cofisample apps --add ./some/existing/profile                             # register one you have
cofisample apps            # what is registered
cofisample apps --prune    # drop entries whose directory is gone
```

Or from the browser: **+ connect an application**. The dialog is three screens:
the URL, then **the capture** (the screenshot with a hotspot over every handle
cofisample found), then **setup** (the name and what to build), with a link and
a thumbnail back to the capture. **Walk the whole app** is on, aimed at 1:00;
uncheck it for the original single-screen scaffold. Extra tour flags sit under
**More options**, including **Visit every card in a grid** (`--explore-all-cards`).

The registry holds absolute paths to *your* applications, so it lives outside
the repository — a clone of cofisample starts with an empty picker.

### The picker shows what each video is

The picker lists each app by name. Length and screen count sit on the **re-cut**
chips beside it — read from `beats.json` and `dist/manifest.json`, so listing
them costs no capture. Entries whose directory is gone are omitted (they still
show in `cofisample apps` until `--prune`).

The **re-cut** chips re-length that app in one click. Re-fitting re-times
`beats.json` and needs nothing running, so it is a click rather than a stage —
and the length an app already is shows as selected rather than as an offer to
change nothing. The previous `beats.json` is kept as `beats.json.bak`.

### The browser has the same powers as the CLI

Every stage is runnable from the UI with the settings the command takes:

| Stage | Settings the panel can set |
|---|---|
| `capture` | which beats (`only`), keep the browser open |
| `degap` | dry run |
| `overlay` | presenter clip, corner, or none |
| `narrate` | voice engine, voice, rate, max tempo, transcriber, model, dry run |
| `script` | writer, LLM engine, settle, dry run |
| `fit` | target length, dry run |
| `render` | mute, caption offset, loop, AV1 on/off and quality |
| `build` | the union of those, exactly as the CLI's `build` takes them |
| `login` | opens a browser to sign in, and saves the session |

Every value is validated before it becomes `argv` — a writer must be one that
exists, a length must be one `fit` would accept, a beat id list must look like
beat ids. Values are refused rather than clamped or dropped: a camera silently
ignored is a take recorded on the wrong one.

## Touring the whole app, at a length you pick

`init` probes one screen. `tour` walks the application — following its own nav
links and tabs — and builds a video across every screen it finds, cut to a
length you name.

```bash
cofisample tour --url http://localhost:3000 --target 1:00 --writer auto
cofisample tour --url http://localhost:3000 --target 30      # the short version
cofisample fit  --profile . --target 30                      # re-cut one you have
```

`--target` reads the way you would write a length: `45`, `45s`, `1:30`, `2m`,
`1m30s`.

| Flag | Does |
|---|---|
| `--max-screens N` | how far to explore (default 12) |
| `--deep` | follow the app's flow forward, not just out from the home screen |
| `--path "A,B,C"` | walk this exact route of control labels, in order |
| `--path-only` | film only that route, skipping discovery |
| `--llm-explore` | let a model find screens the patterns missed |
| `--explore-all-cards` | visit every card in a picker grid, not just one — a chapter per card |

### How it gets to the right length

cofisample predicts a video's duration *before* recording it, from the beats and
the pacing. The model is calibrated against real captures and is exact to about
a hundredth of a second per beat, which is what makes fitting a fast local loop
rather than a record-and-measure cycle.

To hit a target it pulls two levers, in this order:

1. **Holds** — every beat's dwell time scales toward the target, bounded to
   1.6s–6s. Half a second off six beats is invisible; losing a scene is not.
2. **Scenes** — only once holds are at their floor. What goes is decided by each
   beat's `weight`, and `tour` weights screens in descending order, so a shorter
   cut degrades the way a person would shorten it. A beat never goes alone:
   anything naming it in `needs` goes with it, so a cut cannot leave behind a
   step whose prerequisite has been removed:

| `--target` | What you get |
|---|---|
| `2:00` | every screen it found |
| `1:00` | the main screens |
| `0:30` | home, one more, and out |

The opening and closing cards are `pinned` and survive any cut. Set `"weight"`
higher on a beat to protect it, or `"pinned": true` to make it uncuttable.

**The order matters: explore → plan → fit → *then* write the dialogue.** Fitting
first is what lets the length reach the words — each beat gets a word budget
from its final on-screen time, so a 30-second cut and a 2-minute cut carry
genuinely different narration instead of the same lines sped up to 1.35× at
narrate time. `fit` on its own tells you which existing lines no longer fit.

`fit` needs nothing running, so re-cutting costs no app.

### What it will and will not press

**cofisample presses things, because that is what a hero video is.** A tour of an
agent platform that never clicks "Launch" has filmed a settings page. So it
follows links, tabs and grids of cards, and it presses the most meaningful
button on each screen — Deploy, Run, Generate, Analyse — then waits for what
that produced and films the result.

Three things are held back, and each because it breaks the *recording*:

| Held back | Why |
|---|---|
| log out, sign out, exit | the session ends and every later beat films a login screen |
| delete, destroy, reset, deactivate, restore defaults | the thing later beats were anchored to stops existing |
| pay, purchase, buy, checkout | money leaves an account, which no re-run recovers |

Matched against the label with its decoration stripped, so `🗑 Delete` is
recognised, and **anchored** — "Delete workspace" is refused, "Deleted items" is
a destination and gets visited.

That is the whole list. It lives in `core/refusals.mjs` and every path that can
operate a control imports it, so there is one answer to "will cofisample press
this" rather than one per code path.

| Flag | Does |
|---|---|
| `--refuse "A,B"` | Leave these labels alone as well, e.g. `--refuse "Reindex everything"` |
| `--no-press` | Film navigation only — no buttons pressed at all |
| `--no-follow-buttons` | Stop treating grids of cards as navigation |

Ports are never assumed: an app on `:8899` tours exactly like one on `:3000`,
and a link to the same host on a different port counts as the same application.

### The controls that are not buttons

Navigation is only how you get to a screen. What makes a walkthrough look like
someone *using* the application is the ticking, choosing and wiring — so a tour
also finds checkboxes, switches, radio groups, `<select>`s and listboxes, and
the ports of a node graph, and writes a beat for each.

It writes a beat for **every** control it can operate, not one per kind. A
product with twelve toggles has twelve things to say, and length is not the
planner's problem — `fit` drops beats by weight to reach `--target`, so a rich
pool cut down beats a thin one padded out. Weights descend within a screen, so
a shorter cut loses the twelfth toggle before the first.

The same control is still only filmed once: a toggle living in a sidebar on six
screens gets one beat, not six. Placeholder options (`Select a tier…`) are
skipped, disabled controls are skipped, and a control already covered by a click
beat is not filmed twice.

Graph ports are recognised by the libraries most node editors are built on —
React Flow, Rete, LiteGraph, jsPlumb, Drawflow, Cytoscape — plus the generic
attributes. That is pattern-matching, not understanding: an editor built from
scratch will not be found, and for that a profile writes its own `connect`
action. `connect` prefers two ports on **different** nodes, because wiring a
node to itself is legal in most editors and demonstrates nothing.

Nothing is invented. Every control cofisample films must be reachable by a selector
that resolves to **exactly one element** on the page — a selector that is
present but not unique is rejected and the next strategy tried, ending at a
structural nth-child path. This matters more than it sounds: when uniqueness
was merely assumed, four graph handles sharing one class collapsed into a single
port, and no connection could ever be filmed on a node editor — silently, with
nothing reported.

A ticked box is a change to your running application. cofisample treats that as
part of showing the app, the same way typing into a search field is, and it
refuses a control whose label reads destructive — `delete`, `remove`,
`destroy`, `revoke`, `reset`, `deactivate`, `unsubscribe`. Chrome that means
nothing to a viewer (theme, cookie, newsletter, terms) is skipped too.

Controls obey the same short list as buttons — a checkbox labelled "Delete all
data" is left alone, one labelled "Deploy to production" is ticked, because
deploying is what the product does and the video exists to show it.

A tour therefore operates your running application: it ticks, chooses, wires
and presses. Read the scaffolded `beats.json` before you capture — it is the
source of truth, and deleting a beat means it is never filmed. `doctor` will not
save you here; it validates that a beat *can* run, not that it *should*.

### Touring a site you do not own

For competitive and market work, `--third-party` tours a public site under an
inverted policy:

```bash
cofisample tour --url https://example.com --third-party --target 1:30
# → profiles/example-com/  (kind: 'third-party')
# → dist/analysis.md, and beats for the video
```

On your own app cofisample presses things, because a demonstration that never
runs anything is a tour of a settings page. On someone else's site that same
instinct presses "Contact agent" and mails a stranger, so third-party mode
**refuses by default and permits by proof**: a control is operated only if it
provably changes what you see. Links, tabs, disclosures and pagination qualify
by their structure whatever they are called; a button inside a form that
collects an email or a phone number is refused whatever *it* is called.

The mode is written into the profile, not just the flag, so a later `build`
cannot quietly revert to own-app rules.

It also writes `dist/analysis.md`: the screens, the site's own navigation
vocabulary, what it lets you search by, and every control that was refused with
the reason. For a competitor teardown that last section is usually the point —
identifying everything that would reach a person is a side effect of not
pressing it.

Logged out, public pages, human pace. cofisample does not work around bot
detection; when a site refuses automated access it says so in a second rather
than filming a captcha, and `doctor` refuses a path the site's own `robots.txt`
disallows.

## The LLM is a plug, not a wire

Everything that talks to a model goes through one seam, `core/llm/`. No part of
cofisample names a vendor.

An engine is a module exporting `name`, `available`, `unavailableReason` and
`complete({system, prompt, schema})` — which returns a **parsed object**, so
callers never write a parser or see a vendor's response shape.

### Using your own model

Most engines speak the OpenAI chat API, so there is nothing to write:

```bash
export COFISAMPLE_LLM_URL=http://localhost:11434/v1   # Ollama
export COFISAMPLE_LLM_MODEL=llama3.1
cofisample tour --url http://localhost:3000 --writer cloud --llm-explore
```

Same thing without env vars — the web UI's **Connect an LLM server** fields, or:

```bash
cofisample tour --url http://localhost:3000 --writer auto \
  --llm-url http://127.0.0.1:9000/v1 \
  --llm-model /path/to/model.gguf
```

That works for Ollama, LM Studio, vLLM, llama.cpp, LiteLLM, Groq, OpenRouter,
Azure — anything with an OpenAI-shaped `/chat/completions`.

**Servers already running are found for you.** The web UI asks `GET /v1/models`
on the ports local engines use — llama.cpp `:8080` and `:8086`–`:8088`, Ollama
`:11434`, LM Studio `:1234`, vLLM `:8000`, and `:9000`–`:9090` — and offers each
one that answers as a pick that fills in both the URL and the model.
`cofisample help llm` says the same. Set `COFISAMPLE_LLM_PORTS` (ports and
`lo-hi` ranges, e.g. `8080-8199,11434`) before starting the web UI to scan
others. To start a llama.cpp server for it, see `up llama` under
[Starting and stopping the servers](#starting-and-stopping-the-servers).

| Engine | Configure with |
|---|---|
| `compatible` | `--llm-url` + `--llm-model`, or `COFISAMPLE_LLM_URL` + `COFISAMPLE_LLM_MODEL` (+ `COFISAMPLE_LLM_KEY` if it wants one) |
| `anthropic` | `ANTHROPIC_API_KEY` |
| `openai` | `OPENAI_API_KEY` |
| `auto` | the first of those that is configured |

**`compatible` is tried first on purpose.** Setting a base URL is deliberate; an
exported `ANTHROPIC_API_KEY` often is not. Someone running a model on their own
machine should not have their application's screens sent to a vendor because a
key happened to be in the shell. `--llm anthropic` names another explicitly.

Small models are handled rather than assumed away: the schema goes in the prompt
as well as the request (many servers ignore `response_format`), replies wrapped
in a ```` ```json ```` fence or in prose are recovered, and a model that answers
`"navigate"` instead of `"click"` is understood rather than refused.

### An engine cofisample has never heard of

A profile supplies one the same way it supplies custom actions:

```js
export default {
  name: 'my-app',
  beats: './beats.json',
  llm: {
    name: 'mine',
    available: () => true,
    unavailableReason: () => 'always',
    complete: async ({ system, prompt, schema }) => ({ /* a parsed object */ }),
  },
};
```

### Letting the model find screens

`--llm-explore` runs a model-guided pass *after* the pattern-based walk, spending
whatever screen budget is left. It is strictly additive: delete the file and
cofisample still tours applications, it just sees fewer of them.

**The model proposes; code disposes.** Its answer is matched back against the
controls actually on the page and re-checked against the refusal rules, so:

- a control it invented is refused — no hallucinated clicks
- destructive labels (delete, log out, reset) are refused
- labels that commit real work (deploy, run, submit, send, pay, publish) are
  refused, since a nicer video is not worth running your deployment
- a control already tried is not tried again

The LLM widens what cofisample **notices**. It changes nothing about what cofisample is
willing to **do**.

## Writing the dialogue

A scaffolded profile can only say generic things — `cofisample init` has seen your
app's *handles*, not its *words*. `cofisample script` fixes that: it re-reads the
live page for what it says about itself and rewrites each beat's caption and
narration from that evidence.

```bash
cofisample script --profile . --dry-run    # see the rewrite, change nothing
cofisample script --profile .              # apply it (keeps beats.json.bak)
cofisample init --url http://… --writer auto   # or write it while connecting
```

The evidence is the page's own copy: `<title>`, the meta description, headings,
the lede paragraph, nav labels, input placeholders, empty-state text and the
labels on every enabled control. So instead of *"This is the part that
matters."* you get *"Everything lives under Projects."* — because the app says
Projects.

Each beat gets **two tracks**, because they are read differently:

| | |
|---|---|
| `caption`   | burned into the picture, ≤52 characters. Carries the message on its own, since most feeds autoplay muted. |
| `narration` | spoken over the same beat, one or two sentences. The detail the caption had no room for. `false` keeps the beat silent. |

That split is the point: a caption written to be read at a glance is too terse
to speak, so a video with narration on used to say the same four words aloud
that were already on screen.

Two writers, picked the way the voice providers are:

| `--writer` | Needs | Notes |
|---|---|---|
| `heuristic` | nothing | Offline, free, deterministic. Quotes the app's own words; says nothing a template cannot ground in the evidence. The default. |
| `cloud` | `ANTHROPIC_API_KEY` (Claude) or `OPENAI_API_KEY` | Writes real prose. `COFISAMPLE_SCRIPT_MODEL` overrides the model. |
| `auto` | — | `cloud` if a key is set, else `heuristic`. |

**A writer only ever writes words.** `caption`, `narration`, `chapter` and (on
a `type` beat) the typed text are the *only* fields it can set — selectors,
actions, hold times, frames and ordering are refused and reported. That is what
makes it safe to run against a profile you have already edited by hand: the
worst a bad generation can do is write a poor caption, never a beat that fails
to capture.

It also refuses to write at all when the page yielded almost no text — a probe
that caught the app mid-render would otherwise produce confident sentences
about a screen nobody saw. If that happens, pass a longer `--settle`, or
`--storage-state` for an app behind a login.

## Narration and subtitles

`cofisample narrate` speaks the captions and writes real subtitle files. It is
**optional and off** unless a profile enables it — every profile written before
this existed renders the same silent video it always did.

```
cofisample narrate --dry-run     # what each line says, and the room it has
cofisample narrate               # work/narration.m4a + dist/hero.srt + hero.vtt
cofisample render                # muxes the track in if it is there
```

```js
// profile.mjs
narration: { enabled: true, provider: 'say', voice: 'Samantha', rate: 170 },
```

**The burned-in caption cards never change.** They are what carries the message
where video autoplays muted, which is most feeds — the voice is for whoever
unmutes.

### Terse captions need their own narration

A caption is written to be read at a glance, so it is often too terse to speak.
A beat whose caption is just the product name reads correctly on screen and
badly aloud. `narration` is the escape hatch:

```json
{ "id": "01-open", "caption": "Ledgerly", "narration": "Meet Ledgerly." }
{ "id": "07-quiet", "caption": "Under the hood", "narration": false }
```

`narration: false` keeps a beat silent. Omit it and the caption is spoken.
Subtitles are generated from what is **spoken**, since that is what they caption.

### Voices

| provider | quality | cost | needs |
|---|---|---|---|
| `say` | audibly synthetic | free | nothing (macOS built-in) |
| `local` | close to commercial | free | `pip install`, ~300MB of models |
| `cloud` | best | per render | `OPENAI_API_KEY` or `ELEVENLABS_API_KEY` |

`provider: 'auto'` walks that list right to left — an API key means you asked
for the cloud voice, then `local` if it is set up, then `say`, which is always
there. Naming a provider that is not usable is an **error**, never a silent
substitution: shipping a public video in the wrong voice is not a thing to
discover on playback. `cofisample doctor` prints which voice would be used, and
why not, if it cannot be.

The engine has **no bearing on the published file**. Whatever produces the WAV,
`render` muxes AAC into the MP4 and Opus into the WebM cuts, so Cloudflare and
LinkedIn cannot tell the difference. Pick on how it sounds.

#### Listing voices and filtering by gender

The browser UI's voice picker lists every available voice, labelled with its
gender and locale when those facts are published (`af_alloy — female, en-US`).
A filter lets you narrow the list by gender — or on an engine that publishes no
gender (like macOS `say`'s 184 voices), the filter stays visible but disabled
with a clear reason. Gender is never inferred from a voice's name: `unknown` is
an answer, not a gap, because a misgendered filter is worse than an absent one
(you filter and never see what it hid). A roster that comes back empty (an
engine that cannot enumerate itself, like custom ElevenLabs voice ids) shows a
free-text input for naming a voice instead of a list.

#### `local` — free, and good enough to publish

Defaults to **Kokoro-82M**: Apache-2.0 (so commercial use is genuinely
unencumbered), 82M parameters on CPU, and close enough to a commercial voice
that most listeners do not pick it out. It is flat on drama, which does not
matter for product narration.

```bash
pip install kokoro-onnx soundfile
# then put kokoro-v1.0.onnx and voices-v1.0.bin in ~/.cofisample/models/
#   https://github.com/thewh1teagle/kokoro-onnx/releases
```

```js
narration: { enabled: true, provider: 'local', voice: 'af_heart' },
```

Set `COFISAMPLE_PYTHON` to use a virtualenv rather than your system Python, and
`COFISAMPLE_KOKORO_MODEL` / `COFISAMPLE_KOKORO_VOICES` to keep the models elsewhere.

**On an NVIDIA GPU (x86_64 Linux).** Installing `onnxruntime-gpu` alone changes
nothing — kokoro-onnx stays on the CPU. Ask for the GPU explicitly:

```bash
./scripts/install-x86_64.sh --gpu                  # one onnxruntime, the GPU one
export ONNX_PROVIDER=CUDAExecutionProvider
```

narrate then logs `▸ kokoro on CUDAExecutionProvider` (measured ~3.6× faster on
an RTX 3080 Ti). If the GPU cannot start, narration stops and names the fix
rather than quietly running on the CPU; unset `ONNX_PROVIDER` to narrate on the
CPU. The voice list in the browser is read from the voices file directly and
needs no Python.

#### Any other engine

`local` is really a command template, so anything that turns text into a WAV
works without new code. Placeholders: `{text} {out} {voice} {rate} {speed}
{model} {vocoder}`.

```js
// Piper — fastest on CPU, more robotic than Kokoro
narration: { provider: 'local', command: 'piper -m {model} -f {out}',
             model: '~/models/en_US-lessac-medium.onnx' },

// llama.cpp — works, but OuteTTS is experimental and likely worse than `say`
narration: { provider: 'local',
             command: 'llama-tts -m {model} -mv {vocoder} -p {text} -o {out}',
             model: '~/models/outetts-0.2-0.5B-q8_0.gguf',
             vocoder: '~/models/wavtokenizer-large-75-f16.gguf' },
```

Commands are spawned as an **argv array, never through a shell** — caption text
is arbitrary, and a template expanded into a command line would make a stray
backtick executable. Whatever the engine emits is normalised to mono 48kHz
before assembly.

### Timing

The video timeline is never re-timed to fit narration. When a line runs longer
than its beat, the **speech** is sped up (to at most `maxTempo`, default 1.35×),
so the overlay filter graph, the degapped cut, the chapters and the poster all
stay exactly as they were.

A line that cannot fit even at the cap is reported per beat, with how many words
to cut — never silently squeezed or truncated:

```
⚠ 01-open      runs 6.38s past its window even at 1.35× speed
    cut about 28 of its 42 words, or set "narration" on this beat in beats.json
```

Each line may borrow the silence of any beat after it that says nothing, so
`narrate` runs **after** `degap` — degap re-times every beat, and narration
built against the old times would drift. `render` refuses a narration track
built against a different-length base rather than muxing one that would desync.

### Trying a new voice

`revoice` re-narrates and re-renders without re-capturing — it turns the handle on
a finished cut:

```bash
cofisample revoice --profile P --voice nova          # try it (seconds, mp4 only)
cofisample revoice --profile P --voice nova --save   # keep it
```

No re-capture means the cut is fixed, so the drift guard `render.sh` uses (narration
length vs. video length) is satisfied by construction. `--save` writes the voice into
the profile only after the render succeeds.

## A person in the corner

A webcam clip can be composited into a corner of the frame, always on, moving
corners as the demo moves:

```js
presenter: { enabled: true, source: './capture/me.mp4',
             corner: 'bottom-right', size: 0.22, shape: 'circle' },
```

`size` is a fraction of the frame's width. Any beat may override the corner, or
drop the pip entirely — worth doing on a full-frame title beat, where it would
otherwise sit on the brand mark:

```json
{ "id": "02-ledger", "caption": "Every entry lands here.", "presenter": "top-left" }
{ "id": "01-open",   "caption": "Ledgerly", "position": "center", "presenter": false }
```

The pip snaps between corners at the beat boundary, under the caption crossfade.
A take shorter than the video freezes on its last frame rather than looping.

Nothing here needs a re-capture: the clip is composited at render time, so
`cofisample overlay && cofisample render` is the whole loop. `--presenter FILE` tries a
clip against a profile that has not opted in; `--no-presenter` renders without.

### Recording the take with your laptop camera

`cofisample present` plays the finished silent cut fullscreen and records you
narrating over it:

```
cofisample build --no-presenter     # the silent cut, to talk to
cofisample present                  # 3, 2, 1 — then talk over it
cofisample narrate                  # your voice + transcribed captions
cofisample overlay && cofisample render
```

The take lands at the profile's `presenter.source`, so the rest of the pipeline
picks it up with no further configuration. The previous take is kept as
`.prev` — a retry that turns out worse than the one it replaced is recoverable.

Narrating to the **finished** cut rather than during `cofisample capture` is what
makes the words line up with the screen: you see exactly what a viewer sees, the
timeline is already fixed, and a fluffed take costs one retry instead of a whole
re-capture.

**During a take.** `R` starts over — the countdown returns, the video rewinds,
and the abandoned attempt is discarded when the take is trimmed. Three runs at it
per session by default (`--takes N`). `Esc` abandons the lot; nothing is written
until a take finishes.

Your captions appear along the bottom as a prompter, taken from the timeline so
each line arrives on the beat it belongs to, with the next one dimmed underneath.
`--no-prompter` hides it. None of this reaches the recording — the camera is
pointed at you, not at the screen.

No self-view, on purpose. Watching your own face is the quickest way to lose the
thread. Framing is checked once, before the take, by the pre-flight below.

**The pre-flight check.** Before every take, cofisample samples the real devices for
a couple of seconds and reports what it got — the last frame the camera
delivered, and the level the microphone heard:

```
cofisample present --check           # check and stop, without recording anything
cofisample present --no-check        # skip it and go straight to the countdown
```

A microphone that is muted, on the wrong input, or held by another application
records perfect silence and exits successfully, so without this the first sign of
it is a finished take with no voice on it. A dead input therefore refuses to
start a take; a merely quiet or clipping one warns and carries on. The frame
lands at `work/preflight.jpg` and the reading at `work/preflight.json` — the web
UI shows both.

**Sync.** AVFoundation takes an unpredictable moment to start delivering frames,
so the wall clock cannot say precisely where in the recording playback began. The
page instead sounds a short beep at the video's `t=0`, your mic hears it, and the
take is trimmed to that onset — a measurement rather than an estimate. Keep your
speakers on and unmuted. If the beep is not heard, cofisample says so and falls back
to the wall clock, which can be ~0.5s out.

```
cofisample present --devices                # what this machine can record from
cofisample present --camera "studio"        # by name fragment, or an index
cofisample present --mic 1 --countdown 5
cofisample present --camera-size 1920x1080
cofisample present --takes 5                # more runs at it before R runs out
```

Or from the web UI: **Record yourself** under **Advanced** in `cofisample web` has
the same device pickers, a **Check camera & mic** button that shows the frame
and a level meter, and a **Record a take** button. Afterwards the panel reports
the take's length and whether it was aligned by the beep or by the wall clock.

Every flag above has a control there too, under **Take settings** — countdown,
runs at it, capture size, hide the prompter, skip the pre-flight. It stays
collapsed, because the defaults are right for nearly every take, and the summary
beside it carries whatever has been changed so a setting cannot be altered and
then forgotten; skipping the pre-flight colours that summary as the warning it
is. Out-of-range values are refused in the panel rather than at the server, since
a countdown is spent standing in front of a camera.

Nothing here opens FaceTime or any other app — "FaceTime HD Camera" is simply
macOS's name for the built-in webcam, and ffmpeg reads it through AVFoundation
directly. An external USB camera, or an iPhone over Continuity Camera, shows up
in `--devices` alongside it and is selected the same way. macOS will ask your
terminal for Camera and Microphone permission the first time; if it was denied,
grant it in **System Settings → Privacy & Security** and restart the terminal.

macOS only for now — AVFoundation is the only capture backend wired up.

### Letting the presenter be the voice

```js
presenter: { enabled: true, source: './capture/me.mp4', audio: 'narration' },
```

This replaces synthesised narration entirely — no TTS engine runs. The take is
laid at t=0, loudness-normalised like any other track, and padded with silence if
it is shorter than the video. If it is **longer**, the tail is cut off, and that
is reported with the number of seconds lost, because the only real fix is more
hold time on the closing beats.

The caption sidecars change too. Authored beat text is no longer a truthful
record of what was said — a person talking to a script still paraphrases — so
`dist/hero.srt` and `hero.vtt` are transcribed from the audio:

```
brew install whisper-cpp
# then a model from https://huggingface.co/ggerganov/whisper.cpp/tree/main
# into ~/.cofisample/models/ggml-base.en.bin
```

`ggml-base.en.bin` is the default path. Measured on 14s of product narration
("Ledgerly", "command K", "reconciliation", "GL entries"), clean and again at
~12 dB SNR:

| model | size | result |
|---|---|---|
| `tiny.en` | 74 MB | heard "Ledgerly" as **"allegedly"** — product names are exactly what it drops |
| `base.en` | 141 MB | every word right; over-capitalises — "Reconciliation", "Amber" |
| `small.en` | 465 MB | every word right, casing right, contractions kept |

All three ran in 1–1.5s for 14s of audio, so on a demo-length video the choice is
about accuracy and disk, not time. Take `small.en` if you have the disk —
`base.en`'s stray capitals land in the published caption file. Skip `tiny.en`:
a mangled product name is worse than no sidecar. Note that all of them normalise
"forty seven" to "47", which is what you want in a caption.

`--asr cloud` uses OpenAI instead (this uploads the audio, which is why local is
tried first). `--asr none` falls back to the beat text. Any other engine works
through a command template that writes an SRT:

```js
narration: { asr: { command: 'whisperx {in} --output_format srt --output_dir {dir}' } },
```

The **burned-in** caption cards stay the authored beat text either way. They are
terse and designed, and they are what carries a video autoplaying muted, which is
most of where these files end up. The sidecars are the accessibility artifact and
must match the real words. The two diverging is deliberate.

Two things this does not do: it makes no attempt to align a spoken phrase to the
beat it describes — the presenter talks over the demo on their own clock — and it
does not mix a recorded voice with a synthesised one. A heavily degapped take
will also trip the overrun warning, since degap shortens the video but not the
speech; prefer skipping degap for presenter-narrated videos.

### Publishing

| destination | wants |
|---|---|
| LinkedIn | `hero.mp4` + `hero.srt` uploaded alongside it |
| Cloudflare Stream | `hero.mp4`, then `hero.vtt` via the captions API |
| your own site | the whole `dist/` — the player reads `manifest.json` |

**Every render is kept.** `dist/hero.mp4` and the other names are symlinks to
this run's `hero-<stamp>.mp4` files, so a published `<video src="hero.mp4">`
always plays the newest cut, and `archive/<stamp>/` holds a copy of each run. A
re-render writes fresh files and leaves earlier runs' stamped files alone. The
poster is taken from the middle of the first beat — the title card at full
opacity.

Audio lands as **AAC in the MP4 and Opus in the WebM cuts** — WebM admits no
other audio codec, so the track is re-encoded rather than copied.
`cofisample render --no-audio` forces the silent cut regardless.

`video.title` and `video.tagline` are optional and only affect the preview
player: they ride into `dist/manifest.json` (below), and the player names the page
from that. The player itself is app-agnostic and ships with no application's name
in it, so a profile that omits `title` previews under its `name` instead.

## The viewer manifest

The player is shared by every profile and served from cofisample, not from the
profile, so `render` writes **`dist/manifest.json`** as the one channel between
them — what to play, what to call it, what colour to use:

```json
{
  "cofisample": 1,
  "title": "my-app", "tagline": "A two-minute tour",
  "duration": 32.383,
  "poster": "poster.jpg",
  "sources": [
    { "src": "hero.av1.webm", "type": "video/webm; codecs=av01.0.05M.08", "bytes": 568190 },
    { "src": "hero.webm",     "type": "video/webm",  "bytes": 1114059 },
    { "src": "hero.mp4",      "type": "video/mp4",   "bytes": 1339936 }
  ],
  "audio": true,
  "captions": [{ "src": "hero.vtt", "srclang": "en", "label": "English" }],
  "theme": { "color-primary": "#4c8dff", "color-accent": "#37d5a8" },
  "chapters": [{ "title": "Intro", "start": 1.564, "end": 5.022 }]
}
```

`audio` is **probed from the encode**, not assumed from whether `narrate` ran —
the player shows its unmute control off this flag, and a control that unmutes
silence is exactly the do-nothing failure this project avoids. `captions` lists
only VTT: no browser has a `<track>` reader for SRT, which exists for LinkedIn's
file upload rather than to be fetched.

`sources` lists **only encodes that were actually produced**, smallest-codec
first, so the browser takes the best it understands and older engines fall
through. AV1 needs `libsvtav1`; when this ffmpeg has none, the entry is simply
absent rather than listed and 404ing. Adding a codec to `render.sh` means adding
one line to `core/manifest.mjs`, and every viewer picks it up — that is the point.

Every path is a bare filename **relative to the manifest**, so a `dist/` directory
is portable: copy it to a bucket or a docs site and point the player at it.

```
player/index.html?manifest=https://example.com/hero/manifest.json
```

Without the parameter the player reads `../dist/manifest.json`, which is what
`cofisample serve` makes reachable. A dist rendered before manifests existed still
previews: the player falls back to `dist/chapters.json` plus the webm/mp4 pair,
and says on the page that it did.

> A manifest fetched from **another origin** needs CORS headers from whatever
> hosts it. `cofisample serve` sends none, because it only ever serves its own.

### Built-in actions

Enough for most walkthroughs, with no app code at all:

| Action | Beat fields | Does |
|---|---|---|
| `hold` | `selector?` | dwell on the current view |
| `goto` | `url`, `selector?` | navigate |
| `click` | `selector`, `text?`, `expect?`, `label?` | glide the cursor and click |
| `hover` | `selector`, `offsetX?`, `offsetY?` | move onto an element, no click |
| `type` | `selector`, `text`, `submit?`, `submitKey?` | type at a human pace, Enter by default |
| `waitFor` | `selector`, `timeout?` | explicit gate between beats |
| `scroll` | `selector`, `scrollSeconds?` | ease a container top→bottom so long content is legible |
| `tabTo` | `selector`, `text`, `expect?` | click a tab by its visible text |

And the controls an application is actually *operated* by, which are mostly not
buttons:

| Action | Beat fields | Does |
|---|---|---|
| `check` | `selector`, `checked?`, `label?` | tick a checkbox or flip a switch |
| `choose` | `selector`, `text?`, `label?` | pick one radio out of a group |
| `selectOption` | `selector`, `option`, `label?` | choose from a `<select>` or listbox |
| `connect` | `from`, `to`, `fromLabel?`, `toLabel?` | drag a wire between two graph ports |
| `awaitResult` | `selector?`, `text?`, `quiet?`, `timeout?` | wait for the app to produce something, then film it |

`checked` states the **desired end state**, not a toggle, so re-running a capture
is idempotent — a toggle leaves the second run showing the opposite of the first
and captions that no longer match the picture. `check` on an already-ticked box
says so and does nothing.

`connect` glides through ~24 intermediate points rather than jumping. Node
editors listen for pointer events and validate the drag path, so a jump from A
to B registers as no drag at all — and the glide is also what makes the wire
readable on screen, drawn while the viewer watches.

`awaitResult` is the one that earns its place. Every other action happens
instantly; real applications do not. You press Launch and a swarm starts
thinking. A beat that holds for a fixed three seconds films a spinner and calls
it a demo. Given no `selector` or `text`, it waits for the page's text to stop
changing (`quiet`, default 1.5s) — which is how it works on an application
cofisample knows nothing about, because whatever "done" looks like, it looks like
the page settling. A `timeout` is **reported, not thrown**: a result that never
came is a fact about the run worth seeing, not a reason to discard the capture.

### iframes

An element inside an `<iframe>` is invisible to the page — a plain selector never
matches it. Name the frame on the beat:

```json
{ "action": "click", "frame": "iframe#checkout", "selector": "#pay" }
```

`frame` is a selector for the iframe **element**; pass an array for nested
frames, outermost first. Every built-in action honours it. `init` fills it in
automatically — the probe walks same-origin frames and tags what it finds.

Cross-origin frames cannot be read; the probe says so rather than reporting the
page as empty. Their contents are still drivable if you write the `frame` +
`selector` yourself.

### Apps behind a login

A recording context is brand new every run — no cookies, no localStorage — so an
app behind auth gets filmed as its login page. Capture the session once:

```bash
cofisample login --profile ./my-app       # opens a real browser; YOU sign in
```

It opens the app, waits for you to sign in and reach the screen you want filmed,
then saves cookies + localStorage on enter. Point the profile at the result:

```js
export default {
  name: 'my-app',
  beats: './beats.json',
  storageState: './auth.json',
};
```

`capture` and `probe` then run signed-in. Re-run `login` when the session
expires — it reuses the existing file, so it doubles as a refresh.

> Nothing types your password: a human does the signing in. The output file
> **does** contain live session cookies, so it is written `0600` and belongs in
> `.gitignore`. A profile that declares `storageState` but has no file fails
> loudly before recording rather than filming a logged-out app.

### Custom actions

For anything the DOM cannot express — a deploy handshake, a streamed answer, a
drag-to-connect gesture. Same contract as the built-ins:

```js
async (page, { beat, cursor, log, pacing, since, gaps, state }) => { … }
```

- `cursor` — the synthetic pointer; use `glideClick`/`glideTo` from
  `cofisample/cursor` so movement is filmed, not teleported.
- `since()` — seconds since recording started.
- `gaps` — push dead air here (see below).
- `state` — scratch shared across beats, for a handoff one beat sets up for a
  later one (arming a response watcher *before* the click that triggers it).

**Never swallow a failure.** Throw, and the engine records the beat as failed
with your message and carries on filming the rest. A run with any failed beat
exits non-zero, so a scripted render cannot quietly publish missing scenes.

## Dead air

Real apps make you wait — weights loading, a long generation. Rather than
shorten the wait (which would film a half-ready app), capture **records** it:

```js
markDeadAir(gaps, { from, to, reason: 'waiting for the model', keepHead: 6 });
```

`degap` then splices those spans out of the recording **and** re-times every
beat onto the shortened video in the same step. That ordering is the trick —
`overlay` keys each caption to an absolute `beat.start`, so doing both at once
means overlay and render need no notion of gaps at all. `render` picks up
`base.degapped.mp4` automatically.

It is idempotent (`degapped: true` guards a second splice) and keeps the
original timings in `work/timeline.raw.json`. To start over:

```bash
mv work/timeline.raw.json work/timeline.json && rm -f work/base.degapped.mp4
```

`degap --dry-run` prints the cut and the new beat times without writing.

## Requirements

On x86_64 Debian/Ubuntu, `./scripts/install-x86_64.sh` installs all of it, including the
Kokoro venv and models (`--gpu` for Kokoro on an NVIDIA GPU). Elsewhere:

- Node >= 22, `playwright-core`, and a Chromium (the Playwright cache is found
  automatically; so is a local Chrome). Run `npm install` after cloning **and
  after pulling a branch that changes it** — `node_modules` is not in git, and
  checkouts from before that change lose `playwright-core` on update.
- `ffmpeg` + `ffprobe` with `libx264` and `libvpx-vp9`

## Layout

```
cofisample/
  cli.mjs              the entry point
  core/
    profile.mjs        loader + strict validation
    capture.mjs        the beat loop, timeline, gap collection
    browser.mjs        Chromium launch + video recording
    cursor.mjs         synthetic cursor, eased movement
    gaps.mjs           dead-air recording
    degap.mjs          cut + re-time    (degap.test.mjs covers the maths)
    overlay.mjs        caption/ring compositing
    template.mjs       the overlay page
    theme.mjs          design-token parsing, fallback palette
    narrate.mjs        speak the captions  (narrate.test.mjs covers the fitting)
    subtitles.mjs      SRT/VTT generation  (subtitles.test.mjs covers it)
    audio.mjs          clip measuring, tempo fitting, the mix graph
    tts/               index.mjs picks a provider; say.mjs offline, cloud.mjs
                       API, local.mjs any local engine by command template
  tools/kokoro_tts.py  batch bridge to kokoro-onnx (which ships no CLI); runs
                       under YOUR python, never imported by cofisample
    render.sh          ffmpeg encode
    manifest.mjs       the viewer contract  (manifest.test.mjs covers it)
    probe.mjs          look at any URL, report drivable handles
    probe-controls.mjs …and the ones that are not buttons: checkboxes, radios,
                       selects, graph ports. Every selector it returns is
                       proved unique before it is returned
    evidence.mjs       …and what the page SAYS about itself, for the writers
    explore.mjs        walk the app's own navigation, probing each screen
    explore-nav.mjs    what counts as navigation (links and tabs by default)
    plan.mjs           screens → a beat list with an arc, and per-screen weights
    plan-controls.mjs  a beat for every checkbox/radio/select/connection
    refusals.mjs       the short list of what cofisample will not press, shared by
                       every path that can operate a control
    duration.mjs       how long a beat list will run (calibrated, no capture)
    fit.mjs            extend/shorten to a target: holds first, then scenes
    tour-command.mjs   cofisample tour + cofisample fit
    explore-llm.mjs    the model-guided half of the walk (strictly additive)
    navigate.mjs       "what next?" — proposes via LLM, disposes in code
    llm/               index.mjs picks an engine; compatible.mjs any OpenAI-
                       compatible server (local or hosted), anthropic.mjs,
                       openai.mjs, http.mjs the shared POST + JSON recovery
    listen.mjs         bind a port that is free, rather than dying on EADDRINUSE
    scaffold.mjs       turn a probe into a runnable profile
    script-command.mjs re-read the app and rewrite the dialogue in place
    script/            index.mjs picks a writer; heuristic.mjs offline,
                       cloud.mjs Claude/OpenAI, apply.mjs the whitelist that
                       lets a writer set words and nothing else
    registry.mjs       the list of connected applications (~/.cofisample)
  actions/builtin.mjs  the generic actions
  actions/interact.mjs check / choose / selectOption / connect / awaitResult
    server.mjs         JSON API for the browser UI (localhost only)
  scripts/
    cofisample            single entrypoint (./scripts/cofisample help)
    cofisample-core.sh    pipeline + status + profile resolution
    cofisample-ux.sh      the interactive wizard
  web/                 the browser UI (index.html, app.js, beats.js,
                       connect.js, shared.js, app.css)
  player/              preview shell (Range-aware server); manifest.js locates
                       and resolves dist/manifest.json, player.js applies it,
                       audio.js the mute + caption-track controls
  examples/demo-app/   a stand-in application to film, so the demo profile
                       needs nothing of yours running
```

`examples/demo-app/` is a tiny stand-in application — a header, a scrollable
list, an input and one button — shipped so `profiles/demo-app` is reproducible
without any application of your own:

```bash
python3 -m http.server 5170 --directory examples/demo-app
./scripts/cofisample build --profile profiles/demo-app
./scripts/cofisample serve --profile profiles/demo-app
```

`profiles/demo-app` was generated from it by `cofisample init` and edited no
further, so it is exactly what you get on your own app. `work/` and `dist/` are
build output and are not committed — the commands above regenerate them.

## Notes

- Preview through `cofisample serve`, not `python3 -m http.server`: browsers seek
  `<video>` with byte-range requests, and a server that ignores them makes the
  scrub bar and every chapter button look broken while playback works fine.
- `render --offset N` shifts every caption if the recorder's wall clock and the
  encoded PTS disagree; `render --loop` trims the outro for a silent loop.
# cofisample

## License

Apache License 2.0 — copyright © 2026 Coficube LLC. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).
Third-party tools cofisample uses, and their licenses, are listed in
[`ACKNOWLEDGEMENTS.md`](ACKNOWLEDGEMENTS.md).

