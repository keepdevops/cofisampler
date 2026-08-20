# Adding beats from the web UI

**Date:** 2026-08-10
**Status:** approved, not yet implemented

## The user story

> As a user I want to be able to add beats.

Specifically: author a whole beat by hand, from the web UI's beat panel.

## Why this does not already exist

`web/beats.js` can edit a caption, change a hold, reorder and remove. It cannot
add, and it deliberately does not render `action` or `selector`. Its own header
comment says why:

> Deliberately limited to the fields it is safe to edit blind. A beat's
> `action` and `selector` are load-bearing — change those in beats.json where
> you can see the whole shape — so this panel does not offer them.

Adding a beat requires both of those fields, so this feature is a direct
revision of that decision. The revision is justified only if the panel replaces
"see the whole shape" with something better: telling the author, at the moment
they type a selector, whether it actually resolves to one element.

That is the engine's rule, enforced in `sel()` in `core/probe-controls.mjs`: a
selector must match exactly one element or the beat is skipped. The failure is
silent — no error, no warning, a beat that was simply never planned. Surfacing
it at authoring time is what makes hand-authoring in the browser safe.

## What is being built

### 1. The form

A `+ Add beat` button below the beat list opens an inline form at the bottom of
the list:

```
id       [ 55-click ]
action   [ click ▾ ]
selector [ button.cf-run              ] [Check]
         ✓ 1 match — "Run Swarm"
caption  [ One click: Run Swarm.      ]
hold     [ 2.5 ]
                          [Cancel] [Add]
```

`Add` pushes the beat onto `state.spec.beats` and calls `markDirty()`. It does
**not** write to disk. Persisting stays the existing `Save` button and
`PUT /api/beats`, so added beats inherit that route's validation and its `.bak`
backup unchanged, and `Cancel` costs nothing.

**Placement:** new beats append to the end of the list. The existing ↑/↓ tool
buttons move them into position. No new placement UI.

**The id** is auto-generated as `NN-<action>` where `NN` is ten past the highest
leading number already in the list, and is editable before `Add`. The `Add`
button refuses a duplicate id, because ids are how `needs`, `--only` and the
timeline identify a beat, and two beats sharing one silently breaks all three.

**Field visibility** is driven by the chosen action — see §2.

### 2. `core/beat-shape.mjs` — which fields an action needs

New module. Exports a map from action name to its field shape:

| action | required | optional |
|---|---|---|
| `hold` | — | `selector`, `hideCursor` |
| `goto` | `url` | `selector` |
| `click` | `selector` | `text`, `label`, `expect`, `timeout` |
| `hover` | `selector` | — |
| `type` | `selector`, `text` | `submit`, `submitKey` |
| `waitFor` | `selector` | — |
| `scroll` | `selector` | `seconds` |
| `tabTo` | `text` | `selector`, `expect`, `timeout` |
| `check` | `selector` | `checked` |
| `choose` | `selector` | `text`, `label` |
| `selectOption` | `selector`, `option` | — |
| `connect` | `from`, `to` | — |

Every beat also carries the universal fields the panel always shows: `id`,
`action`, `caption`, `hold`, and — not rendered by the form but preserved on
save — `narration`, `chapter`, `weight`, `needs`, `position`, `pinned`.

Served to the browser as `GET /api/beat-shape?dir=` so the panel never carries a
copy.

**The action list is not in this module.** It comes from
`resolveActions(profile.actions)`, so profile-supplied custom actions appear in
the dropdown automatically. `doctor.mjs` already carried a hand-written copy of
the action names once and rejected working profiles the moment new actions were
added; this must not repeat. An action present in `resolveActions` but absent
from `beat-shape` is not an error — the form falls back to showing every field,
because a custom action's requirements are unknowable.

The endpoint therefore returns `{actions: [...names from resolveActions],
shapes: {...from beat-shape.mjs}}`.

### 3. `POST /api/check-selector`

Request `{url, selector}` → response `{count, text, error}`.

Drives a browser the same way `POST /api/probe` already does, and answers the
one question that matters: `document.querySelectorAll(selector).length`, plus
the trimmed text of the first match so the author can confirm they hit the
element they meant.

Reported states:

| response | shown as |
|---|---|
| `count: 1` | `✓ 1 match — "Run Swarm"` |
| `count: 0` | `✗ no match — capture will skip this beat` |
| `count: 4` | `✗ 4 matches — not unique, capture will skip this beat` |
| `error` set | the message, e.g. app unreachable, invalid CSS syntax, timeout |

Errors are reported, never swallowed. An unreachable app, a malformed selector
and a timeout each get a distinct message, because "check failed" tells the
author nothing about what to change.

**A failing check never blocks `Add` or `Save`.** Three legitimate cases all
fail a check: the app is not running, the element belongs to a screen the tour
only reaches after several beats, or the element does not exist until an earlier
beat clicks something. Blocking would refuse correct work. Instead the beat
carries a `⚠ not unique` / `⚠ no match` badge in the list, which persists until
re-checked, so the warning is visible at save time without being an obstacle.

The route is stateless — one browser per check, like `/api/probe`. No warm-page
session to keep alive or expire.

## Files

| File | Change |
|---|---|
| `web/beat-form.js` | **new** — the form, action-driven field rendering, Check wiring |
| `web/beats.js` | `+ Add beat` button, `⚠` badge on a beat whose check failed |
| `core/beat-shape.mjs` | **new** — per-action field requirements |
| `core/server.mjs` | two routes: `GET /api/beat-shape`, `POST /api/check-selector` |
| `core/beat-shape.test.mjs` | **new** |
| `core/server-beats.test.mjs` | extend |

`web/beats.js` stays under 100 LOC; the form lives in its own module rather than
growing it past the 250–300 line guidance.

## Testing

**`core/beat-shape.test.mjs`** asserts the shape map against what
`actions/builtin.mjs` and `actions/interact.mjs` actually require. The valuable
assertion is the drift one: every action in `resolveActions()` that the shape map
claims to cover must have its `required` fields be exactly the ones the action
throws on. A shape that says `selectOption` needs only a selector produces a form
that lets you author a beat which throws at capture.

**`core/server-beats.test.mjs`** gains a case: a beat added by the panel — one
carrying `action` and `selector` — round-trips through `PUT /api/beats` without
losing a field, alongside the existing assertions that a save does not drop the
fields the panel never renders.

**What tests cannot reach:** per CLAUDE.md, `web/*.js` never executes under
`npm test`. `web/beat-form.js` and the browser side of the Check flow are
verified by driving the UI with `playwright-core` through the `/run-cofisample`
skill — open the web UI against the bundled demo app, add a beat with a unique
selector and one with a deliberately non-unique selector, and screenshot both
result states.

## Explicitly out of scope

- Picking a selector from a probed list of controls, or point-and-click
  selection in the live app. Both are stronger against the selector-identity
  bug and both are much more work; the Check button catches the same failure at
  a fraction of the cost. Revisit if authors find themselves guessing selectors
  rather than reading them off the page.
- A CLI `cofisample beat add`.
- Editing `action`/`selector` of *existing* beats. This spec adds new beats only.
  The form is the natural place to grow that later, but doing both at once mixes
  a new capability with a revision of an existing safety decision.
