# Re-voice: swap the narration voice without re-shooting

**Status:** design, approved 2026-09-01
**Scope:** one command, and the web control for it, that changes a finished
video's voice in seconds instead of minutes.

**Context:** this is the second of four sub-projects agreed on 2026-09-01 for
voice selection. The others — a gender-aware voice roster, a picker over it, and
per-beat voices — are queued behind this one and are NOT in this spec.

## What already works, and what does not

Re-voicing is already possible today, in two commands:

```bash
cofisample narrate --profile P --provider cloud --voice nova
cofisample render  --profile P
```

`narrate` and `render` are independent stages over `work/`, so neither re-runs
the capture. This spec therefore does not build re-voicing. It closes four gaps
around a capability that is already there:

1. **Two commands, and undiscoverable.** Nothing in `help` says the voice can be
   changed without re-shooting.
2. **The choice does not stick.** `--voice` overrides one run; `profile.narration`
   still pins the old voice, so the next `build` silently reverts — and the
   shipped video and the profile that claims to describe it disagree.
3. **Slow for what it is.** `render` produces mp4, WebM and AV1; the AV1 pass is
   the slowest part of the pipeline and is worthless while comparing voices.
4. **The web UI cannot do it.** It displays `provider/voice` as read-only status.

## Decisions taken

| Question | Decision |
|---|---|
| Persist the choice? | **Try by default, `--save` writes it into the profile.** |
| Audition feature? | **No.** Once re-voicing is seconds, the audition problem mostly dissolves, and a deliberately-wrong fragment in `dist/` is a confusing artifact. |
| Default outputs | **mp4 only**; `--all` for the full set. The mp4 is what you watch to judge a voice; AV1 is for publishing, and publishing is `build`. |

## The command

```bash
cofisample revoice --profile P --voice nova                            # try it
cofisample revoice --profile P --provider cloud --voice nova --save    # keep it
cofisample revoice --profile P --voice af_heart --all                  # all cuts
```

`revoice` is `narrate` followed by `render`, with a narrower default. It reads
`work/base.degapped.mp4` and `work/timeline.json` and **writes neither**, which
is what makes it safe to run repeatedly while deciding.

Declared in `core/flags.mjs` in the `pipeline` group — never in `cli.mjs` —
taking `profile`, `work`, `dist`, `provider`, `voice`, `rate`, `--save`, `--all`.

### The guards are satisfied, not bypassed

`render.sh` refuses a `narration.m4a` whose recorded base duration disagrees with
the video by more than 0.5s. Because the base video is untouched, a re-voice
satisfies that check **by construction**: the new narration is measured against
the same cut the old one was.

No exemption is added for a stage that "knows" the video did not change. That
guard exists precisely because a stale audio track produces a video that looks
fine, and a stage asserting its own innocence is how such guards stop working.

### What it refuses

With no `work/base.degapped.mp4` and no `work/timeline.json` there is nothing to
re-voice — that is a `build`, not a re-voice. It says so and names the command,
rather than half-running `narrate` against an empty work directory.

## Two places a voice can be remembered, and one reader

Work in flight elsewhere added a terminal voice picker
(`scripts/cofisample-voice.sh`) that remembers a pick per profile in
`$PROFILE_DIR/.cofisample-voice`. That is a second place a voice can be chosen,
and it collided with `--save` writing `profile.mjs`.

**Reconciled 2026-09-01, and already implemented** (`core/voice.mjs`):

| Layer | Means | Committed |
|---|---|---|
| `--provider` / `--voice` | this run, typed just now | — |
| `.cofisample-voice` | this machine, "try it" | no (gitignored) |
| `profile.mjs` narration | this app, "keep it" | yes |

Precedence is the loudness of the act, and `resolveVoice` in `core/voice.mjs` is
the only reader. It returns the `source` of every layer, which `doctor` prints.

This maps exactly onto the try/keep distinction `revoice` already draws: the
wizard writes the sidecar, and **`revoice --save` writes `profile.mjs`** — the
one that survives a clone. So `--save` keeps the design below unchanged.

The bug this fixed is worth recording: the wizard honoured its override and
`cofisample build --profile P` ignored it, so the same profile spoke differently
depending on which door you came through, and the shell was the only thing that
knew the file existed.

