# Narration ranking — choose the best line, don't just replace

Date: 2026-10-01
Status: design approved in conversation, awaiting spec review
Builds on: `2026-09-30-capability-records-and-take-narration-design.md` (shipped)

## Problem

Today the last writer wins, at two levels:

- In the offline writer, an observed effect always replaces the label line
  (`{ ...writeBeat(...), ...effectLine(beat) }` in `core/script/heuristic.mjs`).
- In `composeScript`, the writer's line always replaces the beat's existing line.

Nothing compares lines. On a live take of the 127.0.0.1:3000 workbench that
produced, and burned into the picture:

- caption "Edit Agent, Lower these to reduce projected memory" — a panel title
  glued to its help text, when "Edit Agent" alone was the line;
- narration clipped by the word budget: "🚀 Launch Agent Swarm brings…";
- glyph noise: "✓ Swarm online ✕, agents, ● ● ●";
- a subjectless line: "It brings up ℹ Swarm launching —…".

`core/agent-score.mjs` does not help: it awards +2 per take effect and −1 per
dropped echo, which rewards a busier take, not better words.

## Decisions (from the conversation)

| Question | Decision |
|---|---|
| How to choose | **Deterministic rules** with a printed breakdown, in the style of `agent-score.mjs`. No LLM judge: local-first by default, and a verdict must be explainable and reproducible |
| What competes | The beat's **existing** line **and** the writer's candidates. The offline writer offers **several** candidates for an effect, not one |
| Granularity | **Per field**: caption and narration are chosen independently, matching hand-edit protection |
| Ties | **The existing line wins**, then the writer's primary, then alternatives in the order given — re-runs stay stable and undo stays exact |
| Where | Inside `composeScript`, so `script`, `script --from-take` and `tour` all rank |
| Out of scope | Feeding line scores into `agent-score`; async-effect lag; the later-screen digest fallback |

## The writer contract gains `alternatives`

A writer line may carry an optional `alternatives` array:

```js
{ id, caption?, narration?, chapter?, typeText?,
  alternatives?: [{ caption?, narration? }] }
```

- The line's own `caption` / `narration` are the **primary** candidate.
- Each alternative may set either field or both; a field it omits is not a
  candidate for that field.
- Documented in the header of `core/script/index.mjs`. The cloud writer's schema
  is unchanged (one candidate); alternatives from it are a later option.

`composeScript` splits `alternatives` off each line **before** `applyScript`,
because `applyScript` is a whitelist and would report the key as ignored. Every
alternative is then passed through the same per-field validation `applyScript`
uses (caption hard limit, narration max, `false` = silent), so a candidate can
never bypass the whitelist's rules. `checkLine` is exported for this.

## Candidates from the offline writer

When a beat has an effect, the heuristic writer returns:

- **primary**: today's effect line (unchanged behaviour when nothing ranks);
- **alternatives**, in this order:
  1. one per appeared item, up to three: caption = the item, narration =
     `<label> brings up <item>`;
  2. the label line `writeBeat` would have produced without the effect.

`core/script/effect-line.mjs` gains `effectCandidates(beat)` for (1); the label
line is already computed in `write` and is now kept instead of overwritten.

Alternatives get the same treatment the primary already gets in `write`: the
narration is trimmed to the beat's word budget with `toBudget`, and the in-pass
echo check applies. An alternative must not win by being the one candidate that
skipped the budget.

## Scoring — `core/script/rank.mjs` (new, pure)

`scoreLine(field, text, ctx) → { score, refused, breakdown: [{ check, points }] }`

`ctx = { words, effect, evidence, label }`:
- `words` — the beat's word budget (from fit, or `takeBudgets` for a take);
- `effect` — the beat's filmed effect, when there is one;
- `evidence` — the screen's digest for this beat's chapter (headings, help,
  items, buttons) plus the effect's words;
- `label` — the control's own label (`beatPlan`'s `target`).

| Check | Field | Points | Rule |
|---|---|---|---|
| grounded | both | **+2** | shares a word of ≥4 letters (case-insensitive) with `evidence` |
| named | narration | **+1** | does not start with "It", "This" or "That" |
| fits | narration | **+1** | word count ≤ `words` and not ending in "…" |
| over | narration | **−2** | word count > `words` — `narrate` would speed it up to fit |
| clipped | both | **−3** | ends in "…" (a writer or `toBudget` cut it) |
| long | caption | **−1** | over 52 characters (the soft limit in `apply.mjs`) |
| list | both | **−2** | contains two or more distinct items from the effect's `appeared` lists — an item counts as present when its first three words appear, because captions hold clipped items — or splits on ", " into three or more parts |
| glyph | both | **−2** | a token after the first that has no letter or digit and is not ordinary punctuation (— – - : , . ; ! ? …) — catches ✕ ● ↻ ℹ ✓ but not a leading icon on the app's own label |
| stock | both | **−1** | matches one of the writer's template phrasings — derived from `PRESS_LINES` / `PRESS_CAPTIONS` in `heuristic.mjs` (exported, never copied) — or a dialogue-memory stock stem |
| refused | both | — | contains `node@<n>,<n>` or selector syntax (`:nth-`, `[data-`, `#id.class` runs): never chosen while any other candidate exists |

