# A gender-aware voice roster

**Status:** design, approved 2026-09-02
**Scope:** teach `core/tts/` what it can honestly know about each voice — gender
and locale — and let the web picker filter on it.

**Context:** the first of the remaining voice sub-projects agreed on 2026-09-01.
`revoice` (swap a video's voice without re-shooting) shipped 2026-09-02. Per-beat
voices are queued behind this and are NOT in this spec.

## What each engine can actually tell us

Measured on this machine, not assumed:

| Engine | Voices | Gender | Locale |
|---|---|---|---|
| Kokoro (`local`) | 54 | **derivable, 54/54** | derivable |
| macOS `say` | 184 | **not published** | published |
| OpenAI (`cloud`) | 10 | not published | not published |
| ElevenLabs (`cloud`) | varies | API only, over the network | API only |

Kokoro ids are `<lang><gender>_<name>`. Every prefix present here — `af am bf bm
ef em ff hf hm if im jf jm pf pm zf zm` — ends in `f` or `m`, and the first
character gives the language: `a` American English, `b` British, `e` Spanish,
`f` French, `h` Hindi, `i` Italian, `j` Japanese, `p` Brazilian Portuguese,
`z` Mandarin. So `af_heart` is female, `en-US`.

`say -v '?'` prints `Albert  en_US  # Hello! My name is Albert.` — a name, a
locale, and a sample sentence. No gender field.

## Decisions taken

| Question | Decision |
|---|---|
| An engine that cannot report gender | Report `unknown`, keep the control visible but **inert with a stated reason**, and **never hide a voice**. |
| Roster shape | `voices()` returns `{ id, gender, locale }[]` — one list, not a parallel one. |
| Scope beyond gender | Locale rides along (same parse, same pass). No ElevenLabs network call. |

The unavailable-engine rule and the unknown-gender rule are the same rule: an
engine that lists no voices means "type a name yourself", never "it has no
voices"; a voice whose gender is unknown means "we do not know", never
"probably male". Nothing downstream may collapse either into an absence.

## We do not guess gender from a name

`say` ships 184 voices whose only identity is a first name. Guessing gender from
those names would mean shipping a 184-entry name→gender table, which:

- misgenders real people — `Soumya`, `Aman`, `Amira` are not decidable from a
  Western prior, and the list spans dozens of locales;
- is exactly the invented, drifting list this codebase treats as a defect;
- is acted upon. A wrong gender label is worse than an absent one, because the
  user filters on it and never sees what it hid.

**A test pins this.** Every `say` voice must report `gender: 'unknown'`. A future
change that adds a name table turns that test red and has to argue with this
section rather than quietly shipping.

## The contract

`core/tts/`'s provider modules already share one shape (`name`, `available`,
`unavailableReason`, `synthesize`, optional `voices`). This changes one member:

```js
voices(config) -> { id: string, gender: 'female'|'male'|'unknown', locale: string|null }[]
```

`voiceReport(config)` passes the objects through unchanged. Its existing
guarantees hold: it never throws, and a provider that cannot enumerate returns
`[]`, which still means "name one yourself".

**`locale` is normalised to BCP-47 with a hyphen** — `en-US`, never `en_US`.
The two engines that publish one disagree on the separator (`say` prints
`en_US`, Kokoro's prefix implies `en-US`), and normalising at the source is the
difference between a consumer filtering on one form and a consumer that has to
know which engine produced the string. An engine that publishes no locale
reports `null`, never `''` — absent and empty must not look alike, for the same
reason `unknown` is not `''`.

**No `voiceIds` helper.** An earlier draft proposed one; checking the actual
consumers showed nothing needs it — see below. A helper with no caller is
boilerplate.

### Per provider

- **`local` (Kokoro)** — parse the id. Second character to gender, first to
  locale. An id matching no known pattern reports `unknown`/`null` and is still
  listed: a future voice with a new prefix must remain selectable.
- **`say`** — parse `say -v '?'` for name and locale; gender is always
  `'unknown'`.
- **`cloud`** — `unknown`/`null` for both, for OpenAI and ElevenLabs alike.

## Consumers

Exactly two things read `p.voices`, verified rather than assumed. Both must
change in the same commit as the shape, because an object array otherwise
renders as `[object Object]` — loud and immediate, but still broken.

1. **`scripts/cofisample-voice.sh:94`** — a node heredoc emitting TSV. Its `v`
   row becomes `v <provider> <id> <gender> <locale>`, which the shell parses with
   the field splitting it already uses. This file belongs to a parallel session;
   the change is one line inside the heredoc and was agreed before writing.
2. **`web/voice-picker.js`** — `voiceOptions` reads `.id` for the datalist and
   gains the gender data.

### The web control

A gender select (Any / Female / Male) beside the existing provider and voice
controls, narrowing the voice list.

When the selected engine reports every voice `unknown`, the control **stays
present and goes inert**, showing why ("this engine does not publish voice
genders"). Two properties, both deliberate:

- it never disappears, because a control that comes and goes as you switch
  provider reads as a bug;
- it never hides a voice, so choosing "female" on `say` cannot empty a list of
  184 perfectly usable voices while looking like it worked.

## Testing

Offline, no engine installed, no network:

- **Per-provider parsers, table-driven.** Every Kokoro prefix present here maps
  to the right gender and locale; an unmatched id reports `unknown` and is still
  returned.
- **The refusal to guess**, as above: every `say` voice reports
  `gender: 'unknown'`.
- **`voiceReport` shape** — every entry carries `id`, `gender` and `locale`, for
  available and unavailable providers alike.
- **`voiceOptions`** — filtering by gender, and the all-unknown engine rendering
  the control inert rather than empty.
- **The TSV contract** — the heredoc's `v` rows carry id, gender and locale.
- **The browser half** via the `run-cofisample` driver, because `npm test` never
  executes `web/*.js`.

`npm test` continues to need no browser, no network and no key, and must pass on
a machine with no TTS engine installed at all.

## Out of scope

- The terminal wizard's own gender filter. The data reaches it via the TSV row;
  what it does with it belongs to whoever owns that picker.
- ElevenLabs metadata over the network. That is a caching question and deserves
  its own design rather than being smuggled into a listing function.
- Per-beat voices.
