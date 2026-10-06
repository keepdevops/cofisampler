# Two speakers in one video

**Status:** design, approved 2026-09-02
**Scope:** let a beat name **who says it**, so a video can be a conversation
between a narrator and a second voice. Roles are named in the profile; beats
name a role, never an engine's voice id.

**Context:** the last of the voice sub-projects agreed on 2026-09-01. `revoice`
shipped 2026-09-02, the gender-aware roster the same day, and the connect
dialog's voice picker immediately after. Each of those chose **one** voice for a
whole video. This is the one that makes a video hold two.

## What is already true

Worth stating, because most of this feature is plumbing between parts that
already exist:

| Fact | Where | Consequence |
|---|---|---|
| `synthesizeBatch` takes a per-job `voice` | `core/tts/local.mjs:249` | Kokoro can already speak a cast in one process — it builds a ~300MB ONNX graph per process, so this matters. |
| `say` and `cloud` synthesise line by line | `core/tts/say.mjs:78`, `core/tts/cloud.mjs:109` | A per-line voice costs nothing there. |
| Every stage after synthesis is already per-cue | `windows`, `fitTempo`, `clips`, `sidecarCues` | Timing, fitting and subtitles need no new concepts. |
| Exactly one voice is resolved per run | `core/narrate.mjs:84 resolveVoice` | This is the only thing standing in the way. |
| `loudnorm` runs on the **mixed** track | `core/audio.mjs:105 mixGraph` | It cannot bring two engines level with each other. See "Loudness". |

## Decisions taken

| Question | Decision |
|---|---|
| What a beat names | A **role** (`"voice": "customer"`), never a voice id. |
| Where the cast lives | `profile.mjs`, under `narration.cast`. |
| Engines per video | **Any engine per role.** A cast may mix Kokoro and `say`. |
| A beat with no `voice` | Speaks in the profile's existing top-level voice. Unchanged. |
| A beat naming an unknown role | **Refused**, listing the roles that exist. |
| `--voice` / `--provider` with a cast | **Collapses** the cast — every line in that one voice — and says so. |
| `revoice --save` with a cast | **Refused**, naming the fix. |
| Who assigns roles | A person. `core/script/apply.mjs` stays a four-field whitelist. |
| Two speakers inside one beat | **Out of scope.** See "The second slice". |

### Why a role and not a voice id

`"voice": "af_heart"` puts an engine's vocabulary into `beats.json`. That file is
the script — what the video says and how long it lasts — and it should survive
being rendered on a machine where Kokoro is not installed. It also breaks the
collapse rule: `--provider say` would leave a dozen Kokoro ids in the script
meaning nothing, and something would have to decide, silently, what to do with
them. A role name has an answer for that: look it up in the cast, and if the
cast has been overridden, use the override.

### Why the cast is in `profile.mjs`

`narration.provider` and `narration.voice` already live there, and the split the
repo already draws is that `beats.json` carries *what the video says* while
`profile.mjs` carries *how this application is filmed and spoken*. A voice id is
engine configuration. The role name — the part that is authorial — stays in
`beats.json` where the words are.

## The data model

```js
// profile.mjs
narration: {
  enabled: true,
  provider: 'local',        // unchanged: the default speaker
  voice: 'af_heart',
  cast: {
    customer: { provider: 'say', voice: 'Daniel' },
    expert:   { voice: 'am_michael' },   // provider omitted → inherits 'local'
  },
},
```

```json
{ "id": "30-ask", "caption": "Can it read my Postgres?", "voice": "customer" }
```

`cast` absent is the current behaviour exactly. A cast member may omit
`provider` and inherit the top-level one, because the common case is two voices
from one engine and repeating `provider: 'local'` invites the two lines to drift
apart.

There is no `cast.narrator` entry by default. The unnamed speaker is
`narration.provider`/`narration.voice`, which is what every profile in the repo
already has — inventing a reserved role name would mean an existing profile
suddenly has a cast of one.

## The chain

Five hops. The second is the one that silently eats features.

1. **`core/beats-schema.mjs`** — `voice` joins the field table, and
   `voice: 'when-set'` joins `TIMELINE`. **No stage after capture reads
   `beats.json`**, so a field missing from that list does not exist as far as
   narrate is concerned. The file's own comment records `narration` shipping
   this way: "a documented feature with no effect."
2. **`core/subtitles.mjs:cuesFromTimeline`** — each cue carries `voice`, the
   role name or `null`.
3. **New `core/cast.mjs`**, pure — no filesystem, like `fit.mjs` and
   `refusals.mjs`:
   - `resolveCast(narration)` → `{ roles: Map<string, {provider, voice}>, notes }`
   - `speakerFor(cue, cast, fallback)` → `{ provider, voice }`, throwing on an
     unknown role and naming the roles that exist
   - `collapse(cast, override)` → every role mapped to one speaker

   Pure because role→engine resolution is the part that decides what a public
   video sounds like, and it should be assertable from plain values without
   ffmpeg, a browser or an API key. It also keeps `narrate.mjs` (302 LOC) from
   growing past the 300-line line.
4. **`core/narrate.mjs:clipName`** — already hashes `text voice rate
   providerName`. It takes the **cue's** provider and voice instead of the run's.
   No format change; re-casting one beat invalidates one line's cache.
5. **`synthesizeAll`** — groups jobs by provider and drives each engine once.
   Every distinct provider is resolved **before anything is written**, keeping
   the existing invariant: a run that is going to fail on a missing API key
   fails having synthesised nothing, rather than leaving half its outputs for
   the next stage to treat as whole. `local.mjs` keeps its single process for
   however many Kokoro voices the cast uses.

