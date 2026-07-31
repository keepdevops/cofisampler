# herocap

Record a **real application UI** and composite it into a captioned hero video.
No mockups, no faked numbers, no screen-recording by hand.

```
capture ──▶ degap ──▶ overlay ──▶ narrate ──▶ render ──▶ player
 (real)     (cut)     (callouts)   (voice)     (ffmpeg)   (play/pause/chapters)
                                   optional
```

The engine knows nothing about your app. Everything app-specific — the URL, the
DOM handles, the beats, the readiness checks, the design tokens — lives in a
**profile**.

## Start here

Two front ends over the same core — use whichever suits:

```bash
./scripts/herocap ui      # terminal wizard
./scripts/herocap web     # browser UI on :4180
```

Both let you pick one of your connected applications or connect a new one. There
is no per-app setup to write first.

The **browser UI** adds a visual element picker: it screenshots your app and
draws a labelled hotspot over every handle it found, so you can see what herocap
will drive before scaffolding. It also edits beats (caption, order, hold),
streams each pipeline stage's log live, and plays the rendered video inline.

> It shows a **still** rather than an iframe on purpose: most applications send
> `X-Frame-Options` or a `frame-ancestors` CSP, so the very apps this is for
> cannot be embedded. A screenshot plus element geometry works everywhere.

The server binds to `127.0.0.1` only — it runs pipeline stages and writes files,
which is not something to expose.

To connect an app without the wizard — herocap opens the URL, looks at the page,
and scaffolds a profile from what it actually finds:

```bash
./scripts/herocap init --url http://localhost:5173
./scripts/herocap apps                    # everything you have connected
./scripts/herocap probe --url http://...  # just show me the handles you'd use
```

If a probe comes back nearly empty, the app had not finished rendering. Give it
longer — `--settle` is in seconds, default 1.5, and the browser UI has the same
control in its connect dialog:

```bash
./scripts/herocap probe --url http://localhost:5173 --settle 6
./scripts/herocap init  --url http://localhost:5173 --settle 6
```

`init` writes `profile.mjs` + `beats.json` using only built-in actions, so the
result **runs immediately** — then you edit `beats.json` to make it good. It
never invents a selector: a beat it cannot anchor to something real is skipped
and reported.

Two things worth knowing about a scaffold:

- **A click beat really clicks your app.** Read the generated `beats.json`
  before capturing if that has consequences. The `type` beat deliberately does
  not submit (`submit: false`) for the same reason.
- The probe sees the page in **one** state, so state-changing beats are placed
  last, where they cannot invalidate the handles the other beats were built
  from. Reorder once you know what your app does.

## Is the app-then-herocap order the same for every app?

**Yes for the order, no for the steps.** herocap films a *live* UI, so the target
app must be running before you capture — that never changes. What differs is how
you bring it up, and whether there is more than one phase:

| App | Bringing it up |
|---|---|
| a plain dev server | `npm run dev` — one step, done |
| a multi-process stack | bring the services up, **then** press Launch in the UI — the parts that cost money often do not start themselves |
| anything behind auth | start it, then log in — or script the login as a custom `preflight`/action |

Because that is app knowledge herocap cannot infer, a profile **declares** it:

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

`doctor`, the wizard and the web UI all show those steps, so whoever runs the
capture sees the prerequisites instead of guessing. Two related hooks make it
enforceable rather than advisory:

- **`preflight({ url, log })`** — throw to abort *before* recording when the app
  is not actually ready. This is where "is the backend up?" belongs.
- **`ready`** — a selector that must appear after load, so a page that never
  booted fails in the first second.

`herocap startup --profile DIR` prints the steps for scripting.

Then drive the pipeline, on any connected app:

```bash
./scripts/herocap build      # capture → degap → overlay → render
./scripts/herocap status     # what is in work/ and dist/, and is it consistent
./scripts/herocap serve      # preview with working seek + chapters
```

Profile resolution for those: `--profile DIR` > `$HEROCAP_PROFILE` >
`.herocap-profile` (set with `herocap profile DIR`) > `./profile.mjs`.

`.herocap-profile` holds an absolute path to one of *your* applications, so it
is git-ignored: it belongs to a clone, not to the repository. A fresh checkout
therefore has no default profile — pass `--profile`, or set one once with
`herocap profile DIR`.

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

## Narration and subtitles

`herocap narrate` speaks the captions and writes real subtitle files. It is
**optional and off** unless a profile enables it — every profile written before
this existed renders the same silent video it always did.

