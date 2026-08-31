# Third-party site tours

**Status:** design, approved 2026-08-30
**Scope:** let cofisample tour and film public websites it does not own — Zillow,
a competitor's product site — for internal competitive and market analysis.

## Why this is not just `tour --url https://www.zillow.com`

That command runs today. It produces the wrong thing, for four reasons that are
all consequences of a design aimed squarely at *your own app on localhost*:

1. **The press policy inverts.** `refusals.mjs` is deliberately permissive, and
   `DOES_THE_WORK` actively *seeks out* `submit`, `send`, `apply`, `start` as the
   hero shot. On someone else's site those are "Contact agent", "Request a tour",
   "Create account" — a real message to a real person, and a row in a stranger's
   CRM. No re-run undoes it.
2. **The front door is defended.** Consent walls sit over every frame; bot
   detection answers a Playwright-driven Chromium with a challenge page, which
   captures perfectly and looks like a successful run.
3. **`startup` and `fingerprint` assume an app you control.** There is nothing to
   boot, and a third-party fingerprint drifts weekly.
4. **The interesting output is not only the video.** For a competitor teardown,
   the written read of a site — screens, flows, vocabulary, conversion surface —
   is worth as much as the footage and is nearly free once the probe has run.

## Decisions taken

| Question | Decision |
|---|---|
| What is the video for? | Internal competitive/market analysis. Not published. |
| Press boundary | **Allowlist**, not denylist. Nothing is operated in third-party mode unless it is provably view-changing. |
| Getting in | Behave like a normal browser; accept that some sites refuse. **No** fingerprint spoofing, proxies, or captcha solving. |
| Session | Logged out, public pages only, human pace. |
| Deliverable | The video as today, **plus** a per-site `dist/analysis.md`. |
| robots.txt | `doctor` refuses paths explicitly disallowed, and names them. |

The allowlist was chosen over a denylist knowing the cost — you will meet sites
whose word for "Search" is not on the list. The mitigation is structural signals
(below), not a longer verb list. The failure mode of the denylist is an email to
a stranger; the failure mode of the allowlist is a beat that did not get filmed.

## Architecture

### 1. Mode

A profile gains `kind: 'third-party' | 'own-app'` (default `'own-app'`).
`tour` and `connect` gain `--third-party`, which sets it at scaffold time. The
flag is declared in `core/flags.mjs` and nowhere else, so parsing and `--help`
cannot disagree about it.

The mode lives **on the profile, not only on the flag**, so it sticks to the site
permanently. A later `build --profile zillow` cannot quietly run under own-app
rules because someone omitted a flag — the same reasoning that puts `fingerprint`
in the profile rather than in a command.

`kind: 'third-party'` additionally:

- makes `startup` optional (`doctor` stops requiring it — nothing to boot);
- demotes `fingerprint` from refusal to warning. A site you do not control
  changes weekly, and refusing to film because a nav item was renamed would be
  wrong. Advisory, reported, never fatal.

### 2. The press policy — `core/refusals.mjs`

`mayOperate`'s second parameter becomes polymorphic:

```js
mayOperate(labelOrControl, refuseArray)              // today — unchanged
mayOperate(labelOrControl, { refuse, kind })         // carries the mode
```

An array behaves exactly as it does now, so **all eight existing call sites work
untouched** (`plan.mjs`, `plan-controls.mjs`, `explore-nav.mjs`, `navigate.mjs`,
`scaffold.mjs`, `driver/native-explore.mjs`, and both internal uses).
`tour-command.mjs` — which already threads `refuse` down to every one of them —
starts passing the object instead.

The first parameter likewise accepts a **control object** as well as a string.
This is what lets structure participate in the ruling without a second function.
One module still owns the whole answer to "will cofisample press this", which is
the property that makes it a statement about cofisample rather than about one
code path.

Under `kind: 'third-party'`:

- **Nothing is operable unless it matches `VIEW_ONLY`.** The three existing
  refusal classes still apply on top.
- **`workBoost` returns 0.** `DOES_THE_WORK` and `AGENT_WORK` stop hunting for
  "Submit"/"Send"/"Apply" as the hero shot — on a third-party site that is
  precisely the bug, not the feature.

`VIEW_ONLY` has two halves, and the second is what makes the allowlist tolerable:

**Verbs** — `search, find, filter, sort, view, show, see, display, browse,
preview, more, less, all, next, prev, previous, page, first, last, expand,
collapse, open, close, back, skip, zoom, refresh, reload, list, grid, details,
compare`.

**Generic English only.** Every word is ordinary UI vocabulary that means the
same thing in an analytics dashboard, a docs site and a bug tracker — no
industry's nouns and no application's. A verb list carrying `map`, `photos` and
`street view` is a property-listings site wearing a general rule's clothes: the
same mistake as a branch in `core/` for a named app, and it grants nothing on
the next site, which sells insurance. Domain vocabulary is the structural half's
job and needs no list — a "Photos" tab carries `role="tab"`, a "Map" view is a
link. When a noun is tempting here, the structural rule is what wants extending.

**Structure**, ruled on fields the probe collects, regardless of label:

| Signal | Verdict |
|---|---|
| `tag: 'a'` with an `href` (same-origin, not `mailto:`/`tel:`) | view-only |
| `role="tab"`, `aria-expanded`, `aria-controls` | view-only |
| pagination (`rel=next/prev`, `aria-label` matching page/next/previous) | view-only |
| control inside a form containing `input[type=email\|tel\|password]` | **transmitting — refused** |
| `type="submit"` in a form with no text/search input | **transmitting — refused** |