`work/narration.json` gains `provider` and `voice` per cue, so the report says
who spoke each line rather than only how fast.

## Loudness

This is the real cost of allowing two engines, and the only part of the design
that is not plumbing.

`mixGraph` applies `loudnorm=I=-16:TP=-1.5:LRA=11` to the **finished mix**. That
sets the programme level; it cannot equalise two engines against each other. The
function's own comment records the measurement: on the same seven lines, **Kokoro
came out 5.7 dB quieter than macOS `say`**. A mixed cast therefore ships with one
speaker audibly quieter, and nothing today would say so.

**Fix:** measure each raw clip's integrated loudness with `ffmpeg … ebur128`,
compute a flat gain with a pure `gainFor(measuredLufs, targetLufs)`, and fold
`volume=NdB` into the filter chain `applyTempo` already runs — no extra encode
pass. The fitted-clip cache name carries the gain the way it already carries the
tempo factor, so changing the target does not reuse a clip levelled for the old
one.

A flat measured gain, **not** a per-clip `loudnorm`: single-pass loudnorm over a
two-second line is unreliable and compresses the delivery, and the arithmetic of
a gain is pure and therefore testable.

**Gated on the run using more than one distinct `{provider, voice}`.** A
single-voice video keeps exactly today's audio, and the new behaviour exists only
where the new feature does.

## Precedence, collapse and `--save`

There are two `resolveVoice`s today — `core/voice.mjs:84`, which answers
"which voice does this profile speak in" across all three doors, and
`core/narrate.mjs:84`, which decides whether a `--provider` override drops the
profile's voice for one run. Collapse belongs to the first.

`core/voice.mjs` is already the one reader for "which voice does this profile
actually speak in", ordered by the loudness of the act: a typed flag beats the
`.cofisample-voice` override file, which beats the profile. Its header records
why it exists — two doors gave two answers and nothing said so.

Collapse belongs there. An explicit `--voice` or `--provider` means "give me the
single-voice version": every role speaks it, and the run reports

```
▸ cast of 2 overridden — all lines in say/Samantha
```

Silent flattening is precisely what that module exists to prevent, so the line is
part of the feature, not logging.

`revoice --save` is **refused** while a cast exists, naming the fix. `--save`
writes one resolved voice into the narration block; doing that after a collapse
would leave the cast in the file, unused and outranked, with nothing said. A
person editing `narration.cast` by hand is a five-second cost; a silently dead
cast is a video that no longer holds a conversation and does not mention it.

## Doctor

`doctor` exists so a bad selector or a missing binary costs a second rather than
40s into a recording. `narrationCheck` reports one voice today; it grows to
report the cast, and to **refuse before capture** when:

- a role's engine is not available here;
- a beat names a role the cast does not define;
- a cast voice id is missing from a roster that can be enumerated.

That last one is the trap `.claude/skills/run-cofisample/SKILL.md` already
records against the demo profile's pinned Kokoro voice: a pinned id that is not
installed fails at **narrate**, after the capture, which is the expensive part. A
cast multiplies the ways to reach it, so doctor has to cover all of them.

## UI, and what the writer may not do

- **`web/beats-fields.js`** gains a per-beat role select, populated from the
  profile's cast. It offers **role names, never engine ids** — the same reason
  `beats.json` does.
- **Cast authoring stays in `profile.mjs`.** A browser cast editor means
  `core/profile-edit.mjs` learning to write a nested block, and that module is
  deliberately paranoid about the hand-written file it edits: it refuses
  anything that is not a plain string literal rather than risk rewriting a
  sentence in a comment. Teaching it nested objects is its own piece of work.
- **`core/script/apply.mjs` stays a whitelist of four fields.** Who speaks is
  authorial. A model assigning roles would produce a cast mix nobody chose, and
  the whitelist is what guarantees a bad generation can write a poor caption but
  never a broken profile.

## Testing

The weight is on pure tests, because the expensive failures here are quiet:

- `core/cast.test.mjs` — provider inheritance, an unknown role refused by name,
  collapse mapping every role, an absent cast behaving exactly as today.
- `core/audio.test.mjs` — `gainFor` arithmetic, and that the gate leaves a
  single-voice run's filter chain unchanged.
- `core/subtitles.test.mjs` — a cue carries its role.
- `core/beats-validate.test.mjs` — `voice` is in `TIMELINE`, so it survives
  capture.
- `core/doctor.test.mjs` — each of the three refusals above.
- `core/narrate.test.mjs` — the existing `resolveVoice` cases extended to a cast,
  and the collapse line.

Then `/run-cofisample` for a real two-engine render. The loudness claim is only
true if you hear it, and no test in this repo executes ffmpeg's mixer.

## The second slice

**Two speakers inside one beat** — `"narration": [{ "voice": "customer", "text":
"…" }, …]`, laid end-to-end inside the beat's window. This is what allows a
question and its answer over a single screen, rather than a conversation that can
only alternate as fast as the screen changes.

It is a strict superset of this slice: a string stays a string, an array is new.
It is deferred because line starts cannot be known until after synthesis, so it
inverts the synthesise-then-place order and touches the window arithmetic — the
part of this pipeline where a wrong answer is expensive and only visible in the
finished video.

Also out: `--cast-voice role=V` for overriding one role from the CLI, a browser
cast editor, and any attempt to match timbre across engines. Two engines will
still sound like two engines. Level is the only thing being equalised, and that
is the point of a cast.