Every number is a stated opinion and lives in one table at the top of
`rank.mjs`; changing one changes which lines win and the tests say which.
Empty or absent text is not a candidate. `false` (deliberately silent) is a
candidate scored 0 that always ties toward the existing line.

`rankBeat(before, primary, alternatives, ctx) → { chosen: { caption?, narration? }, notes }`
compares, per field, the existing value, the primary and the alternatives, and
returns the winner plus a note when the winner is not the primary.

## Where it runs

In `composeScript` (`core/script-command.mjs`), the order becomes:

```
writer.write → split alternatives → applyScript → retryTight
             → rank (per beat, per field)   ← new
             → stripEchoNarration → leftover note → return
```

- Ranking before the echo pass keeps that pass as the final guard.
- Hand-edit protection (`keepHandEdits` in `from-take`) and `keepFailed` still
  run after `composeScript`, unchanged: a person's line is never replaced, and a
  failed beat keeps its dialogue, whatever ranking chose.
- The glue in `composeScript` is a few lines; the logic lives in `rank.mjs`,
  because `script-command.mjs` (331 lines) and `heuristic.mjs` (401) are already
  over the size budget.

## What a person sees

`composeScript` logs one note per beat whose choice was not the writer's primary,
printed once like every other note:

```
· 81-do caption: "Edit Agent" (+2: grounded +2) over "Edit Agent, Lower these to reduce projected memory" (0: grounded +2, list −2)
· 82-do narration: kept "One press of 🚀 Launch…" (0: grounded +2, named +1, clipped −3) over "🚀 Launch Agent Swarm brings…" (0: grounded +2, named +1, clipped −3) — tie, existing wins
```

The dry-run diff (`reportDiff`) is unchanged; it shows what was finally chosen.

## Failures

- A candidate that fails validation is dropped with the same note `applyScript`
  writes ("caption is N chars …"); it never reaches ranking.
- If every candidate for a field is refused, the existing value stays and a
  note names the beat.
- Scoring is pure and never throws on text; a malformed `alternatives` value (not
  an array, or entries that are not objects) is ignored with a note naming the
  beat — a writer bug must not lose the primary line.

## Testing

TDD, rules first.

- `core/script/rank.test.mjs` — each check on its own, from the live examples:
  "Edit Agent" (+2) beats "Edit Agent, Lower these to reduce projected memory"
  (0, a clipped second item still counts as a list);
  "…" lines lose to whole ones; "It brings up …" loses to a named line;
  "✓ Swarm online ✕, agents, ● ● ●" loses to "Swarm online"; a stock template
  loses to a grounded line; an over-budget narration loses to one that fits;
  a `node@312,140` or selector line is never chosen;
  ties keep the existing line; `false` ties toward existing.
- `core/script/effect-line.test.mjs` — `effectCandidates` yields one candidate
  per appeared item, at most three, in order.
- `core/script/heuristic.test.mjs` — a beat with an effect returns the effect
  line as primary and the label line among its alternatives.
- `core/script-command.test.mjs` — `composeScript` splits alternatives before
  `applyScript` (no "ignored key" note), validates them, ranks, logs one note per
  non-primary choice, and an alternative cannot exceed the caption hard limit.
- `core/script/from-take.test.mjs` — undo then re-run still reproduces the first
  run exactly with ranking on (ties and order are deterministic).
- **Live gate** against 127.0.0.1:3000 on a scratch profile (renamed, then
  unregistered and its learned store removed, as before): fresh tour → capture →
  `script --from-take --dry-run`. Pass when `81-do`'s caption is "Edit Agent",
  no chosen line ends in "…", and no chosen line carries ✕ or ● tokens.

## Out of scope

- Line scores in `agent-score` (today: +2 per effect, −1 per echo).
- Alternatives from the cloud writer.
- Re-attributing an async effect to the press it belongs to.
- Choosing the digest of the nearest earlier screen for a chapter with no read.
