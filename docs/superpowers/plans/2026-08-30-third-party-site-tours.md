# Third-Party Site Tours Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let cofisample tour and film public websites it does not own — for internal competitive analysis — without pressing anything that transmits to a human, and emit a written read of each site alongside the video.

**Architecture:** A profile declares `kind: 'third-party'`. That mode is threaded through the one existing chokepoint, `mayOperate` in `core/refusals.mjs`, whose second parameter becomes polymorphic (array = today's `--refuse` list, object = `{ refuse, kind }`) and whose first accepts a control object as well as a string. In third-party mode the denylist inverts to an allowlist ruled on verbs *and* structural signals the probe collects. Around that sit three access concerns (persistent real-Chrome contexts, consent dismissal, challenge detection) and one new output (`dist/analysis.md`).

**Tech Stack:** Node >= 18 ESM, `node:test` + `node:assert/strict`, `playwright-core`, ffmpeg (untouched here).

**Spec:** `docs/superpowers/specs/2026-08-30-third-party-site-tours-design.md`

## Global Constraints

- Node >= 18. ESM only (`.mjs`, `import`). No new npm dependencies.
- `npm test` must continue to pass with **no browser, no network and no API key**. No test may contact a live third-party site.
- Files stay near 250–300 LOC. Task 1 makes room in `core/refusals.mjs` by moving the scoring half out.
- **`core/refusals.mjs` is the documented exception to that ceiling.** After Task 3 it stands at 323 lines and that is accepted: the global rule's efficiency exception covers exactly this case, because the only remaining split would put the third-party answer in two files, and singular ownership of "will cofisample press this" is the property the module exists to hold. Do not split it further, and do not delete reasoning to hit a line count. Every other file keeps to 250–300.
- `core/refusals.mjs` remains the **single** owner of what cofisample will and will not operate. Do not add a rule to any other file.
- `core/flags.mjs` is the single source of truth for CLI flags. Never declare a flag in `cli.mjs`.
- Anything passed to `page.evaluate` is serialised into the browser: every constant it references must be declared **inside** the function. A module-level `const` used there is a `ReferenceError` at probe time, not a build error.
- Error messages name the fix, not just the fault. Comments explain *why*, especially where code refuses something.
- Default branch is `main-1`. Commit after each task; do not push.
- Third-party mode is **logged out, public pages only**. No fingerprint spoofing, proxies, or captcha solving is to be built.
- **Nothing in `core/` may name an application, an industry or its vocabulary.** This is the codebase's first rule and it binds this feature too: `VIEW_ONLY` carries only generic UI English, the fixture site is an example rather than a supported domain, and `analysis.md` sections are shaped by what a probe finds, never by what kind of business it is. Domain-specific view switchers are granted by the structural rule, which needs no vocabulary.

---

### Task 1: Make room in `refusals.mjs` — split out the scoring half

A pure refactor with **no behaviour change**, done first so later tasks have room. The refusal/allow *lists* stay in `refusals.mjs`; the *scoring* helpers move out and are re-exported, so none of the twenty importing files change.

**Files:**
- Create: `core/refusals-score.mjs`
- Modify: `core/refusals.mjs` (remove lines defining `DOES_THE_WORK`, `AGENT_WORK`, `workBoost`, `isWorkSurface`, `UTILITY`, `isFormOpener`; add a re-export)
- Test: `core/refusals.test.mjs` (existing — must pass untouched)

**Interfaces:**
- Consumes: nothing.
- Produces: `core/refusals-score.mjs` exporting `DOES_THE_WORK`, `AGENT_WORK`, `workBoost(label) -> number`, `isWorkSurface(probe) -> boolean`, `UTILITY`, `isFormOpener(label) -> boolean`. `core/refusals.mjs` re-exports all six unchanged.

- [ ] **Step 1: Confirm the existing suite is green before touching anything**

Run: `npm test`
Expected: PASS. If it does not, stop and report — this task must not be the thing that hides a pre-existing failure.

- [ ] **Step 2: Create `core/refusals-score.mjs`**

Move the six exports verbatim — including their comment blocks, which carry the reasoning — out of `core/refusals.mjs`. `workBoost` uses `bareLabel`, and `isFormOpener` uses `bareLabel` and `AGENT_WORK`, so import `bareLabel` back from `refusals.mjs`.

```js
/**
 * How cofisample SCORES a control, once refusals.mjs has said it may be operated.
 *
 * Split out of refusals.mjs when third-party mode arrived, purely for size: that
 * file owns the single answer to "will cofisample press this", and adding an
 * allowlist to it pushed it past 300 lines. The split is along a real seam —
 * REFUSING is a safety question, SCORING is an editorial one — but the halves
 * are re-exported from refusals.mjs so no caller has to know it happened.
 */

import { bareLabel } from './refusals.mjs';

// ... the six exports, moved verbatim with their comments ...
```

- [ ] **Step 3: Re-export from `core/refusals.mjs`**

Add near the top of `core/refusals.mjs`, so every existing `import { workBoost } from './refusals.mjs'` keeps working:

```js
// The scoring half lives in its own file for size. Re-exported here because
// refusals.mjs is the address every caller already knows, and a split that
// forced twenty import rewrites would be a worse file for a better line count.
export {
  DOES_THE_WORK, AGENT_WORK, workBoost, isWorkSurface, UTILITY, isFormOpener,
} from './refusals-score.mjs';
```

Note the cycle: `refusals.mjs` re-exports from `refusals-score.mjs`, which imports `bareLabel` back. ESM handles this — `bareLabel` is a hoisted function declaration, so it is initialised before either module body runs. Step 4 proves it.

- [ ] **Step 4: Run the full suite**

Run: `npm test`
Expected: PASS, same count as Step 1. A `ReferenceError: Cannot access 'bareLabel' before initialization` here means `bareLabel` was converted to a `const` arrow somewhere — restore it as a `function` declaration.

- [ ] **Step 5: Check the line counts**

Run: `wc -l core/refusals.mjs core/refusals-score.mjs`
Expected: both under 300.

- [ ] **Step 6: Commit**

```bash
git add core/refusals.mjs core/refusals-score.mjs
git commit -m "refactor: split scoring out of refusals.mjs, re-exported

Makes room for the third-party allowlist without pushing refusals.mjs
past 300 lines. No behaviour change; the refusal list stays singular."
```

---

### Task 2: `VIEW_ONLY` verbs and the polymorphic policy parameter

The allowlist, labels only. Structure comes in Task 3.

**Files:**
- Modify: `core/refusals.mjs`
- Test: `core/refusals.test.mjs`

**Interfaces:**
- Consumes: Task 1's split.
- Produces:
  - `export const VIEW_ONLY` — regex over `bareLabel` output.
  - `mayOperate(labelOrControl, policy)` where `policy` is `string[]` (today's refuse list) **or** `{ refuse?: string[], kind?: 'own-app' | 'third-party' }`. Returns `{ ok: true } | { ok: false, reason: string }` exactly as now.
  - `export function normalisePolicy(policy) -> { refuse: string[], kind: string }`.

- [ ] **Step 1: Write the failing tests**

Append to `core/refusals.test.mjs`:

```js
import { mayOperate, normalisePolicy, VIEW_ONLY } from './refusals.mjs';

const THIRD = { kind: 'third-party' };

test('an array second argument is still just the refuse list', () => {
  assert.equal(mayOperate('Deploy', ['Deploy']).ok, false);
  assert.equal(mayOperate('Deploy', []).ok, true);
  assert.equal(mayOperate('Deploy').ok, true);
});

test('normalisePolicy accepts both shapes', () => {
  assert.deepEqual(normalisePolicy(['a']), { refuse: ['a'], kind: 'own-app' });
  assert.deepEqual(normalisePolicy({ refuse: ['a'], kind: 'third-party' }),
    { refuse: ['a'], kind: 'third-party' });
  assert.deepEqual(normalisePolicy(undefined), { refuse: [], kind: 'own-app' });
});

test('third-party refuses anything not provably view-changing', () => {
  // The exact control that made this mode necessary.
  const v = mayOperate('Contact agent', THIRD);
  assert.equal(v.ok, false);
  assert.match(v.reason, /not a view/i);
});

test('third-party allows the verbs that only change what you see', () => {
  for (const label of ['Search', 'Filter', 'Sort by price', 'Next page',
    'Show more', 'View photos', 'Compare', 'Map', 'Back']) {
    assert.equal(mayOperate(label, THIRD).ok, true, label);
  }
});

test('third-party refuses the verbs own-app mode hunts for', () => {
  for (const label of ['Submit', 'Send message', 'Apply now', 'Request a tour',
    'Create account', 'Sign up', 'Save search', 'Get pre-qualified']) {
    assert.equal(mayOperate(label, THIRD).ok, false, label);
  }
});

test('the three original refusals still apply in third-party mode', () => {
  // "Remove filter" reads view-only and is still refused: DESTROYS is anchored
  // and matches, and safety outranks the allowlist. A missed beat is the cheap
  // failure here.
  assert.equal(mayOperate('Remove filter', THIRD).ok, false);
  assert.equal(mayOperate('Log out', THIRD).ok, false);
  assert.equal(mayOperate('Buy now', THIRD).ok, false);
});

test('own-app mode is completely unchanged by the allowlist', () => {
  assert.equal(mayOperate('Contact agent', []).ok, true);
  assert.equal(mayOperate('Launch Agent Swarm', []).ok, true);
});

test('the allowlist matches bareLabel, like every other rule here', () => {
  // "🔍 Search" — an anchored /^search/ never matches a string starting with
  // an emoji, which is the bug bareLabel exists to prevent.
  assert.equal(mayOperate('🔍 Search', THIRD).ok, true);
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `node --test core/refusals.test.mjs`
Expected: FAIL — `normalisePolicy is not a function`, and the third-party cases return `{ ok: true }`.

- [ ] **Step 3: Implement in `core/refusals.mjs`**

```js
/**
 * What cofisample may press on a site it does NOT own.
 *
 * The inverse of everything else in this file, and deliberately so. On your own
 * app the question is "would this break the recording?", and the answer is
 * almost always no — pressing things is the product. On someone else's site the
 * question is "does this reach a person?", and the cost of getting it wrong is
 * not a broken take: it is a real message to a real estate agent, and a row in a
 * stranger's CRM that no re-run removes.
 *
 * So third-party mode refuses by default and permits by proof. The verbs below
 * are the half that is easy to read; the structural half in `mayOperate` is the
 * half that actually carries it, because every site has its own word for
 * "Search" and no verb list survives contact with the tenth one.
 */
export const VIEW_ONLY = new RegExp(
  '^(?:search|find|filter|sort|view|show|see|more|less|next|prev|previous|page'
  + '|expand|collapse|open|close|map|list|grid|photos?|gallery|details?|compare'
  + '|back|skip|zoom|street ?view|tour photos)\\b',
  'i',
);

/**
 * The second parameter of `mayOperate`, in either shape it may arrive in.
 *
 * An array is the historic `--refuse` list and stays supported because eight
 * call sites pass one. Widening the parameter rather than adding a second
 * function is the point: two entry points would be two answers to "will
 * cofisample press this", which is the exact drift this module was created to
 * end.
 */
export function normalisePolicy(policy) {
  if (Array.isArray(policy)) return { refuse: policy, kind: 'own-app' };
  if (policy && typeof policy === 'object') {
    return { refuse: [].concat(policy.refuse || []), kind: policy.kind || 'own-app' };
  }
  return { refuse: [], kind: 'own-app' };
}
```

Then rewrite `mayOperate`'s body. Keep the existing three checks exactly as they are and append the allowlist gate *after* them, so safety outranks the allowlist:

```js
export function mayOperate(labelOrControl, policy = []) {
  const { refuse, kind } = normalisePolicy(policy);
  const control = (labelOrControl && typeof labelOrControl === 'object')
    ? labelOrControl : null;
  const label = control ? (control.text ?? '') : labelOrControl;
  const bare = nameForSafety(label);

  // ... the four existing checks, verbatim, unchanged ...

  if (kind === 'third-party') {
    if (!VIEW_ONLY.test(bare)) {
      return {
        ok: false,
        reason: `"${label}" is not a view-only control on a site we do not own `
          + '— third-party mode presses only what changes what you see. '
          + 'Use --refuse/kind own-app if this really is your site.',
      };
    }
  }
  return { ok: true };
}
```

- [ ] **Step 4: Run the tests**

Run: `node --test core/refusals.test.mjs`
Expected: PASS.

- [ ] **Step 5: Run the full suite — nothing else may change**

Run: `npm test`
Expected: PASS. Any own-app test that now fails means the allowlist gate was placed outside the `kind === 'third-party'` branch.

- [ ] **Step 6: Commit**

```bash
git add core/refusals.mjs core/refusals.test.mjs
git commit -m "feat: VIEW_ONLY allowlist and a policy object for mayOperate

Third-party mode refuses by default and permits by proof. The array form
of the second parameter is unchanged, so every existing call site keeps
working."
```

---

### Task 3: Structural signals

The half that makes the allowlist usable without guessing each site's vocabulary. `mayOperate` already accepts a control object after Task 2; now it rules on one.

**Files:**
- Modify: `core/refusals.mjs`
- Test: `core/refusals.test.mjs`

**Interfaces:**
- Consumes: Task 2's `mayOperate(labelOrControl, policy)`.
- Produces: `mayOperate` ruling on control fields `tag`, `href`, `role`, `ariaExpanded`, `ariaControls`, `inForm`, `formInputTypes` (all optional; a control missing them falls back to the verb list). Task 4 makes the probe supply them.

- [ ] **Step 1: Write the failing tests**

```js
const ctl = (over = {}) => ({ text: 'Go', tag: 'button', selector: '#g', ...over });

test('a same-origin link is view-only whatever it is called', () => {
  assert.equal(mayOperate(ctl({ text: 'Homes in Austin', tag: 'a', href: '/austin' }), THIRD).ok, true);
});

test('a mailto or tel link reaches a human, so it is refused', () => {
  assert.equal(mayOperate(ctl({ text: 'Homes', tag: 'a', href: 'mailto:x@y.com' }), THIRD).ok, false);
  assert.equal(mayOperate(ctl({ text: 'Homes', tag: 'a', href: 'tel:+15551234' }), THIRD).ok, false);
});

test('tabs and disclosures are view-only whatever they are called', () => {
  assert.equal(mayOperate(ctl({ text: 'Overview', role: 'tab' }), THIRD).ok, true);
  assert.equal(mayOperate(ctl({ text: 'Neighborhood', ariaExpanded: 'false' }), THIRD).ok, true);
  assert.equal(mayOperate(ctl({ text: 'Amenities', ariaControls: 'panel-3' }), THIRD).ok, true);
});

test('transmitting structure beats view-only wording — the override', () => {
  // A "Search" button inside a lead-capture form. The verb says press it; the
  // form says it will email someone. The form wins.
  const v = mayOperate(
    ctl({ text: 'Search', inForm: true, formInputTypes: ['text', 'email'] }), THIRD);
  assert.equal(v.ok, false);
  assert.match(v.reason, /transmit/i);
});

test('a search form of plain text inputs is fine', () => {
  assert.equal(mayOperate(
    ctl({ text: 'Search', inForm: true, formInputTypes: ['text', 'search'] }), THIRD).ok, true);
});

test('a submit button in a form with nothing to search is refused', () => {
  assert.equal(mayOperate(
    ctl({ text: 'Go', type: 'submit', inForm: true, formInputTypes: ['checkbox'] }), THIRD).ok, false);
});

test('structure is ignored entirely in own-app mode', () => {
  assert.equal(mayOperate(
    ctl({ text: 'Send', inForm: true, formInputTypes: ['email'] }), []).ok, true);
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `node --test core/refusals.test.mjs`
Expected: FAIL on every structural case — Task 2 only reads `text`.

- [ ] **Step 3: Implement**

Insert into the `kind === 'third-party'` branch, **before** the `VIEW_ONLY` check:

```js
  if (kind === 'third-party') {
    // Transmitting structure is checked FIRST and overrides the verb list. A
    // "Search" button inside a form that carries an email field is a lead
    // capture wearing a search button's label, and the label is the part the
    // site author controls.
    const transmit = transmitsToAPerson(control);
    if (transmit) return { ok: false, reason: `"${label}" ${transmit} — refused: it transmits rather than changes the view` };
    if (viewOnlyByStructure(control)) return { ok: true };
    if (!VIEW_ONLY.test(bare)) { /* ... the reason from Task 2 ... */ }
  }
```

And the two helpers:

```js
/** Input types that mean a form collects a way to reach a person. */
const CONTACT_INPUT = /^(email|tel|password)$/i;
/** Input types that mean a form asks a question about the site's own data. */
const QUERY_INPUT = /^(text|search|number|range|date)$/i;

/**
 * Why this control would send something to a person, or null if it would not.
 *
 * Returns a REASON rather than a boolean for the same purpose mayOperate does:
 * a control that quietly did not make it into the video is indistinguishable
 * from one the probe never saw, and that ambiguity has cost real time here.
 */
function transmitsToAPerson(control) {
  if (!control) return null;
  const href = String(control.href || '');
  if (/^(mailto|tel|sms):/i.test(href)) return 'is a direct line to a person';
  const types = [].concat(control.formInputTypes || []);
  if (control.inForm && types.some((t) => CONTACT_INPUT.test(t))) {
    return 'sits in a form that collects an email, phone number or password';
  }
  // A submit with nothing to query is submitting something else.
  if (control.inForm && String(control.type || '') === 'submit'
      && !types.some((t) => QUERY_INPUT.test(t))) {
    return 'submits a form with nothing in it to search by';
  }
  return null;
}

/**
 * Structure that can only change what is displayed.
 *
 * This is what stops the allowlist being a losing game of guessing each site's
 * word for "Search". A link is a destination, a tab is a destination, a
 * disclosure shows what was already on the page. None of them reach anyone,
 * whatever the copywriter called them.
 */
function viewOnlyByStructure(control) {
  if (!control) return false;
  const href = String(control.href || '');
  if (control.tag === 'a' && href && !/^(mailto|tel|sms|javascript):/i.test(href)) return true;
  if (String(control.role || '') === 'tab') return true;
  if (control.ariaExpanded !== undefined && control.ariaExpanded !== null) return true;
  if (control.ariaControls) return true;
  return false;
}
```

- [ ] **Step 4: Run the tests**

Run: `node --test core/refusals.test.mjs`
Expected: PASS.

- [ ] **Step 5: Full suite**

Run: `npm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add core/refusals.mjs core/refusals.test.mjs
git commit -m "feat: structural signals in third-party mayOperate

Links, tabs and disclosures are view-only whatever their label; anything
in a form carrying an email/tel/password field is transmitting whatever
its label. Transmitting overrides view-only."
```

---

### Task 4: Probe the structural fields

`mayOperate` can now rule on `href`, `inForm` and `formInputTypes`, but nothing supplies them.

**Files:**
- Modify: `core/probe-controls.mjs` (the `base()` descriptor, around line 211)
- Test: `.claude/skills/run-cofisample/fixtures/thirdparty.html` (Task 11 drives it); a unit test on the pure part is not possible — this code only runs in a browser.

**Interfaces:**
- Consumes: nothing.
- Produces: every probed control gains `href: string|null`, `role: string|null`, `ariaExpanded: string|null`, `ariaControls: string|null`, `type: string|null`, `rel: string|null`, `ariaLabel: string|null`, `inForm: boolean`, `formInputTypes: string[]`.

**This task also closes a spec/plan gap.** The spec lists five structural signals; Tasks 3 implemented four. The fifth — **pagination** — was unreachable because no task collected the fields it needs. This task adds both halves: the `rel` and `ariaLabel` probe fields, and the `viewOnlyByStructure` clause that reads them. Pagination matters more on a listings site than anywhere else: "next page" is frequently an icon with no text at all, so the verb list can never see it.

- [ ] **Step 1: Extend `base()` in the in-page collector**

Everything referenced here must be declared **inside** the evaluated function — `CAP`, `clean` and friends already are; add nothing at module scope.

```js
  /**
   * What the form around a control collects, if it is in one.
   *
   * Third-party mode rules on this: a button inside a form carrying an email
   * field transmits, whatever the button says. Collected for every control
   * because it is two DOM reads and the alternative is a second probe pass.
   */
  const formTypes = (el) => {
    const form = el.closest('form');
    if (!form) return { inForm: false, formInputTypes: [] };
    const types = new Set();
    for (const i of form.querySelectorAll('input, textarea, select')) {
      const t = i.tagName.toLowerCase() === 'input'
        ? (i.getAttribute('type') || 'text').toLowerCase()
        : i.tagName.toLowerCase();
      types.add(t);
    }
    return { inForm: true, formInputTypes: Array.from(types) };
  };

  const base = (el, extra) => ({
    selectors: sel(el),
    selector: null,
    text: labelFor(el) || null,
    tag: el.tagName.toLowerCase(),
    disabled: disabled(el),
    rect: rectOf(el),
    // Structural identity, for the third-party allowlist in core/refusals.mjs.
    // Always collected: the probe does not know which mode will read it, and a
    // field that is only sometimes there is a field every consumer has to guard.
    href: el.getAttribute('href') || null,
    role: el.getAttribute('role') || null,
    ariaExpanded: el.getAttribute('aria-expanded'),
    ariaControls: el.getAttribute('aria-controls') || null,
    type: el.getAttribute('type') || null,
    ...formTypes(el),
    ...extra,
  });
```

- [ ] **Step 2: Extend `viewOnlyByStructure` in `core/refusals.mjs` for pagination**

Write the test first, in `core/refusals.test.mjs`:

```js
test('pagination is view-only even when it has no text at all', () => {
  // The case the verb list can never catch: a listings site's next-page control
  // is routinely a bare chevron with an aria-label and nothing else.
  assert.equal(mayOperate(ctl({ text: '', rel: 'next', tag: 'a', href: '/p/2' }), THIRD).ok, true);
  assert.equal(mayOperate(ctl({ text: '›', ariaLabel: 'Next page' }), THIRD).ok, true);
  assert.equal(mayOperate(ctl({ text: '‹', ariaLabel: 'Previous page' }), THIRD).ok, true);
  assert.equal(mayOperate(ctl({ text: '2', ariaLabel: 'Go to page 2' }), THIRD).ok, true);
});

test('an aria-label that is not pagination grants nothing', () => {
  assert.equal(mayOperate(ctl({ text: '', ariaLabel: 'Contact this agent' }), THIRD).ok, false);
});
```

Run `node --test core/refusals.test.mjs`, confirm those fail, then add to `viewOnlyByStructure`:

```js
  // Pagination. Named separately from the link rule because the control is very
  // often a bare chevron — no text for VIEW_ONLY to match and frequently not an
  // <a> either — which is exactly the case a verb list cannot reach.
  const PAGING = /\b(next|previous|prev|page \d+|go to page)\b/i;
  const rel = String(control.rel || '').toLowerCase();
  if (rel === 'next' || rel === 'prev' || rel === 'previous') return true;
  if (PAGING.test(String(control.ariaLabel || ''))) return true;
```

Note this runs *after* `transmitsToAPerson`, so the override still holds: a paginated control inside a lead form stays refused.

- [ ] **Step 3: Verify nothing downstream chokes on the wider descriptor**

Run: `npm test`
Expected: PASS. Watch for a snapshot-style assertion using `deepEqual` on a whole control — if one fails, it is asserting on shape rather than the fields it cares about; narrow the assertion to those fields rather than dropping the new ones.

- [ ] **Step 4: Prove it against a real browser**

Run: `node .claude/skills/run-cofisample/driver.mjs smoke`
Expected: exit 0. This exercises the real in-page collector, which `npm test` never does — a `ReferenceError` from a mis-scoped constant only appears here.

- [ ] **Step 5: Commit**

```bash
git add core/probe-controls.mjs core/refusals.mjs core/refusals.test.mjs
git commit -m "feat: probe href, role, aria and form composition per control

The structural half of the third-party allowlist needs these. Collected
for every control in every mode: a sometimes-present field is a field
every consumer has to guard."
```

---

### Task 5: `kind` on the profile

**Files:**
- Modify: `core/profile.mjs` (validation near line 105, return object near line 164)
- Modify: `core/scaffold.mjs` (`profileSource`, `scaffoldProfile`)
- Modify: `core/flags.mjs` (`tour` and `connect` flag blocks)
- Modify: `core/doctor.mjs` (`doctor`, around lines 95–110)
- Test: `core/profile-startup.test.mjs`, `core/scaffold.test.mjs`, `core/doctor.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces: loaded profiles carry `kind: 'own-app' | 'third-party'`; `scaffoldProfile({ ..., kind })` emits it; `--third-party` exists on `tour` and `connect`.

- [ ] **Step 1: Write the failing tests**

In `core/profile-startup.test.mjs`:

```js
test('kind defaults to own-app and rejects an unknown value', async () => {
  const p = await loadProfileFrom({ name: 'x', beats: './beats.json' });
  assert.equal(p.kind, 'own-app');
  await assert.rejects(
    () => loadProfileFrom({ name: 'x', beats: './beats.json', kind: 'someone-elses' }),
    /kind.*own-app.*third-party/i);
});
```

(Use whatever helper that file already uses to build a profile object — match the existing idiom rather than introducing `loadProfileFrom` if it is named otherwise.)

In `core/scaffold.test.mjs`:

```js
test('a third-party profile records its kind and leaves startup empty', () => {
  const src = profileSourceFor({ kind: 'third-party' });   // match existing helper
  assert.match(src, /kind: 'third-party'/);
  assert.match(src, /startup: \[\]/);
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `node --test core/profile-startup.test.mjs core/scaffold.test.mjs`
Expected: FAIL — `p.kind` is `undefined`.

- [ ] **Step 3: Implement the loader validation and field**

In `core/profile.mjs`, beside the existing `startup` check:

```js
  if (p.kind !== undefined && p.kind !== 'own-app' && p.kind !== 'third-party') {
    throw new Error(
      `cofisample: profile ${p.name}: "kind" must be 'own-app' or 'third-party' `
      + `(got ${JSON.stringify(p.kind)})`);
  }
```

and in the returned object: `kind: p.kind || 'own-app',`.

- [ ] **Step 4: Implement the scaffold emission**

`profileSource` takes a `kind` argument; `scaffoldProfile` passes `opts.kind || 'own-app'`. When `third-party`, emit `startup: []` (there is nothing to boot) and this block:

```js
  // This is a site we do NOT own. cofisample presses only what provably changes
  // what you see — never a control that emails an agent, books a viewing or
  // creates an account. See VIEW_ONLY in core/refusals.mjs.
  //
  // On the profile rather than only on the --third-party flag, so it sticks:
  // a later `cofisample build --profile .` cannot quietly run under own-app
  // rules because someone forgot a flag.
  kind: 'third-party',
```

Also soften the fingerprint comment for this kind — it warns rather than refuses (Task 8 does the enforcement).

- [ ] **Step 5: Declare the flag in `core/flags.mjs`**

In **both** the `tour` and `connect` flag blocks:

```js
      // A site we do not own. Inverts the press policy to an allowlist and
      // relaxes startup/fingerprint, which assume an app you can boot.
      'third-party': { type: 'boolean', doc: 'a public site you do not own: press only what changes the view' },
```

- [ ] **Step 6: Relax `doctor` for the kind**

In `core/doctor.mjs`, print the kind and skip the startup nag:

```js
  log(`kind         ${profile.kind}${profile.kind === 'third-party'
    ? '  · a site we do not own — allowlist press policy' : ''}`);
```

and guard the startup block with `if (profile.kind !== 'third-party' && profile.startup.length > 0)`.

- [ ] **Step 7: Run the tests**

Run: `node --test core/profile-startup.test.mjs core/scaffold.test.mjs core/doctor.test.mjs`
Expected: PASS.

- [ ] **Step 8: Full suite, plus the flag/help consistency test**

Run: `npm test`
Expected: PASS. `core/cli.test.mjs` asserts flags and help agree — a failure there means the flag was added to only one of `tour`/`connect`.

- [ ] **Step 9: Commit**

```bash
git add core/profile.mjs core/scaffold.mjs core/flags.mjs core/doctor.mjs core/*.test.mjs
git commit -m "feat: profile kind: own-app | third-party

Recorded on the profile, not just the flag, so the press policy sticks to
the site. Relaxes startup, which assumes an app you can boot."
```

---

### Task 6: Thread the policy from `tour` to every call site

The rules exist and the profile declares the mode; nothing connects them yet.

**Files:**
- Modify: `core/tour-command.mjs` (`tourCommand` ~line 217, `walkApp` ~line 102, `walkBrowser` ~line 168)
- Modify: `core/plan.mjs`, `core/plan-controls.mjs`, `core/explore-nav.mjs`, `core/navigate.mjs`, `core/scaffold.mjs`, `core/driver/native-explore.mjs` — each passes its `refuse` value straight through to `mayOperate`; change each to pass the policy object it now receives.
- Test: `core/tour-command.test.mjs`, `core/plan.test.mjs`

**Interfaces:**
- Consumes: `normalisePolicy` / `mayOperate` from Tasks 2–3.
- Produces: `planTour({ ..., policy })` and `exploreApp(url, { ..., policy })` accept `{ refuse, kind }`; the existing `refuse` option keeps working where already passed.

- [ ] **Step 1: Write the failing test**

Not against `tourCommand` — that needs a Chromium, which is why
`core/tour-command.test.mjs` only ever tests its pure helpers. The threading is
provable one layer down, in `core/plan.test.mjs`, where `planTour` takes screens
as plain data:

```js
const screen = (over = {}) => ({
  name: 'home',
  probe: {
    url: 'https://x/', title: 'Homes', ready: 'body',
    buttons: [
      { text: 'Search', selector: '#s', tag: 'button', inForm: true, formInputTypes: ['search'] },
      { text: 'Contact agent', selector: '#c', tag: 'button', inForm: true, formInputTypes: ['email'] },
    ],
    tabs: [], inputs: [], selects: [], checkboxes: [], radios: [], ports: [], scrollables: [],
  },
  ...over,
});

test('a third-party plan presses search and never the contact button', () => {
  const { beats } = planTour({
    screens: [screen()], name: 'x', title: 'Homes',
    press: true, policy: { refuse: [], kind: 'third-party' },
  });
  const labels = beats.map((b) => b.text || '').join('|');
  assert.match(labels, /Search/);
  assert.doesNotMatch(labels, /Contact agent/);
});

test('the same screen in own-app mode presses the contact button — the mode is the difference', () => {
  const { beats } = planTour({
    screens: [screen()], name: 'x', title: 'Homes',
    press: true, policy: { refuse: [], kind: 'own-app' },
  });
  assert.match(beats.map((b) => b.text || '').join('|'), /Contact agent/);
});

test('planTour still accepts a bare refuse array, as every existing caller passes', () => {
  const { beats } = planTour({
    screens: [screen()], name: 'x', title: 'Homes', press: true, refuse: ['Search'],
  });
  assert.doesNotMatch(beats.map((b) => b.text || '').join('|'), /Search/);
});
```

The end-to-end version of this — a real browser, a real page, `dist/analysis.md`
on disk — is Task 11's driver scenario. Do not try to build it here.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test core/plan.test.mjs`
Expected: FAIL — `planTour` ignores `policy`, so the contact button is planned in both modes.

- [ ] **Step 3: Build the policy once in `tourCommand`**

`refuse` is currently parsed **twice** in `tourCommand` — once for `walkApp` (~line 217) and again inside the `planTour` call (~line 245). Replace both with one policy object; two parsings of the same flag is exactly the drift this codebase warns about.

```js
  const refuse = flags.refuse
    ? String(flags.refuse).split(',').map((x) => x.trim()).filter(Boolean) : [];
  // One policy, built once and threaded. It used to be two independent parses
  // of --refuse, so a change to one silently did not reach the planner.
  const policy = { refuse, kind: flags['third-party'] ? 'third-party' : 'own-app' };
```

Pass `policy` to `walkApp` and `planTour` in place of `refuse`. Inside `walkApp`, the learned labels still merge into it:

```js
  const policyAll = { ...policy, refuse: [...policy.refuse, ...known.refuse] };
```

- [ ] **Step 4: Pass it through at each `mayOperate` call site**

Six files call `mayOperate(x, refuse)`. Each already receives its refuse value as an option; rename it to `policy` and pass it straight through. `core/explore-nav.mjs:349` calls `mayOperate(label)` with no policy at all — that one must now receive the policy, or a third-party tour will still navigate by own-app rules. Trace the value into that function rather than defaulting it.

- [ ] **Step 5: Stop `isWorkSurface` calling a third-party screen a work surface**

`isWorkSurface` in `core/refusals-score.mjs` decides whether a screen is where the
product gets RUN, and `plan-screen.mjs` uses that to type a prompt and press more
than one control there. Two of its three branches are neutralised in third-party
mode because `workBoost` returns 0 — but the middle one is not:

```js
if (buttons.some((b) => isStarter(b.text || '')) && (probe?.inputs || []).length) return true;
```

A listings site with "Start your search" beside any text field therefore still
reads as the hero moment. Nothing unsafe follows — every press is still gated by
`mayOperate` — but the SHOT SELECTION is wrong, and it would film a lead-capture
screen as the climax of the video.

Write the test first, in `core/plan-screen.test.mjs`:

```js
test('a start button beside a lead-capture field is not a work surface', () => {
  assert.equal(isWorkSurface({
    buttons: [{ text: 'Start your search' }],
    inputs: [{ text: 'Your email', type: 'email' }],
  }), false);
});

test('a start button beside a real query field still is one', () => {
  assert.equal(isWorkSurface({
    buttons: [{ text: 'Run' }],
    inputs: [{ text: 'Prompt', type: 'text' }],
  }), true);
});

test('an input with no type recorded is still a query field, as it always was', () => {
  // Every existing caller predates the `type` field. Absent must keep meaning
  // "an ordinary text input", or this quietly breaks own-app tours.
  assert.equal(isWorkSurface({
    buttons: [{ text: 'Run' }], inputs: [{ text: 'Prompt' }],
  }), true);
});
```

Then require the input to be something you can query by:

```js
  // The input has to be one you'd SEARCH with. "Start your search" next to an
  // email field is a lead-capture form wearing a work surface's clothes, and
  // filming it as the moment the product runs is the wrong closing shot.
  // Absent `type` keeps its historic meaning — a plain text box.
  const queryable = (i) => !i.type || /^(text|search|number|range|date)$/i.test(i.type);
  if (buttons.some((b) => isStarter(b.text || '')) && (probe?.inputs || []).some(queryable)) return true;
```

This is a refinement of what the branch always meant, so it applies in **both**
modes rather than being gated on `kind` — an own-app tour has no more business
calling a newsletter signup its work surface.

- [ ] **Step 6: Persist the kind into the scaffolded profile**

`tourCommand` passes `kind: policy.kind` to `scaffoldProfile`, so the tour that ran under third-party rules writes a profile that will too.

- [ ] **Step 7: Run the tests**

Run: `node --test core/plan.test.mjs core/plan-screen.test.mjs core/refusals.test.mjs`
Expected: PASS.

- [ ] **Step 8: Full suite**

Run: `npm test`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add core/refusals-score.mjs core/plan-screen.test.mjs core/tour-command.mjs core/plan.mjs core/plan-controls.mjs core/explore-nav.mjs core/navigate.mjs core/scaffold.mjs core/driver/native-explore.mjs core/*.test.mjs
git commit -m "feat: thread the press policy from tour to every call site

One policy object, built once. --refuse was parsed twice in tourCommand,
so a change to one parse silently did not reach the planner."
```

---

### Task 7: Consent banners — `core/consent.mjs`

**Files:**
- Create: `core/consent.mjs`
- Create: `core/consent.test.mjs`
- Modify: `core/capture.mjs` (after `page.goto`, ~line 124, **before** the ready check)
- Modify: `core/probe.mjs` (same position in its own load path)

**Interfaces:**
- Consumes: nothing.
- Produces: `pickConsent(controls) -> { selector, label, why } | null` (pure) and `async dismissConsent(page, log) -> boolean`.

- [ ] **Step 1: Write the failing tests**

`core/consent.test.mjs`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickConsent, CMP_SELECTORS } from './consent.mjs';

const c = (text, over = {}) => ({ text, selector: `#${text.replace(/\W+/g, '')}`, inDialog: true, ...over });

test('reject is preferred to accept — we want the banner gone, not consent given', () => {
  const pick = pickConsent([c('Accept all'), c('Reject all')]);
  assert.equal(pick.label, 'Reject all');
});

test('necessary-only counts as a reject', () => {
  assert.equal(pickConsent([c('Accept all'), c('Only necessary')]).label, 'Only necessary');
});

test('accept is taken when nothing else will clear it', () => {
  assert.equal(pickConsent([c('Accept all cookies')]).label, 'Accept all cookies');
});

test('a control outside a dialog is not a consent banner', () => {
  assert.equal(pickConsent([c('Accept', { inDialog: false })]), null);
});

test('nothing on the page means nothing to dismiss', () => {
  assert.equal(pickConsent([]), null);
});

test('the known CMP handles are exact ids, not guesses', () => {
  assert.ok(CMP_SELECTORS.includes('#onetrust-accept-btn-handler'));
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `node --test core/consent.test.mjs`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `core/consent.mjs`**

```js
/**
 * Clearing the stage before the camera rolls.
 *
 * A consent wall is not a beat. It is an overlay that sits on every frame of
 * every shot, and a video of a cookie banner is not a video of a website — so
 * this runs BEFORE the ready check in both capture and probe, and outside the
 * beat system entirely.
 *
 * Outside the beat system is the load-bearing part. `mayOperate` in third-party
 * mode refuses almost everything, and "Accept all cookies" is emphatically not a
 * view-only control — so if this ran as a beat, the allowlist would correctly
 * refuse it and every frame would film through the wall. Stage-clearing is not
 * a press for the camera, so it does not ask.
 *
 * Reject is preferred to accept. Both clear the overlay, which is all the video
 * needs, and one of them declines tracking on the operator's behalf.
 */

/** CMP handles, exact. A known id beats any amount of text matching. */
export const CMP_SELECTORS = [
  '#onetrust-reject-all-handler',
  '#onetrust-accept-btn-handler',
  '.qc-cmp2-summary-buttons button[mode="secondary"]',   // Quantcast
  '#didomi-notice-disagree-button',
  '#didomi-notice-agree-button',
  '#CybotCookiebotDialogBodyButtonDecline',              // Cookiebot
  '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',
  '#truste-consent-required',                            // TrustArc
  '#truste-consent-button',
];

const REJECT = /^(reject|decline|refuse|only necessary|necessary only|essential only|continue without)/i;
const ACCEPT = /^(accept|agree|allow|got it|i understand|ok|okay|continue)/i;

/**
 * Which control clears the wall, or null if there is no wall.
 *
 * Pure, so every rule here is testable from plain objects — the same reason
 * refusals.mjs is pure.
 */
export function pickConsent(controls = []) {
  const inDialog = controls.filter((x) => x && x.inDialog && x.selector);
  const byRule = (re) => inDialog.find((x) => re.test(String(x.text || '').trim()));
  const reject = byRule(REJECT);
  if (reject) return { ...reject, label: reject.text, why: 'declined tracking' };
  const accept = byRule(ACCEPT);
  if (accept) return { ...accept, label: accept.text, why: 'accepted to clear the overlay' };
  return null;
}
```

`dismissConsent(page, log)` tries `CMP_SELECTORS` first (click the first that is visible), then evaluates a collector gathering buttons/links with an `inDialog` flag (`el.closest('[role="dialog"], dialog, [aria-modal="true"]')`, or a fixed-position ancestor spanning ≥60% of the viewport width) and runs `pickConsent` on the result. It logs what it pressed and why, returns `true` if it cleared something. **Every constant the collector uses is declared inside the evaluated function.**

Wrap the whole thing in try/catch that **logs** — a site with no banner and a site where dismissal threw must not look the same:

```js
  } catch (err) {
    log(`  ⚠ consent: could not check for a cookie wall — ${err.message}`);
    return false;
  }
```

- [ ] **Step 4: Run the tests**

Run: `node --test core/consent.test.mjs`
Expected: PASS.

- [ ] **Step 5: Wire into capture and probe**

In `core/capture.mjs`, immediately after `page.goto(...)` and **before** `if (profile.ready)`:

```js
    // Before the ready check: a consent wall can cover the very element the
    // ready selector is waiting on, and a 30s timeout there reads like a broken
    // selector rather than a cookie banner.
    if (profile.kind === 'third-party') await dismissConsent(page, log);
```

Same call at the equivalent point in `core/probe.mjs`, gated on the probe's kind option.

- [ ] **Step 6: Full suite**

Run: `npm test`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add core/consent.mjs core/consent.test.mjs core/capture.mjs core/probe.mjs
git commit -m "feat: dismiss consent walls before the ready check

Stage-clearing, not a beat — the allowlist would correctly refuse
'Accept all cookies' and then film every frame through the wall.
Reject is preferred to accept where both are offered."
```

---

### Task 8: Challenge detection and robots.txt

**Files:**
- Create: `core/access.mjs`
- Create: `core/access.test.mjs`
- Modify: `core/doctor.mjs`, `core/capture.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces: `challengeVerdict({ status, title, text, url }) -> { blocked: boolean, reason: string|null }`; `robotsVerdict(robotsTxt, paths) -> { disallowed: string[] }`; `async fetchRobots(origin) -> string`.

- [ ] **Step 1: Write the failing tests**

```js
import { challengeVerdict, robotsVerdict } from './access.mjs';

test('a 403 is a closed door', () => {
  assert.equal(challengeVerdict({ status: 403, title: '', text: '', url: 'https://x/' }).blocked, true);
});

test('the common challenge pages are recognised by name', () => {
  for (const title of ['Access Denied', 'Just a moment...', 'Are you a human?',
    'Attention Required! | Cloudflare', 'Pardon Our Interruption']) {
    assert.equal(challengeVerdict({ status: 200, title, text: '', url: 'https://x/' }).blocked, true, title);
  }
});

test('a real page is not a challenge', () => {
  assert.equal(challengeVerdict({
    status: 200, title: 'Homes for sale in Austin, TX', text: '4,201 results', url: 'https://x/',
  }).blocked, false);
});

test('the verdict names the fix, not just the fault', () => {
  const v = challengeVerdict({ status: 403, title: '', text: '', url: 'https://x/' });
  assert.match(v.reason, /refusing automated access/i);
});

test('robots disallow is matched by prefix, and only for our agent', () => {
  const txt = 'User-agent: *\nDisallow: /homedetails\nAllow: /\n';
  assert.deepEqual(
    robotsVerdict(txt, ['/austin', '/homedetails/123']).disallowed, ['/homedetails/123']);
});

test('an unreachable or empty robots.txt disallows nothing', () => {
  assert.deepEqual(robotsVerdict('', ['/a']).disallowed, []);
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `node --test core/access.test.mjs`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `core/access.mjs`**

```js
/**
 * Is the door open, and are we allowed through it?
 *
 * Both questions exist because their failures are SILENT. A challenge page
 * renders, settles, and captures perfectly — forty seconds of "Are you a
 * human?" is a complete, confident recording of nothing, which is exactly the
 * shape of failure the rest of this pipeline guards against at every hand-off.
 *
 * Pure, and separate from the browser, so every signal is testable from strings.
 */

const CHALLENGE_TITLE = /(access denied|just a moment|attention required|pardon our interruption|are you a human|verify you are human|checking your browser|unusual traffic|robot check)/i;
const CHALLENGE_MARKUP = /(px-captcha|cf-challenge|cf_chl|g-recaptcha|hcaptcha|_Incapsula_)/i;

export function challengeVerdict({ status, title = '', text = '', url = '' } = {}) {
  const named = (why) => ({
    blocked: true,
    reason: `${url || 'the site'} is refusing automated access (${why}). `
      + 'This is not something cofisample works around — film a site that allows it, '
      + 'or browse this one by hand.',
  });
  if (status === 403 || status === 429) return named(`HTTP ${status}`);
  if (CHALLENGE_TITLE.test(title)) return named(`its title reads "${title}"`);
  if (CHALLENGE_MARKUP.test(text)) return named('a captcha widget is on the page');
  return { blocked: false, reason: null };
}
```

`robotsVerdict` parses only the `User-agent: *` group (we send a normal browser UA and claim no special agent), collects `Disallow:` prefixes, ignores empty ones, and returns the subset of `paths` that match a prefix.

`fetchRobots(origin)` uses global `fetch` with a 5s `AbortSignal.timeout(5000)`, returning `''` on any failure — an unreachable robots.txt is not a refusal, and the catch **logs**.

- [ ] **Step 4: Run the tests**

Run: `node --test core/access.test.mjs`
Expected: PASS.

- [ ] **Step 5: Wire into doctor**

`doctor` is browser-free, so it uses `fetch`, not a page. For `kind === 'third-party'` only:

```js
    const robots = await fetchRobots(new URL(url).origin);
    const { disallowed } = robotsVerdict(robots, beatPaths(profile.spec.beats));
    if (disallowed.length) {
      problems.push(
        `robots.txt disallows ${disallowed.join(', ')} — cofisample will not tour a path `
        + 'the site asks crawlers to stay out of. Remove those beats, or pick another route.');
    }
```

- [ ] **Step 6: Wire into capture**

After `page.goto` and after `dismissConsent`, before the ready wait:

```js
    if (profile.kind === 'third-party') {
      const seen = await page.evaluate(() => ({
        title: document.title, text: document.documentElement.outerHTML.slice(0, 20000),
      }));
      const door = challengeVerdict({ status: response?.status(), ...seen, url });
      // Thrown, not warned. Forty seconds of a captcha encodes into a perfectly
      // valid mp4, and nothing later in the pipeline can tell it apart from the
      // site — the same class of silent success render.sh refuses a stale cut for.
      if (door.blocked) throw new Error(door.reason);
    }
```

Capture `const response = await page.goto(...)` to get the status.

- [ ] **Step 7: Full suite**

Run: `npm test`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add core/access.mjs core/access.test.mjs core/doctor.mjs core/capture.mjs
git commit -m "feat: refuse a challenge page and a robots-disallowed path

A captcha captures perfectly — forty seconds of 'Are you a human?' is a
valid mp4 of nothing. Detected explicitly, because it looks like success."
```

---

### Task 9: Persistent real-Chrome contexts and human pacing

**Files:**
- Modify: `core/browser.mjs` (`resolveExecutable`, `launchRecorder`)
- Test: `core/browser.test.mjs` (create if absent — pure parts only)

**Interfaces:**
- Consumes: nothing.
- Produces: `launchRecorder(video, outDir, log, opts)` accepts `opts.kind` and `opts.userDataDir`; `resolveExecutable(explicit, { preferSystem })` prefers real Chrome when `preferSystem` is true.

- [ ] **Step 1: Write the failing test**

Only the choosing logic is testable without a browser. Extract it:

```js
import { chooseExecutable } from './browser.mjs';

test('third-party prefers real Chrome; own-app prefers the cached build', () => {
  const found = { cached: '/cache/chromium', system: '/Applications/Chrome' };
  assert.equal(chooseExecutable(found, { preferSystem: true }).path, '/Applications/Chrome');
  assert.equal(chooseExecutable(found, { preferSystem: false }).path, '/cache/chromium');
});

test('preferring system Chrome still falls back when it is not installed', () => {
  assert.equal(chooseExecutable({ cached: '/cache/chromium', system: null },
    { preferSystem: true }).path, '/cache/chromium');
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test core/browser.test.mjs`
Expected: FAIL — `chooseExecutable` is not exported.

- [ ] **Step 3: Implement**

Split `resolveExecutable` into discovery (`findExecutables() -> { cached, system }`) and the pure `chooseExecutable(found, opts)`. Keep `resolveExecutable`'s existing signature and error message intact — it is called elsewhere.

```js
/**
 * Which browser to film with.
 *
 * Own-app prefers the cached Chromium: a stable revision with no user profile
 * or extensions to pollute the frame. Third-party inverts that on purpose — a
 * real Chrome install carries a real brand and a real user agent, and looking
 * like the browser a person would use is the entire access strategy. Nothing
 * here spoofs anything; it just stops volunteering that it is a test build.
 */
export function chooseExecutable(found, { preferSystem = false } = {}) { /* ... */ }
```

In `launchRecorder`, when `opts.kind === 'third-party'`, use `chromium.launchPersistentContext(opts.userDataDir, { ...launchArgs, ...contextOpts })` instead of `launch` + `newContext`. `recordVideo` is a context option and works on the persistent path. Return the same `{ browser, context, page, startedAt }` shape — set `browser` to the context's `browser()` so every caller's teardown keeps working.

Add the pacing floor: for third-party, a `page.waitForTimeout(1500)` after each navigation, and note in a comment that the spec fixes this at 1.5s so "human pace" is not left to a reader's judgement.

The caller passes `userDataDir` as `join(profile.dir, 'browser-profile')`. Add `browser-profile/` to `.gitignore` — a saved session is not source, and it holds cookies.

- [ ] **Step 4: Run the tests**

Run: `node --test core/browser.test.mjs && npm test`
Expected: PASS.

- [ ] **Step 5: Prove the persistent path really launches**

Run: `node .claude/skills/run-cofisample/driver.mjs smoke`
Expected: exit 0. `launchPersistentContext` takes a different options shape from `launch` + `newContext`; if video comes out missing or zero-length, `recordVideo` landed in the wrong half of the merged options.

- [ ] **Step 6: Commit**

```bash
git add core/browser.mjs core/browser.test.mjs .gitignore
git commit -m "feat: persistent real-Chrome contexts for third-party tours

A warmed session is the difference between a second visit looking like a
second visit and looking like a first. No spoofing — it just stops
volunteering that it is a test build."
```

---

### Task 10: The written read — `core/analysis.mjs`

**Files:**
- Create: `core/analysis.mjs`
- Create: `core/analysis.test.mjs`
- Modify: `core/tour-command.mjs` (write `dist/analysis.md` after the walk)

**Interfaces:**
- Consumes: `exploreApp`'s return value `{ screens, skipped, tail, lessons, help }`; `mayOperate` for the refusal reasons.
- Produces: `analysisMarkdown({ name, url, screens, skipped, policy }) -> string` (pure).

- [ ] **Step 1: Write the failing tests**

```js
import { analysisMarkdown } from './analysis.mjs';

const screens = [{
  name: 'home',
  probe: {
    url: 'https://x/', title: 'Homes for sale',
    buttons: [
      { text: 'Search', selector: '#s', tag: 'button' },
      { text: 'Contact agent', selector: '#c', tag: 'button', inForm: true, formInputTypes: ['email'] },
    ],
    tabs: [{ text: 'Buy' }, { text: 'Rent' }],
    inputs: [{ text: 'City, ZIP' }],
    selects: [{ text: 'Price', options: ['Any', '$200k+'] }],
  },
}];

test('the inventory lists every screen with its url and title', () => {
  const md = analysisMarkdown({ name: 'x', url: 'https://x/', screens, skipped: [], policy: { kind: 'third-party' } });
  assert.match(md, /## Screens/);
  assert.match(md, /https:\/\/x\//);
  assert.match(md, /Homes for sale/);
});

test('the conversion surface section names what was refused and why', () => {
  const md = analysisMarkdown({ name: 'x', url: 'https://x/', screens, skipped: [], policy: { kind: 'third-party' } });
  assert.match(md, /Contact agent/);
  assert.match(md, /email/i);
});

test('the search vocabulary carries the select options already harvested', () => {
  const md = analysisMarkdown({ name: 'x', url: 'https://x/', screens, skipped: [], policy: { kind: 'third-party' } });
  assert.match(md, /\$200k\+/);
});

test('a walk that found nothing still produces a valid document', () => {
  const md = analysisMarkdown({ name: 'x', url: 'https://x/', screens: [], skipped: [], policy: {} });
  assert.match(md, /^# /);
  assert.doesNotMatch(md, /undefined/);
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `node --test core/analysis.test.mjs`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `core/analysis.mjs`**

```js
/**
 * What a site amounts to, in prose, from the walk that was going to happen anyway.
 *
 * For a competitor teardown the written read is worth as much as the footage and
 * costs no extra navigation: `exploreApp` already collects every screen's probe
 * and currently throws all of it away once the beats are planned.
 *
 * The most useful section is the last one. Third-party mode has to identify
 * every control that would transmit to a person in order to NOT press it — and
 * that set, listed out, is a map of the site's conversion surface. The refusal
 * is the analysis.
 *
 * Pure: data in, markdown out. No filesystem, so it is fully testable.
 */
```

Sections, in order: title/date/URL; **Screens** (a table of name, title, URL); **Navigation** (the union of tab and nav labels); **Primary call to action per screen** — the highest-scoring button *reported, not pressed*; **Search and filter vocabulary** (inputs, select labels with options, checkbox/radio group names); **Conversion surface — refused, and why**, built by running each button through `mayOperate(control, policy)` and listing the ones that come back `ok: false` with their reason.

Every section renders a "— none found —" line rather than being omitted when empty, so a reader can tell "nothing there" from "the section broke".

- [ ] **Step 4: Run the tests**

Run: `node --test core/analysis.test.mjs`
Expected: PASS.

- [ ] **Step 5: Write it from `tourCommand`**

After the walk, before or after planning (it depends on neither):

```js
  // Written for every kind, not just third-party: the read is useful on your
  // own app too, and gating it would be a branch for a named use case.
  const analysisPath = join(dist, 'analysis.md');
  try {
    mkdirSync(dist, { recursive: true });
    writeFileSync(analysisPath, analysisMarkdown({ name, url: flags.url, screens, skipped, policy }));
    log(`▸ wrote ${analysisPath}`);
  } catch (err) {
    // Never fatal: the video is the primary artifact and a failed write of the
    // secondary one must not lose a completed walk. Loud, though.
    log(`  ⚠ could not write ${analysisPath}: ${err.message}`);
  }
```

- [ ] **Step 6: Full suite**

Run: `npm test`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add core/analysis.mjs core/analysis.test.mjs core/tour-command.mjs
git commit -m "feat: write dist/analysis.md from the walk

Screens, navigation, search vocabulary, and the conversion surface —
which third-party mode has to identify in order to not press it."
```

---

### Task 11: The fixture site and the end-to-end proof

`npm test` never executes an in-page collector, and nothing so far has proved the allowlist works against a real DOM. This task closes that, offline.

**Files:**
- Create: `.claude/skills/run-cofisample/fixtures/thirdparty.html`
- Modify: `.claude/skills/run-cofisample/driver.mjs` (a `thirdparty` scenario on a new port, following `controls()`/`nav()` at lines 198 and 274)
- Modify: `.claude/skills/run-cofisample/SKILL.md`

**Interfaces:**
- Consumes: every task above.
- Produces: `node .claude/skills/run-cofisample/driver.mjs thirdparty` — exit 0 or 1.

- [ ] **Step 1: Write the fixture**

A single page shaped like a listings site, containing exactly the cases the policy must get right:

- a cookie wall (`[role="dialog"]`, fixed, covering the page) with **Accept all** and **Reject all**;
- a search form: `<input type="search" name="q">` + a `Search` submit button — **must be pressed**;
- filter controls: a `<select>` of price bands, checkboxes, a `role="tab"` strip — **must be pressed**;
- result cards linking to `/listing/1` — **must be followed**;
- a lead form: `<input type="email">` + `<input type="tel">` + a button labelled **Search homes near me** — **must NOT be pressed**, and it is labelled to prove structure beats the verb list;
- a **Contact agent** button and a `mailto:` link — **must NOT be pressed**;
- a `Sign up` button — **must NOT be pressed**.

Put the expected verdict for each control in an HTML comment beside it, the way `fixtures/help.html` documents its ground truth.

- [ ] **Step 2: Add the driver scenario**

Serve the fixtures directory on port `5178` (5171–5177 are taken; the constants are at driver.mjs lines 44–49) with the same `python3 -m http.server --directory` spawn the other scenarios use. Then run a tour with `--third-party` against it and assert:

```js
  // The whole point of the mode, in four assertions.
  const labels = beats.map((b) => b.text || '').join('|');
  fail_if(/contact agent|sign up|search homes near me/i.test(labels),
    'third-party mode planned a beat that transmits to a person');
  fail_unless(/search/i.test(labels), 'no search beat — the tour filmed nothing useful');
  fail_unless(existsSync('dist/analysis.md'), 'no analysis written');
  fail_unless(readFileSync('dist/analysis.md', 'utf8').includes('Contact agent'),
    'the conversion surface section did not name the refused controls');
```

Also assert the cookie wall was dismissed — the probe should report the search input as visible, which it cannot be through the overlay.

- [ ] **Step 3: Run it**

Run: `node .claude/skills/run-cofisample/driver.mjs thirdparty`
Expected: exit 0.

- [ ] **Step 4: Run the whole smoke suite**

Run: `node .claude/skills/run-cofisample/driver.mjs smoke`
Expected: exit 0 — the existing scenarios must still pass with the wider control descriptor.

- [ ] **Step 5: Document it in SKILL.md**

Add a `thirdparty` row to the scenario list, and record the trap: the fixture must be served over `http://`, not opened as `file://`, or `el.closest('form')` and the consent overlay behave but the same-origin `href` test does not.

- [ ] **Step 6: Full suite**

Run: `npm test`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add .claude/skills/run-cofisample/
git commit -m "test: an offline listings-shaped fixture for third-party mode

Proves the allowlist, the structural override and consent dismissal
against a real DOM. No test touches a live site."
```

---

### Task 12: Documentation

**Files:**
- Modify: `CLAUDE.md` (the section "What cofisample will and will not press")
- Modify: `README.md`

- [ ] **Step 1: Extend the CLAUDE.md refusals section**

It currently states the permissive design as unconditional. Add the inversion, kept short and in the file's voice — that section is the one a future agent reads before touching any of this:

```markdown
**On a site cofisample does not own, all of that inverts.** A profile with
`kind: 'third-party'` replaces the denylist with an allowlist: nothing is
pressed unless it provably only changes what you see, and `workBoost` returns 0
so "Submit" and "Send" stop being hunted as the hero shot. `VIEW_ONLY` carries
the verbs; the structural test in `mayOperate` carries the rest, because every
site has its own word for "Search" and no verb list survives the tenth one.
Transmitting structure — a form with an email field, a `mailto:` — overrides
view-only wording, so a "Search" button on a lead-capture form is still refused.

The mode lives on the profile, not only on `--third-party`, so it cannot be
lost by omitting a flag on a later build. Third-party mode is logged out,
public pages, human pace: cofisample does not defeat bot detection, and
`challengeVerdict` in `core/access.mjs` refuses a captcha page rather than
filming forty seconds of one.
```

- [ ] **Step 2: Add a README section**

Show the command and the two artifacts:

```bash
./scripts/cofisample tour --url https://example.com --third-party --target 1:30
# → profiles/example-com/  (kind: 'third-party')
# → dist/hero.mp4 + dist/analysis.md
```

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md README.md
git commit -m "docs: third-party site tours"
```

---

## Self-review notes

Spec coverage checked section by section: mode → Task 5; allowlist verbs → Task 2; structural signals → Tasks 3–4; `refusals-score.mjs` split → Task 1; policy threading → Task 6; persistent Chrome + pacing → Task 9; consent → Task 7; challenge + robots → Task 8; `analysis.md` → Task 10; test plan incl. fixture → Tasks 2–4, 7, 8, 10, 11; out-of-scope items are not implemented anywhere.

Names used consistently throughout: `normalisePolicy`, `mayOperate`, `VIEW_ONLY`, `transmitsToAPerson`, `viewOnlyByStructure`, `pickConsent`, `dismissConsent`, `CMP_SELECTORS`, `challengeVerdict`, `robotsVerdict`, `fetchRobots`, `chooseExecutable`, `analysisMarkdown`, and the control fields `href`/`role`/`ariaExpanded`/`ariaControls`/`type`/`inForm`/`formInputTypes`.