The transmitting rules **override** the view-only ones. A "Go" button on a
lead-capture form is refused however innocuous its label.

**Typing is still allowed** — a search box is the story on a real-estate site —
but only into inputs that clear the same structural test. A text field inside a
form carrying an email input receives nothing.

**Probe additions** (`core/probe-controls.mjs`): each control gains `href`,
`inForm`, and `formInputTypes[]`. These are collected in the in-page collector,
so every constant they need is declared *inside* the function — a module-level
`const` referenced there is a `ReferenceError` at probe time, not a build error.

**Targeted refactor.** `refusals.mjs` is at ~300 LOC and the allowlist pushes it
well past. The refusal and allow *lists* stay singular and stay in
`refusals.mjs`; the *scoring* half — `workBoost`, `AGENT_WORK`, `isWorkSurface`,
`UTILITY`, `isFormOpener` — moves to `refusals-score.mjs` and is re-exported from
`refusals.mjs`, so no import in the twenty other files changes. Both rules hold:
one module owns what cofisample refuses, and no file runs long.

### 3. Access

**`core/browser.mjs`** gains a persistent-context path used when
`kind: 'third-party'`:

- prefer real system Chrome over cached Chromium (real brand, real user agent) —
  the reverse of the own-app preference, and for the opposite reason;
- a per-profile user-data dir at `profiles/<name>/browser-profile/`, so cookies
  and a warmed session survive between runs. This is the single largest factor in
  a second visit not looking like a first;
- human pacing: a minimum 1.5s gap between navigations, and no more than one
  screen fetched per 2s across a tour. Concrete numbers, so "human pace" is not
  left to a reader's judgement.

Explicitly **not** built: fingerprint spoofing, stealth patches, residential
proxies, captcha-solving services. Circumventing an access control on a system we
do not own is out of scope, and the sites that refuse us will say so in a second
(below) rather than wasting a capture.

**`core/consent.mjs`** (new) runs *before* the ready check in both `capture.mjs`
and `probe.mjs`:

1. known CMP handles first — OneTrust (`#onetrust-accept-btn-handler`), Didomi,
   Cookiebot, TrustArc, Quantcast;
2. then a generic pass for an accept/reject control inside a `[role=dialog]` or a
   fixed full-width overlay, **preferring "Reject all" / "Necessary only"** where
   present.

This runs **outside the beat system**. It is stage-clearing before the camera
rolls, not a beat — so the allowlist never adjudicates it, and `NOISE` continues
to keep cookie banners out of the script exactly as it does today.

**Blocked detection.** A pure `challengeVerdict(status, title, text, url)`
recognises a 403, a captcha frame, `px-captcha`, `cf-challenge`, "access
denied", "are you a human". `doctor` reports it in a second and stops; `capture`
refuses rather than filming forty seconds of a challenge page.

This follows the pattern the pipeline already uses for stale hand-offs, and for
the same reason: **a challenge page captures perfectly.** The failure looks like
a success, so it has to be checked for explicitly.

**robots.txt.** `doctor` fetches it and refuses paths explicitly disallowed,
naming them. `explore` walks up to 12 screens, which is nearer crawling than
browsing; one request keeps a research tool inside the lines the site publishes.

### 4. The written read

**`core/analysis.mjs`** (new) — pure: `exploreApp`'s `{ screens, skipped, tail,
help }` in, markdown out. Written during `tour` to `dist/analysis.md`, at no
extra navigation, because the data is already collected and currently discarded.

Sections:

- **Screen inventory** — name, URL, title, in visit order.
- **Nav taxonomy** — what the site's own navigation calls its areas.
- **Primary CTA per screen** — *reported, not pressed.*
- **Search & filter vocabulary** — inputs, select options (already harvested by
  `harvestSelectOptions`), checkbox and radio groups.
- **Refused, and why** — the most useful section in the file. The set of
  transmitting controls on a competitor's site is a map of their conversion
  surface, and third-party mode identifies it as a side effect of not pressing it.

The video pipeline is otherwise unchanged: explore → plan → fit → write dialogue,
in that order, with `duration.mjs` and `fit.mjs` untouched.

## Testing

Pure and offline, driven by `node:test`:

- `refusals` — table-driven over both kinds. Every verb and every structural
  signal, in both directions, including the override (transmitting beats
  view-only). Asserts the array form of the second parameter is unchanged.
- `consent` — the picker, over fixture control lists; asserts reject is preferred
  to accept.
- `challengeVerdict` — signals in, verdict out.
- `analysis` — explore output in, markdown out.

Needing a real page, via `playwright-core` under the `run-cofisample` skill's
fixtures: a local fixture site with a cookie wall, a lead-capture form, and a
search → results → detail flow. It exercises consent dismissal, the structural
probe fields and the allowlist end to end.

**No test touches a live third-party site.** `npm test` continues to need no
browser, no network and no key.

## Out of scope

- Publication of third-party footage, and therefore all redaction of addresses,
  headshots and phone numbers. If the deliverable ever becomes public, that work
  is a prerequisite and this spec does not cover it.
- Authenticated tours of third-party sites.
- Defeating bot detection.