```
herocap narrate --dry-run     # what each line says, and the room it has
herocap narrate               # work/narration.m4a + dist/hero.srt + hero.vtt
herocap render                # muxes the track in if it is there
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
discover on playback. `herocap doctor` prints which voice would be used, and
why not, if it cannot be.

The engine has **no bearing on the published file**. Whatever produces the WAV,
`render` muxes AAC into the MP4 and Opus into the WebM cuts, so Cloudflare and
LinkedIn cannot tell the difference. Pick on how it sounds.

#### `local` — free, and good enough to publish

Defaults to **Kokoro-82M**: Apache-2.0 (so commercial use is genuinely
unencumbered), 82M parameters on CPU, and close enough to a commercial voice
that most listeners do not pick it out. It is flat on drama, which does not
matter for product narration.

```bash
pip install kokoro-onnx soundfile
# then put kokoro-v1.0.onnx and voices-v1.0.bin in ~/.herocap/models/
#   https://github.com/thewh1teagle/kokoro-onnx/releases
```

```js
narration: { enabled: true, provider: 'local', voice: 'af_heart' },
```

Set `HEROCAP_PYTHON` to use a virtualenv rather than your system Python, and
`HEROCAP_KOKORO_MODEL` / `HEROCAP_KOKORO_VOICES` to keep the models elsewhere.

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
`herocap overlay && herocap render` is the whole loop. `--presenter FILE` tries a
clip against a profile that has not opted in; `--no-presenter` renders without.

### Recording the take with your laptop camera

`herocap present` plays the finished silent cut fullscreen and records you
narrating over it:

```
herocap build --no-presenter     # the silent cut, to talk to
herocap present                  # 3, 2, 1 — then talk over it
herocap narrate                  # your voice + transcribed captions
herocap overlay && herocap render
```

The take lands at the profile's `presenter.source`, so the rest of the pipeline
picks it up with no further configuration. The previous take is kept as
`.prev` — a retry that turns out worse than the one it replaced is recoverable.

Narrating to the **finished** cut rather than during `herocap capture` is what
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

**The pre-flight check.** Before every take, herocap samples the real devices for
a couple of seconds and reports what it got — the last frame the camera
delivered, and the level the microphone heard:

```
herocap present --check           # check and stop, without recording anything
herocap present --no-check        # skip it and go straight to the countdown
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
speakers on and unmuted. If the beep is not heard, herocap says so and falls back
to the wall clock, which can be ~0.5s out.

```
herocap present --devices                # what this machine can record from
herocap present --camera "studio"        # by name fragment, or an index
herocap present --mic 1 --countdown 5
herocap present --camera-size 1920x1080
herocap present --takes 5                # more runs at it before R runs out
```

Or from the web UI: **Narration take** in `herocap web` has the same device
pickers, a **Check camera & mic** button that shows the frame and a level meter,
and a **Record a take** button. Afterwards the panel reports the take's length
and whether it was aligned by the beep or by the wall clock.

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
# into ~/.herocap/models/ggml-base.en.bin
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

Audio lands as **AAC in the MP4 and Opus in the WebM cuts** — WebM admits no
other audio codec, so the track is re-encoded rather than copied.
`herocap render --no-audio` forces the silent cut regardless.

`video.title` and `video.tagline` are optional and only affect the preview
player: they ride into `dist/manifest.json` (below), and the player names the page
from that. The player itself is app-agnostic and ships with no application's name
in it, so a profile that omits `title` previews under its `name` instead.

## The viewer manifest

The player is shared by every profile and served from herocap, not from the
profile, so `render` writes **`dist/manifest.json`** as the one channel between
them — what to play, what to call it, what colour to use:

```json
{
  "herocap": 1,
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
`herocap serve` makes reachable. A dist rendered before manifests existed still
previews: the player falls back to `dist/chapters.json` plus the webm/mp4 pair,
and says on the page that it did.

> A manifest fetched from **another origin** needs CORS headers from whatever
> hosts it. `herocap serve` sends none, because it only ever serves its own.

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
herocap login --profile ./my-app       # opens a real browser; YOU sign in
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
  `herocap/cursor` so movement is filmed, not teleported.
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

- Node >= 18, `playwright-core`, and a Chromium (the Playwright cache is found
  automatically; so is a local Chrome)
- `ffmpeg` + `ffprobe` with `libx264` and `libvpx-vp9`

## Layout

```
herocap/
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
                       under YOUR python, never imported by herocap
    render.sh          ffmpeg encode
    manifest.mjs       the viewer contract  (manifest.test.mjs covers it)
    probe.mjs          look at any URL, report drivable handles
    scaffold.mjs       turn a probe into a runnable profile
    registry.mjs       the list of connected applications (~/.herocap)
  actions/builtin.mjs  the generic actions
    server.mjs         JSON API for the browser UI (localhost only)
  scripts/
    herocap            single entrypoint (./scripts/herocap help)
    herocap-core.sh    pipeline + status + profile resolution
    herocap-ux.sh      the interactive wizard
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
./scripts/herocap build --profile profiles/demo-app
./scripts/herocap serve --profile profiles/demo-app
```

`profiles/demo-app` was generated from it by `herocap init` and edited no
further, so it is exactly what you get on your own app. `work/` and `dist/` are
build output and are not committed — the commands above regenerate them.

## Notes

- Preview through `herocap serve`, not `python3 -m http.server`: browsers seek
  `<video>` with byte-range requests, and a server that ignores them makes the
  scrub bar and every chapter button look broken while playback works fine.
- `render --offset N` shifts every caption if the recorder's wall clock and the
  encoded PTS disagree; `render --loop` trims the outro for a silent loop.
# herocap