## `--save`: editing a file nobody has ever edited

Only `scaffold` writes `profile.mjs`, wholesale, at creation. Nothing has edited
one in place, and these are hand-written JS files carrying long comment blocks —
the stock profile's narration comment discusses `provider` and `voice` at length,
in prose. **A naive regex hits a comment before it hits the code.** There is no
parser available and no new dependency is permitted.

`core/profile-edit.mjs` therefore exports a pure function:

```js
setNarrationVoice(source, { provider, voice })
  -> { source }  |  { refuse: reason }
```

It:

- locates the `narration: {` object and tracks brace depth to find its end;
- **skips `//` and `/* … */` spans**, so prose cannot be mistaken for a key;
- replaces `provider:` / `voice:` within that block, **inserting `voice:` after
  `provider:` when absent** — the stock profile deliberately pins no voice, so
  insertion is the common case, not the exception;
- **refuses** when the block is not found, or when the existing value is not a
  plain string literal. `voice: process.env.COFISAMPLE_VOICE` is legitimate
  configuration and must never be clobbered.

On a refusal the command prints the exact two lines to paste and exits without
touching the file. A corrupted `profile.mjs` costs the whole profile; pasting two
lines costs five seconds. Refusing beats guessing.

A `.bak` is kept, as `script` already does for `beats.json`.

**`--save` writes only after the render succeeds.** A failed synthesis or a
missing `libopus` must not leave the profile claiming a voice the video does not
have — that is the same disagreement between profile and artifact that `--save`
exists to prevent, and writing first would manufacture it on every failure.

Pure source-in, source-out, so every case is testable from strings with no
filesystem — the same shape as `fit.mjs` and `refusals.mjs`.

## The web UI

The existing read-only `provider/voice` status line becomes a control:

- a provider select and a voice select, populated from **`voiceReport()`** —
  which is already built, already tested, and currently called by nothing;
- a Re-voice button running the stage through `runStage` in `web/runner.js`
  (`/api/run` streams SSE; a bare `fetch(...).json()` fails);
- the usual loading / success / error feedback, so a re-voice that failed never
  looks like one that worked.

### This crosses a security boundary

`core/server-run.mjs`'s `OPTIONS` is the browser's allowlist: values become
`spawn` argv, and a test asserts every option a stage declares has an entry. So
the `revoice` stage needs a `STAGES` entry and `OPTIONS` entries for `save` and
`all`, each **refusing** rather than clamping or dropping.

**Corrected after checking the code.** An earlier draft of this spec said
`provider` and `voice` needed validators written, with a tighter regex
(`/^[A-Za-z0-9_][\w-]{0,63}$/`) to stop a leading hyphen becoming a flag. Both
claims are wrong:

- `provider` and `voice` validators already exist (`core/server-run.mjs` ~160–163)
  and the `narrate` stage already lists both.
- The leading-hyphen trap is already handled. `plain` is
  `typeof v === 'string' && v.length > 0 && !v.startsWith('-')` — it refuses that
  shape explicitly.

Adopting the tighter regex would have **replaced a working validator with one
that rejects legitimate voice ids** for containing characters outside `[\w-]`.
The only real gap is an unbounded length, so `voice` gains a 64-character
ceiling and nothing else.

The lesson is worth keeping: the trap CLAUDE.md documents is real, and the
instinct to harden was right — but the check is to read the validator before
rewriting it, not to assume the documented mistake was made here.

## Testing

- `setNarrationVoice` — table-driven over sources including: a comment that
  mentions `provider:`, a narration block with no `voice:` key, a non-literal
  value, a missing narration block, and nested braces inside the block.
- `revoice` refusing an empty `work/`, naming `build`.
- The `OPTIONS` coverage test already fails if a validator is missing; add cases
  asserting a leading-hyphen voice and an over-long voice are **refused**.
- The browser half — the selects populating, the button running the stage — via
  the `run-cofisample` driver, because no unit test executes `web/*.js`.

`npm test` continues to need no browser, no network and no key.

## Out of scope

- The gender-aware voice roster, the picker over it, and per-beat voices. Each is
  its own spec.
- Auditioning, in any form.
- Changing what `build` does.
