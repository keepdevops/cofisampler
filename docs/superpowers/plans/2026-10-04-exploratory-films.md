# Exploratory Films Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `cofisample tour --films <list>` walks an application once, saves the walk, and scaffolds one ordinary profile per film type (hero, walkthrough, pitch, social, spotlight, howto); `--from-map` re-cuts films from a saved walk without a browser.

**Architecture:** `tourCommand` is split into `walkTour` (the browser half) and `cutTour` (plan → fit → write → analysis). A film type is a preset (`core/films.mjs`) of knobs that already exist — target, tone — plus a screen selector for spotlight and howto. `core/films-command.mjs` walks once (or loads a saved walk via `core/walk-file.mjs`) and calls `cutTour` once per film; `cli.mjs` scaffolds each result as `profiles/<app>-<film>/`.

**Tech Stack:** Node ≥ 18 ESM (`.mjs`), `node:test`, Playwright (existing), no new dependencies.

**Spec:** `docs/superpowers/specs/2026-10-04-exploratory-films-design.md` (minimal version)

## Global Constraints

- Branch `exploratory-films`. Commit at the end of each task; do not push.
- Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- No new npm dependencies. External input (the saved walk file) is validated by hand, as `core/script/generated.mjs` validates its file.
- New `core/*.mjs` modules start with `// @ts-check` and are added to the `OPTED_IN` list in `core/collectors.test.mjs`.
- Keep every new file under 300 lines.
- No empty `catch`. Every `catch` either logs or rethrows an `Error` that names the cause and the fix.
- Flags are declared in `core/flags.mjs` only. The web UI has no `tour` stage, so `core/server-run.mjs` `OPTIONS` needs no change.
- Nothing in `core/` names an application.
- Comments explain *why*; error messages name the fix (repo style, `CLAUDE.md`).
- `tour` without `--films` behaves exactly as today: verified by the before/after tour comparison in Task 1.
- Test commands: `node --test <file>` for one file, `npm test` for all, `npm run typecheck`.

## Review Focus

1. **A user-typed `--target` or `--tone` with `--films`.** Expected: the typed value applies to every film, overriding the preset; a typed `--tone` with the heuristic (or no) writer throws before walking, exactly as plain `tour` does. Pinned in Task 4 (`filmFlags`) and Task 6.
2. **An app with nothing past its front door.** Expected: hero, walkthrough, pitch and social are still produced; spotlight and howto are skipped with a named reason; the run exits 0. Pinned in Tasks 4 and 6.
3. **Film directories that already exist, without `--force`.** Expected: refuse *before* walking (a walk takes minutes), naming every clashing directory. Pinned in Task 6.
4. **`--aim` that matches nothing, or matches two screens.** Expected: exact name first, then case-insensitive. No match or more than one match → refused, naming up to 8 candidates. Pinned in Task 4.
5. **A saved walk that is missing, corrupt, from another version, or walked with another driver.** Expected: an error naming the file and the fix. Pinned in Task 3.

---

## Task 0: Prerequisite: commit the `--tone` work (owner: the user)

`core/tour-command.mjs` has uncommitted `--tone` changes (the tone guard in `tourCommand` and `tone: flags.tone` passed to `composeScript`). Task 2 edits the same function.

- [ ] **Step 1: Check**

Run: `git -C ~/herocap status --short core/tour-command.mjs`
Expected: no output. If it prints ` M core/tour-command.mjs`, stop and ask the user to commit their `--tone` work first. Do not commit or stash it for them.

---

## Task 1: Commit the session's fixture sites and a tour-comparison script

**Files:**
- Create: `.claude/skills/run-cofisample/fixtures/deep/index.html`, `deep/setup.html`, `deep/history.html`
- Create: `.claude/skills/run-cofisample/fixtures/alpha/index.html`, `alpha/alpha.html`, `alpha/beta.html`
- Create: `.claude/skills/run-cofisample/fixtures/origin/index.html`, `origin/setup.html`, `origin/history.html`
- Create: `.claude/skills/run-cofisample/compare-tours.sh`

**Interfaces:**
- Produces: fixture URLs `http://localhost:<port>/{deep,alpha,origin}/index.html`, served from `fixtures/`, plus `compare-tours.sh <outdir>`, which writes 24 files (8 tours × log, `beats.json`, `analysis.md`). Tasks 2, 5 and 6 diff two such directories.

- [ ] **Step 1: Write the fixtures.** All links are **relative** (`setup.html`, not `/setup.html`) so each site works from its subdirectory.

`fixtures/deep/index.html`:
```html
<!doctype html><meta charset="utf-8"><title>Hook Fixture</title>
<!-- A link only reachable two screens deep: History sits on step 2 of Setup. -->
<nav><a href="setup.html">Setup</a></nav><h1>Hook Fixture</h1><p>Front door.</p>
```
`fixtures/deep/history.html`:
```html
<!doctype html><meta charset="utf-8"><title>Hook Fixture</title>
<h1>History</h1><h3>Past runs</h3><label><input type="checkbox"> show failed</label>
```
`fixtures/deep/setup.html`:
```html
<!doctype html><meta charset="utf-8"><title>Hook Fixture</title>
<h1>Setup</h1>
<section id="s1"><h2>Step 1</h2><p>Choose your options, then continue.</p>
  <button id="next" onclick="document.getElementById('s1').hidden=true;document.getElementById('s2').hidden=false">Next step →</button></section>
<section id="s2" hidden><h2>Step 2</h2>
  <nav><a href="history.html">History</a></nav>
  <div role="tablist">
    <button role="tab" aria-selected="true" data-p="sum">Summary</button>
    <button role="tab" aria-selected="false" data-p="det">Details</button>
  </div>
  <div id="sum"><h3>Summary</h3><p>All good.</p></div>
  <div id="det" hidden><h3>Details</h3><input type="text" value="a"><input type="text" value="b"><label><input type="checkbox"> verbose</label></div>
</section>
<script>
for (const b of document.querySelectorAll('[role=tab]')) b.onclick = () => {
  for (const o of document.querySelectorAll('[role=tab]')) o.setAttribute('aria-selected', o === b);
  for (const id of ['sum','det']) document.getElementById(id).hidden = id !== b.dataset.p;
};
</script>
```
`fixtures/alpha/index.html`, `alpha/beta.html`, `alpha/alpha.html`. The nav in each is `<nav><a href="index.html">Home</a> · <a href="alpha.html">Alpha</a> · <a href="beta.html">Beta</a></nav>`:
```html
<!doctype html><meta charset="utf-8"><title>Queue Fixture</title>
<!-- One h1 above a tab strip: deeper screens must not all be named "Alpha". -->
<nav><a href="index.html">Home</a> · <a href="alpha.html">Alpha</a> · <a href="beta.html">Beta</a></nav><h1>Queue Fixture</h1><p>Home page.</p>
```
```html
<!doctype html><meta charset="utf-8"><title>Queue Fixture</title>
<nav><a href="index.html">Home</a> · <a href="alpha.html">Alpha</a> · <a href="beta.html">Beta</a></nav><h1>Beta</h1><h3>Beta things</h3><label><input type="checkbox"> one</label>
```
```html
<!doctype html><meta charset="utf-8"><title>Queue Fixture</title>
<nav><a href="index.html">Home</a> · <a href="alpha.html">Alpha</a> · <a href="beta.html">Beta</a></nav><h1>Alpha</h1>
<div role="tablist">
 <button role="tab" aria-selected="true" data-p="ov">Overview</button>
 <button role="tab" aria-selected="false" data-p="ds">Datasets</button>
 <button role="tab" aria-selected="false" data-p="tr">Training</button>
</div>
<section id="ov"><h3>Cluster Health</h3><label><input type="checkbox"> alerts</label></section>
<section id="ds" hidden><h3>Corpus Sources</h3><input type="text" value="a"><input type="text" value="b"></section>
<section id="tr" hidden><h3>Optimiser</h3><input type="text" value="x"><label><input type="checkbox"> amp</label><label><input type="checkbox"> ck</label></section>
<script>
for (const b of document.querySelectorAll('[role=tab]')) b.onclick = () => {
  for (const o of document.querySelectorAll('[role=tab]')) o.setAttribute('aria-selected', o === b);
  for (const s of document.querySelectorAll('section')) s.hidden = s.id !== b.dataset.p;
};
</script>
```
`fixtures/origin/index.html`:
```html
<!doctype html><meta charset="utf-8"><title>Origin Fixture</title>
<!-- Link, then clicks: Q2's clicks start on Setup, and History is toured between. -->
<nav><a href="setup.html">Setup</a></nav><main><h1>Origin Fixture</h1><p>The front door of a small console.</p></main>
```
`fixtures/origin/history.html`:
```html
<!doctype html><meta charset="utf-8"><title>Origin Fixture</title>
<main><h1>History</h1><h3>Past runs</h3><p>Every run from the last thirty days.</p><label><input type="checkbox"> show failed</label></main>
```
`fixtures/origin/setup.html`:
```html
<!doctype html><meta charset="utf-8"><title>Origin Fixture</title>
<main><h1>Setup</h1>
<section id="s1"><h2>Step 1</h2><p>Choose your options, then continue to the next step.</p>
  <button id="next" onclick="document.getElementById('s1').hidden=true;document.getElementById('s2').hidden=false">Next step →</button></section>
<section id="s2" hidden><h2>Step 2</h2>
  <nav><a href="history.html">History</a></nav>
  <div role="tablist">
    <button role="tab" id="q1" aria-selected="true" data-p="p1">Q1</button>
    <button role="tab" id="q2" aria-selected="false" data-p="p2">Q2</button>
  </div>
  <div id="p1"><h3>First quarter</h3><p>Revenue held steady across every region.</p></div>
  <div id="p2" hidden><h3>Second quarter</h3><p>Growth came from two new markets.</p><input type="text" value="EMEA"><label><input type="checkbox"> include forecasts</label></div>
</section></main>
<script>
for (const b of document.querySelectorAll('[role=tab]')) b.onclick = () => {
  for (const o of document.querySelectorAll('[role=tab]')) o.setAttribute('aria-selected', o === b);
  for (const id of ['p1','p2']) document.getElementById(id).hidden = id !== b.dataset.p;
};
</script>
```

- [ ] **Step 2: Write `compare-tours.sh`**

```bash
#!/usr/bin/env bash
# Eight tours against the fixtures, each in an EMPTY home so nothing learned on
# one run leaks into the next. Output: <outdir>/<tour>.{log,beats.json,analysis.md}.
# Two runs of unchanged code are byte-identical; diff two outdirs to prove a
# refactor changed nothing.  Usage: compare-tours.sh <outdir>
set -u
SKILL="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(cd "$SKILL/../../.." && pwd)"
OUT="$(mkdir -p "$1" && cd "$1" && pwd)"; WORK="$OUT/.work"; rm -rf "$WORK"; mkdir -p "$WORK"
PORT=5184; F="http://localhost:$PORT"
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$SKILL/fixtures" >/dev/null 2>&1 &
SERVER=$!; trap 'kill $SERVER 2>/dev/null' EXIT
for _ in $(seq 50); do curl -s -o /dev/null "$F/tabs.html" && break; sleep 0.1; done
cd "$ROOT"
CHROME="$(node -e "import('./core/browser.mjs').then(m=>process.stdout.write(m.resolveExecutable().path))")"
export PLAYWRIGHT_BROWSERS_PATH="$HOME/Library/Caches/ms-playwright"
run() { local name=$1; shift
  mkdir -p "$WORK/home/$name"
  HOME="$WORK/home/$name" HERO_CHROME="$CHROME" node cli.mjs tour --dir "$WORK/$name" \
    --name "cmp-$name" --writer heuristic --force "$@" > "$OUT/$name.log" 2>&1
  echo "exit $?" >> "$OUT/$name.log"
  sed -i '' "s#$WORK#<work>#g" "$OUT/$name.log"
  cp "$WORK/$name/beats.json" "$OUT/$name.beats.json" 2>/dev/null
  cp "$WORK/$name/dist/analysis.md" "$OUT/$name.analysis.md" 2>/dev/null
}
run tabs       --url $F/tabs.html --target 40 --no-press
run thirdparty --url $F/thirdparty.html --target 40 --third-party
run controls   --url $F/controls.html --target 40
run help       --url $F/help.html --read-help --no-press --max-screens 4
run deep       --url $F/deep/index.html --no-press --max-screens 20
run alpha      --url $F/alpha/index.html --no-press --max-screens 20
run origin     --url $F/origin/index.html --no-press --max-screens 20
run path       --url $F/deep/setup.html --path "Next step" --no-press
rm -rf "$WORK"
ls "$OUT" | wc -l
```

`sed -i ''` is the macOS form; the repo's verified platform is macOS (see `run-cofisample/SKILL.md`).

- [ ] **Step 3: Run it twice and confirm the runs match**

Run:
```bash
cd ~/herocap && chmod +x .claude/skills/run-cofisample/compare-tours.sh
S=.claude/skills/run-cofisample/compare-tours.sh; T=$(mktemp -d)
$S $T/a && $S $T/b && diff -r $T/a $T/b && echo DETERMINISTIC
```
Expected: `24`, `24`, `DETERMINISTIC`. Each of the 8 `*.log` files ends in `exit 0`.

- [ ] **Step 4: Commit**

```bash
git add .claude/skills/run-cofisample/fixtures/deep .claude/skills/run-cofisample/fixtures/alpha \
  .claude/skills/run-cofisample/fixtures/origin .claude/skills/run-cofisample/compare-tours.sh
git commit -m "run-cofisample: commit deep/alpha/origin fixtures and compare-tours.sh

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 2: Split `tourCommand` into `walkTour` and `cutTour`

**Files:**
- Modify: `core/tour-command.mjs` (the block from `export async function tourCommand` to its closing `}`)
- Test: `core/tour-command.test.mjs`

**Interfaces:**
- Produces:
  - `parseRefuse(flags) → string[]`
  - `walkTour({ flags, log, learnedOpts }) → Promise<{ name, kind, refuse, screens, skipped, tail, lessons, help }>`
  - `cutTour(walk, { flags, log, learnedOpts }) → Promise<{ beats, notes, screens, pacing, name, title, dropped, seconds, dialogueLines, dialogueDigest, analysis }>`. This is the same object `tourCommand` returns today.
  - `tourCommand(opts)` is unchanged in signature and result.

- [ ] **Step 1: Write the failing test.** Append to `core/tour-command.test.mjs`:

```js
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cutTour, parseRefuse } from './tour-command.mjs';

const probeOf = (name) => ({
  ready: '#root', landmarks: [{ selector: 'main', tag: 'main', text: name }],
  buttons: [], inputs: [], scrollables: [], copy: { title: name },
});
const WALK = {
  name: 'demo', kind: 'own-app', refuse: [], skipped: [], tail: [], lessons: [], help: null,
  screens: [
    { name: 'Home', kind: 'home', url: 'http://app.test/', probe: probeOf('Home'), digest: { title: 'Demo' } },
    { name: 'Reports', kind: 'goto', url: 'http://app.test/reports', steps: [], probe: probeOf('Reports'), digest: { title: 'Reports' } },
  ],
};

test('cutTour plans a video from a saved walk, with no browser', async () => {
  // The half of a tour that does not need the app running. --films calls it
  // once per film on one walk; --from-map calls it on a walk from disk.
  const out = await cutTour(WALK, {
    flags: { url: 'http://app.test/' }, log: () => {},
    learnedOpts: { dir: mkdtempSync(join(tmpdir(), 'cut-')) },
  });
  assert.equal(out.name, 'demo');
  assert.equal(out.beats[0].id, '01-open');
  assert.equal(out.beats.at(-1).id, '99-outro');
  assert.ok(out.beats.some((b) => b.chapter === 'Reports'), 'Reports is filmed');
  assert.equal(typeof out.analysis, 'string');
});

test('--refuse is parsed once, trimmed, empties dropped', () => {
  assert.deepEqual(parseRefuse({ refuse: ' Reindex all, ,Delete ' }), ['Reindex all', 'Delete']);
  assert.deepEqual(parseRefuse({}), []);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test core/tour-command.test.mjs`
Expected: FAIL. `SyntaxError: The requested module './tour-command.mjs' does not provide an export named 'cutTour'`.

- [ ] **Step 3: Record the before-comparison** (before editing any code)

Run: `T=/tmp/films-t2; rm -rf $T; .claude/skills/run-cofisample/compare-tours.sh $T/before`
Expected: `24`.

- [ ] **Step 4: Implement.** Replace the whole `tourCommand` function in `core/tour-command.mjs` with these four functions. The body of `cutTour` from `const home0` onward is today's code, unchanged.

```js
/** --refuse, parsed once: the walk and the planner must see the same list. */
export function parseRefuse(flags = {}) {
  return flags.refuse
    ? String(flags.refuse).split(',').map((x) => x.trim()).filter(Boolean) : [];
}

/**
 * Walk the application once: the half of a tour that needs it running.
 *
 * @param opts { flags, log, learnedOpts }
 * @returns { name, kind, refuse, screens, skipped, tail, lessons, help }
 */
export async function walkTour(opts = {}) {
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const flags = opts.flags || {};
  const name = tourName(flags);
  // ONE policy, built once and threaded — see parseRefuse.
  const refuse = parseRefuse(flags);
  const kind = flags['third-party'] ? 'third-party' : 'own-app';
  if (kind === 'third-party') {
    log('  · third-party: pressing only what provably changes the view');
  }
  log(`▸ touring "${name}" at ${flags.url || `the running ${flags.driver} app`}`);
  const budget = walkBudget(flags);
  if (flags.target) {
    log(`  · ${clock(parseTarget(flags.target))} → up to ${budget.maxScreens} screen(s)`
      + (budget.deep ? ', following the flow' : ''));
  }
  const { screens, skipped, tail, lessons, help } = await walkApp(flags, {
    name, refuse, kind, log,
    // Injected so a test can point the store at a temp dir. Absent in normal
    // use, which means ~/.cofisample/learned — the store follows the user.
    learnedOpts: opts.learnedOpts,
  });
  for (const s of skipped) log(`  · skipped ${s}`);
  return { name, kind, refuse, screens, skipped, tail, lessons, help };
}

/**
 * Plan, fit and write a video from a walk: the half of a tour that does not
 * need the app running, so it can run many times over one walk.
 *
 * @param walk  what walkTour returns, or the same shape loaded from disk
 * @param opts  { flags, log, learnedOpts }
 */
export async function cutTour(walk, opts = {}) {
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const flags = opts.flags || {};
  const { name, kind, refuse, screens, skipped, tail, lessons, help } = walk;
  const style = styleFor({}, flags.tone);
  const target = parseTarget(flags.target);

  // MOVE HERE, unchanged: the rest of today's tourCommand body — the block
  // that starts at the line `  const home0 = screens[0].digest || {};` and
  // ends with the function's final `return { beats, notes, screens, pacing,
  // name, title: productTitle, dropped, …, analysis: analysisMarkdown({ … }) };`
  // (lines 295–398 of core/tour-command.mjs once Task 0's --tone work is
  // committed; 7 lines fewer without it). It reads only
  // screens, skipped, tail, lessons, help, name, refuse, kind, target, style,
  // flags, log and opts.learnedOpts, all defined above. Cut and paste the
  // block; do not retype it. Step 6's comparison catches any drift.
}

/**
 * Tour an application and scaffold a profile for the video.
 *
 * @param opts { flags, log, learnedOpts }
 * @returns what cutTour returns
 */
export async function tourCommand(opts = {}) {
  const flags = opts.flags || {};
  // Everything that can be refused is refused BEFORE the walk, in the order it
  // always was: a mistyped --tone, a tone with no model, a missing --url/--name,
  // an unreadable --target — none of them should cost a two-minute walk.
  styleFor({}, flags.tone);
  // No writer means no dialogue at all, and heuristic writes the same lines
  // under every tone — either way the pitch would vanish without a word.
  if (flags.tone && (!flags.writer || flags.writer === 'heuristic')) {
    throw new Error(`tour: --tone ${flags.tone} needs a model to write in it — add --writer cloud `
      + '(with COFISAMPLE_LLM_URL / --llm-url, or an API key), or drop --tone');
  }
  tourName(flags);
  parseTarget(flags.target);
  const walk = await walkTour(opts);
  return cutTour(walk, opts);
}
```

The tone guard is the user's code from Task 0, kept word for word.

- [ ] **Step 5: Run the unit tests and typecheck**

Run: `node --test core/tour-command.test.mjs && npm test 2>&1 | grep -E '^ℹ (pass|fail)' && npm run typecheck`
Expected: all pass, `fail 0`, typecheck prints nothing after its header.

- [ ] **Step 6: Prove plain `tour` is unchanged**

Run: `T=/tmp/films-t2; .claude/skills/run-cofisample/compare-tours.sh $T/after && diff -r $T/before $T/after && echo IDENTICAL`
Expected: `24` then `IDENTICAL`.

- [ ] **Step 7: Commit**

```bash
git add core/tour-command.mjs core/tour-command.test.mjs
git commit -m "tour: split tourCommand into walkTour and cutTour

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 3: Save and load a walk: `core/walk-file.mjs`

**Files:**
- Create: `core/walk-file.mjs`
- Test: `core/walk-file.test.mjs`
- Modify: `core/collectors.test.mjs` (add `'walk-file.mjs'` to `OPTED_IN`)

**Interfaces:**
- Consumes: the walk shape from Task 2 (`{ name, kind, refuse, screens, skipped, tail, lessons, help }`).
- Produces:
  - `WALK_VERSION = 1`
  - `saveWalk(path, walk, meta) → doc`, where `meta = { app, url, driver, kind, exploredAt }`
  - `loadWalk(path, { driver }) → doc`, where `doc = { version, app, url, driver, kind, exploredAt, walk: { screens, skipped, tail, lessons, help } }`

- [ ] **Step 1: Write the failing test.** Create `core/walk-file.test.mjs`:

```js
/**
 * A saved walk is what --from-map re-cuts films from. It is external input —
 * hand-editable, possibly old — so every way it can be wrong is refused by name.
 *
 *   node --test core/walk-file.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveWalk, loadWalk, WALK_VERSION } from './walk-file.mjs';

const dir = () => mkdtempSync(join(tmpdir(), 'walk-'));
const WALK = {
  screens: [{ name: 'Home', kind: 'home', url: 'http://app.test/', probe: {}, digest: {} }],
  skipped: ['Delete — refused'], tail: [], lessons: [], help: null,
};
const META = { app: 'demo', url: 'http://app.test/', driver: 'cdp', kind: 'own-app', exploredAt: '2026-10-04T00:00:00.000Z' };

test('a walk saved is the walk loaded', () => {
  const p = join(dir(), 'demo.map.json');
  saveWalk(p, WALK, META);
  const doc = loadWalk(p);
  assert.equal(doc.version, WALK_VERSION);
  assert.equal(doc.app, 'demo');
  assert.equal(doc.kind, 'own-app');
  assert.deepEqual(doc.walk.screens, WALK.screens);
  assert.deepEqual(doc.walk.skipped, WALK.skipped);
});

test('a missing file names how to make one', () => {
  assert.throws(() => loadWalk(join(dir(), 'nope.map.json')), /no file at .*nope\.map\.json — run tour --films first/);
});

test('a corrupt file is refused by name, not read as empty', () => {
  const p = join(dir(), 'bad.map.json');
  writeFileSync(p, '{ not json');
  assert.throws(() => loadWalk(p), /bad\.map\.json is not valid JSON/);
});

test('a walk from another version is refused, naming the fix', () => {
  const p = join(dir(), 'old.map.json');
  writeFileSync(p, JSON.stringify({ version: 99, walk: WALK }));
  assert.throws(() => loadWalk(p), /version 99; this cofisample reads version 1 — walk again with tour --films/);
});

test('a walk with no screens is refused', () => {
  const p = join(dir(), 'empty.map.json');
  writeFileSync(p, JSON.stringify({ version: 1, app: 'demo', driver: 'cdp', kind: 'own-app', walk: { screens: [] } }));
  assert.throws(() => loadWalk(p), /holds no screens/);
});

test('a screen without a name is refused — films aim and chapter by name', () => {
  const p = join(dir(), 'noname.map.json');
  writeFileSync(p, JSON.stringify({ version: 1, app: 'demo', driver: 'cdp', kind: 'own-app', walk: { screens: [{ probe: {} }] } }));
  assert.throws(() => loadWalk(p), /screen 0 has no name/);
});

test('a walk made with one driver is not cut as another', () => {
  const p = join(dir(), 'demo.map.json');
  saveWalk(p, WALK, META);
  assert.throws(() => loadWalk(p, { driver: 'ax' }), /walked with the cdp driver, not ax/);
  assert.equal(loadWalk(p, { driver: 'auto' }).app, 'demo');
  assert.equal(loadWalk(p, { driver: 'cdp' }).app, 'demo');
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test core/walk-file.test.mjs`
Expected: FAIL. `Cannot find module '…/core/walk-file.mjs'`.

- [ ] **Step 3: Implement `core/walk-file.mjs`**

```js
// @ts-check
/**
 * A walk, saved: what `tour --films` explored, so films can be re-cut from it
 * without the app running (`tour --from-map`).
 *
 * The file is the walk as walkTour returned it, plus who/what/when. It is
 * external input — a person can edit it, an older cofisample can have written
 * it — so loadWalk refuses every shape it cannot trust, by name, instead of
 * cutting films from half a walk.
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const WALK_VERSION = 1;

/**
 * @param {string} path
 * @param {{ screens: any[], skipped?: string[], tail?: any[], lessons?: any[], help?: any }} walk
 * @param {{ app: string, url?: string|null, driver?: string, kind: string, exploredAt: string }} meta
 */
export function saveWalk(path, walk, meta) {
  const doc = {
    version: WALK_VERSION,
    app: meta.app,
    url: meta.url ?? null,
    driver: meta.driver || 'cdp',
    kind: meta.kind,
    exploredAt: meta.exploredAt,
    walk: {
      screens: walk.screens,
      skipped: walk.skipped || [],
      tail: walk.tail || [],
      lessons: walk.lessons || [],
      help: walk.help ?? null,
    },
  };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(doc)}\n`);
  return doc;
}

/**
 * @param {string} path
 * @param {{ driver?: string }} [opts]  the driver this run asked for, if any
 */
export function loadWalk(path, opts = {}) {
  if (!existsSync(path)) {
    throw new Error(`--from-map: no file at ${path} — run tour --films first, it writes one`);
  }
  /** @type {any} */
  let doc;
  try {
    doc = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new Error(`--from-map: ${path} is not valid JSON (${/** @type {Error} */ (err).message}) `
      + '— walk again with tour --films');
  }
  if (doc?.version !== WALK_VERSION) {
    throw new Error(`--from-map: ${path} is version ${doc?.version ?? 'unknown'}; this cofisample `
      + `reads version ${WALK_VERSION} — walk again with tour --films`);
  }
  const screens = doc.walk?.screens;
  if (!Array.isArray(screens) || screens.length === 0) {
    throw new Error(`--from-map: ${path} holds no screens — walk again with tour --films`);
  }
  screens.forEach((s, i) => {
    if (!s || typeof s.name !== 'string' || !s.name) {
      throw new Error(`--from-map: ${path}: screen ${i} has no name — walk again with tour --films`);
    }
  });
  const want = opts.driver && opts.driver !== 'auto' ? String(opts.driver) : null;
  if (want && want !== doc.driver) {
    throw new Error(`--from-map: ${path} was walked with the ${doc.driver} driver, not ${want} `
      + '— drop --driver, or walk again with it');
  }
  return doc;
}
```

- [ ] **Step 4: Register `@ts-check`.** In `core/collectors.test.mjs`, add `'walk-file.mjs',` to the `OPTED_IN` array, after `'explore-breadth.mjs', 'explore-target.mjs',`.

- [ ] **Step 5: Run the tests**

Run: `node --test core/walk-file.test.mjs core/collectors.test.mjs && npm run typecheck`
Expected: all pass; typecheck silent.

- [ ] **Step 6: Commit**

```bash
git add core/walk-file.mjs core/walk-file.test.mjs core/collectors.test.mjs
git commit -m "walk-file: save a tour's walk and load it back, refusing what it cannot trust

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 4: Film presets and selectors: `core/films.mjs`

**Files:**
- Create: `core/films.mjs`
- Test: `core/films.test.mjs`
- Modify: `core/collectors.test.mjs` (add `'films.mjs'` to `OPTED_IN`)

**Interfaces:**
- Consumes: screens in the walk shape. `name`, `from` (parent screen name), `steps` (`[{ selector, text, option? }]`) and `stepsFrom` are the fields read. `screens[0]` is the front door.
- Produces:
  - `FILMS: Record<string, { target: string|null, tone: string, select: 'all'|'spotlight'|'howto' }>`
  - `filmNames(list: string) → string[]` (throws on unknown/empty)
  - `writesTone(writer?: string) → boolean`
  - `filmFlags(name, flags) → { flags, notes: string[] }`
  - `selectScreens(name, screens, aim?) → { screens } | { refused: string }`

Deviation from the spec table: walkthrough and howto do **not** set `maxHold`. A hold ceiling only applies when there's a `target`, and those two films have none, so the knob would do nothing.

- [ ] **Step 1: Write the failing test.** Create `core/films.test.mjs`:

```js
/**
 * Which screens each film takes from one walk, and which knobs it turns.
 * Pure: a walk is just data, so none of this needs a browser.
 *
 *   node --test core/films.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FILMS, filmNames, filmFlags, selectScreens, writesTone } from './films.mjs';

const s = (sel, text) => ({ selector: sel, text });
const R = 'http://app.test/reports';
const WALK = [
  { name: 'Home' },
  { name: 'Reports', from: 'Home', steps: [] },
  { name: 'Weekly', from: 'Reports', steps: [s('#w', 'Weekly')], stepsFrom: R },
  { name: 'Settings', from: 'Home', steps: [s('#s', 'Settings')] },
  { name: 'Profile', from: 'Settings', steps: [s('#s', 'Settings'), s('#p', 'Profile')] },
  { name: 'Security', from: 'Profile', steps: [s('#s', 'Settings'), s('#p', 'Profile'), s('#x', 'Security')] },
];
const names = (r) => r.screens.map((x) => x.name);

test('all six films exist, and "all" means all of them', () => {
  assert.deepEqual(Object.keys(FILMS), ['hero', 'walkthrough', 'pitch', 'social', 'spotlight', 'howto']);
  assert.deepEqual(filmNames('all'), Object.keys(FILMS));
  assert.deepEqual(filmNames(' hero, howto ,hero'), ['hero', 'howto']);
});

test('an unknown or empty --films is refused, naming the films', () => {
  assert.throws(() => filmNames('hero,trailer'), /no film "trailer" — pick from hero, walkthrough, pitch, social, spotlight, howto, or all/);
  assert.throws(() => filmNames(''), /name one or more of hero/);
});

test('hero, walkthrough, pitch and social take the whole walk', () => {
  for (const f of ['hero', 'walkthrough', 'pitch', 'social']) {
    assert.deepEqual(names(selectScreens(f, WALK)), WALK.map((x) => x.name));
  }
});

test('spotlight takes the front door, the busiest top-level screen and everything under it', () => {
  // Settings has two descendants (Profile, Security); Reports has one.
  assert.deepEqual(names(selectScreens('spotlight', WALK)), ['Home', 'Settings', 'Profile', 'Security']);
});

test('spotlight --aim picks the screen, case-insensitively', () => {
  assert.deepEqual(names(selectScreens('spotlight', WALK, 'reports')), ['Home', 'Reports', 'Weekly']);
});

test('howto takes the screen with the longest route and the screens along it', () => {
  assert.deepEqual(names(selectScreens('howto', WALK)), ['Home', 'Settings', 'Profile', 'Security']);
});

test('howto --aim follows only a route that starts where the aimed screen starts', () => {
  // Weekly's one click starts on Reports, so Settings' clicks are not its route.
  assert.deepEqual(names(selectScreens('howto', WALK, 'Weekly')), ['Home', 'Weekly']);
});

test('a walk with nothing past the front door: spotlight and howto say why', () => {
  const only = [{ name: 'Home' }];
  assert.match(selectScreens('spotlight', only).refused, /spotlight: this walk reached nothing past the front door/);
  assert.match(selectScreens('howto', only).refused, /howto: no screen in this walk is reached by more than one click/);
  assert.deepEqual(names(selectScreens('hero', only)), ['Home']);
});

test('--aim that matches nothing, or two screens, is refused with the candidates', () => {
  assert.match(selectScreens('spotlight', WALK, 'Billing').refused, /no screen named "Billing" — one of: Reports, Weekly, Settings, Profile, Security/);
  const dup = [...WALK, { name: 'settings', from: 'Home', steps: [] }];
  assert.match(selectScreens('spotlight', dup, 'SETTINGS').refused, /"SETTINGS" matches 2 screens/);
});

test('a preset fills the knobs a person did not type', () => {
  const { flags } = filmFlags('hero', { writer: 'cloud' });
  assert.equal(flags.target, '50');
  assert.equal(flags.tone, 'punchy');
  assert.equal(filmFlags('walkthrough', { writer: 'cloud' }).flags.target, undefined);
});

test('a typed --target or --tone wins over every preset', () => {
  const { flags } = filmFlags('social', { writer: 'cloud', target: '1:00', tone: 'dry' });
  assert.equal(flags.target, '1:00');
  assert.equal(flags.tone, 'dry');
});

test('without a model writer the preset tone is not applied, and the film says so', () => {
  assert.equal(writesTone('heuristic'), false);
  assert.equal(writesTone(undefined), false);
  assert.equal(writesTone('auto'), true);
  const { flags, notes } = filmFlags('pitch', { writer: 'heuristic' });
  assert.equal(flags.tone, undefined);
  assert.match(notes.join('\n'), /pitch: tone "problem" not applied — the heuristic writer writes one way; pass --writer cloud/);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test core/films.test.mjs`
Expected: FAIL. `Cannot find module '…/core/films.mjs'`.

- [ ] **Step 3: Implement `core/films.mjs`**

```js
// @ts-check
/**
 * Kinds of film, cut from one walk.
 *
 * A film is a PRESET of knobs a tour already has — how long (`target`) and in
 * what voice (`tone`) — plus which of the walk's screens it takes. Four films
 * take the whole walk and differ only in length and voice; spotlight and howto
 * take a part of it. Nothing here names an application or invents a screen: a
 * film that cannot be filled from the walk is refused, by name.
 */

/** @typedef {{ target: string|null, tone: string, select: 'all'|'spotlight'|'howto' }} Film */

/** @type {Record<string, Film>} */
export const FILMS = {
  hero:        { target: '50', tone: 'punchy',  select: 'all' },
  walkthrough: { target: null, tone: 'dry',     select: 'all' },
  pitch:       { target: '90', tone: 'problem', select: 'all' },
  social:      { target: '20', tone: 'punchy',  select: 'all' },
  spotlight:   { target: '45', tone: 'benefit', select: 'spotlight' },
  howto:       { target: null, tone: 'dry',     select: 'howto' },
};

const LIST = () => Object.keys(FILMS).join(', ');

/** `--films hero,howto` / `--films all` → film names, in order, once each. */
export function filmNames(list) {
  const raw = String(list ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  if (raw.length === 0) throw new Error(`--films: name one or more of ${LIST()}, or all`);
  const names = raw.includes('all') ? Object.keys(FILMS) : raw;
  const unknown = names.find((n) => !Object.hasOwn(FILMS, n));
  if (unknown) throw new Error(`--films: no film "${unknown}" — pick from ${LIST()}, or all`);
  return [...new Set(names)];
}

/** Whether this writer can write in a tone — the same test `tour --tone` applies. */
export function writesTone(writer) {
  return Boolean(writer) && writer !== 'heuristic';
}

/**
 * The flags one film is cut with: the preset, under whatever the person typed.
 * A typed --target or --tone applies to every film; a preset tone is dropped
 * when the writer cannot write one, and the film's notes say so — a film never
 * fails over its tone.
 */
export function filmFlags(name, flags = {}) {
  const film = FILMS[name];
  const out = { ...flags };
  /** @type {string[]} */
  const notes = [];
  if (out.target === undefined && film.target) out.target = film.target;
  if (out.tone === undefined) {
    if (writesTone(out.writer)) out.tone = film.tone;
    else {
      notes.push(`${name}: tone "${film.tone}" not applied — the heuristic writer writes one way; `
        + 'pass --writer cloud (or auto) to write it in that tone');
    }
  }
  return { flags: out, notes };
}

const sameStep = (a, b) => a.selector === b.selector && a.text === b.text
  && (a.option ?? null) === (b.option ?? null);

/** Find a screen by --aim: exact name first, then case-insensitive; one or refused. */
function aimAt(film, rest, aim) {
  let hits = rest.filter((x) => x.name === aim);
  if (hits.length === 0) hits = rest.filter((x) => x.name.toLowerCase() === String(aim).toLowerCase());
  if (hits.length === 1) return { screen: hits[0] };
  const pool = rest.map((x) => x.name).slice(0, 8).join(', ');
  return {
    refused: hits.length === 0
      ? `${film}: no screen named "${aim}" — one of: ${pool}`
      : `${film}: "${aim}" matches ${hits.length} screens — use the exact name, one of: ${pool}`,
  };
}

/** Every screen under `root` by the `from` chain, in walk order. */
function descendants(root, rest) {
  const under = new Set([root.name]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const x of rest) {
      if (!under.has(x.name) && x.from && under.has(x.from)) { under.add(x.name); grew = true; }
    }
  }
  return rest.filter((x) => x !== root && under.has(x.name));
}

/**
 * The screens one film takes from a walk. `screens[0]` is always kept first:
 * the planner opens and closes on the front door.
 *
 * @param {string} name   a key of FILMS
 * @param {any[]} screens the walk's screens
 * @param {string|null} [aim]  a screen name, for spotlight and howto
 * @returns {{ screens: any[] } | { refused: string }}
 */
export function selectScreens(name, screens = [], aim = null) {
  const kind = FILMS[name].select;
  if (kind === 'all') return { screens };
  const [home, ...rest] = screens;

  if (kind === 'spotlight') {
    if (rest.length === 0) return { refused: 'spotlight: this walk reached nothing past the front door' };
    let root;
    if (aim) {
      const hit = aimAt(name, rest, aim);
      if (hit.refused) return { refused: hit.refused };
      root = hit.screen;
    } else {
      const top = rest.filter((x) => x.from === home.name);
      const pool = top.length ? top : rest;
      root = pool.reduce((best, x) => (descendants(x, rest).length > descendants(best, rest).length ? x : best));
    }
    return { screens: [home, root, ...descendants(root, rest)] };
  }

  // howto: one screen, and the screens its clicks pass through on the way.
  let goal;
  if (aim) {
    const hit = aimAt(name, rest, aim);
    if (hit.refused) return { refused: hit.refused };
    goal = hit.screen;
  } else {
    goal = rest.reduce((best, x) => ((x.steps?.length || 0) > (best?.steps?.length || 0) ? x : best), null);
    if (!goal || (goal.steps?.length || 0) < 2) {
      return { refused: 'howto: no screen in this walk is reached by more than one click' };
    }
  }
  const route = goal.steps || [];
  const along = rest.filter((x) => x !== goal
    && (x.stepsFrom ?? null) === (goal.stepsFrom ?? null)
    && (x.steps?.length || 0) > 0 && x.steps.length < route.length
    && x.steps.every((st, i) => sameStep(st, route[i])))
    .sort((a, b) => a.steps.length - b.steps.length);
  return { screens: [home, ...along, goal] };
}
```

- [ ] **Step 4: Register `@ts-check`.** In `core/collectors.test.mjs`, add `'films.mjs',` to `OPTED_IN`, after `'walk-file.mjs',`.

- [ ] **Step 5: Run the tests**

Run: `node --test core/films.test.mjs core/collectors.test.mjs && npm run typecheck`
Expected: all pass; typecheck silent.

- [ ] **Step 6: Commit**

```bash
git add core/films.mjs core/films.test.mjs core/collectors.test.mjs
git commit -m "films: six film presets and the spotlight/howto selectors

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 5: Deeper walk: `from` on deeper screens, and every picker sibling on request

**Files:**
- Modify: `core/explore-walk.mjs` (`followForward`'s `found.push({ … kind: 'deep' … })`)
- Modify: `core/explore-breadth.mjs` (the `skipSiblingPicker(t, screens)` guard)
- Modify: `core/tour-command.mjs` (`walkBrowser`'s `exploreApp` options)
- Test: `core/explore.test.mjs`

**Interfaces:**
- Produces: screens with `kind: 'deep'` now carry `from: <base screen name>`. The internal flag `'all-siblings'` (set by Task 6, not user-facing) reaches `exploreApp` as `opts.allSiblings`.

- [ ] **Step 1: Write the failing tests.** Append to `core/explore.test.mjs` (`readFileSync`, `join` and `coreDir` are already defined in that file):

```js
test('a screen the forward walk reaches knows its parent, as breadth screens do', () => {
  // films' spotlight follows the `from` chain; a deeper screen without one is
  // cut off from the feature it belongs to.
  const walk = readFileSync(join(coreDir, 'explore-walk.mjs'), 'utf8');
  const deep = walk.slice(walk.indexOf("kind: 'deep'") - 200, walk.indexOf("kind: 'deep'") + 200);
  assert.match(deep, /from: base\.name/);
});

test('every picker sibling is visited when the walk asks for it', () => {
  const breadth = readFileSync(join(coreDir, 'explore-breadth.mjs'), 'utf8');
  assert.match(breadth, /!opts\.allSiblings && skipSiblingPicker\(t, screens\)/);
  const tour = readFileSync(join(coreDir, 'tour-command.mjs'), 'utf8');
  const browser = tour.slice(tour.indexOf('function walkBrowser'));
  assert.match(browser.slice(0, 3000), /allSiblings: !!flags\['all-siblings'\]/);
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `node --test --test-name-pattern 'knows its parent|every picker sibling' core/explore.test.mjs`
Expected: 2 failures.

- [ ] **Step 3: Record the before-comparison**

Run: `T=/tmp/films-t5; rm -rf $T; .claude/skills/run-cofisample/compare-tours.sh $T/before`

- [ ] **Step 4: Implement the three edits**

In `core/explore-walk.mjs`, in `followForward`'s `found.push({`, add `from: base.name,` right after `kind: 'deep',`:
```js
      kind: 'deep',
      // Its parent, as breadth screens record theirs — films follow the chain.
      from: base.name,
```

In `core/explore-breadth.mjs`, change the guard:
```js
    // One card per picker grid makes a tight hero video; a walk that feeds
    // several films asks for every card (spotlight and howto may aim at any).
    if (!opts.allSiblings && skipSiblingPicker(t, screens)) {
```

In `core/tour-command.mjs`, in `walkBrowser`'s `exploreApp(flags.url, { … })` options, add after `exploreAllCards: !!flags['explore-all-cards'],`:
```js
    // Set by `tour --films` (not a user flag): visit every picker sibling.
    allSiblings: !!flags['all-siblings'],
```

- [ ] **Step 5: Run the tests**

Run: `node --test core/explore.test.mjs && npm test 2>&1 | grep -E '^ℹ (pass|fail)' && npm run typecheck`
Expected: pass, `fail 0`, typecheck silent.

- [ ] **Step 6: Check what changed in plain `tour` output**

Run: `T=/tmp/films-t5; .claude/skills/run-cofisample/compare-tours.sh $T/after; diff -r $T/before $T/after`
Expected: no differences in any `*.log` or `*.beats.json`. Differences are allowed **only** in `*.analysis.md`, and only in rows describing where a deeper screen was reached from. `from` feeds the capability records (`core/capability.mjs:71`), which `analysis.md` lists. If any `beats.json` or log differs, stop: that is a regression.

- [ ] **Step 7: Commit**

```bash
git add core/explore-walk.mjs core/explore-breadth.mjs core/tour-command.mjs core/explore.test.mjs
git commit -m "explore: deeper screens record their parent; every picker sibling on request

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 6: `tour --films` / `--from-map` / `--aim`

**Files:**
- Create: `core/films-command.mjs`
- Test: `core/films-command.test.mjs`
- Modify: `core/flags.mjs` (`tour.flags`)
- Modify: `cli.mjs` (the `if (command === 'tour')` block, plus imports)
- Modify: `core/collectors.test.mjs` (add `'films-command.mjs'` to `OPTED_IN`)

**Interfaces:**
- Consumes: `walkTour`, `cutTour`, `parseRefuse` (Task 2); `saveWalk`, `loadWalk` (Task 3); `FILMS`, `filmNames`, `filmFlags`, `selectScreens`, `writesTone` (Task 4); `tourName` (existing, `core/tour-command.mjs`).
- Produces: `filmsCommand({ flags, log, learnedOpts, dirFor, mapPath, scaffold }) → Promise<{ name, results: Array<{ film, dir } | { film, skipped }> }>`
  - `dirFor(app, film) → string`: where a film's profile goes
  - `mapPath(app) → string`: where the walk is saved
  - `scaffold(out, film, dir) → string | Promise<string>`: writes the profile and returns its directory

- [ ] **Step 1: Write the failing test.** Create `core/films-command.test.mjs`:

```js
/**
 * `tour --films` with a saved walk — the whole command, minus the browser and
 * minus the filesystem writes cli.mjs owns (injected as `scaffold`).
 *
 *   node --test core/films-command.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmsCommand } from './films-command.mjs';
import { saveWalk } from './walk-file.mjs';

const probeOf = (name) => ({
  ready: '#root', landmarks: [{ selector: 'main', tag: 'main', text: name }],
  buttons: [], inputs: [], scrollables: [], copy: { title: name },
});
const st = (sel, text) => ({ selector: sel, text });
const screen = (name, extra) => ({ name, kind: 'goto', url: `http://app.test/${name}`, probe: probeOf(name), digest: { title: name }, ...extra });
const DEEP = [
  { name: 'Home', kind: 'home', url: 'http://app.test/', probe: probeOf('Home'), digest: { title: 'Demo' } },
  screen('Settings', { from: 'Home', steps: [st('#s', 'Settings')] }),
  screen('Profile', { from: 'Settings', steps: [st('#s', 'Settings'), st('#p', 'Profile')] }),
];

function setup(screens = DEEP) {
  const root = mkdtempSync(join(tmpdir(), 'films-'));
  const map = join(root, 'demo.map.json');
  saveWalk(map, { screens, skipped: [], tail: [], lessons: [], help: null },
    { app: 'demo', url: 'http://app.test/', driver: 'cdp', kind: 'own-app', exploredAt: '2026-10-04T00:00:00Z' });
  const written = [];
  const opts = {
    log: () => {},
    learnedOpts: { dir: join(root, 'learned') },
    dirFor: (app, film) => join(root, `${app}-${film}`),
    mapPath: (app) => join(root, `${app}.map.json`),
    scaffold: (out, film, dir) => { written.push({ film, out }); return dir; },
  };
  return { root, map, written, opts };
}

test('all six films are cut from one saved walk, each its own profile', async () => {
  const { map, written, opts } = setup();
  const res = await filmsCommand({ ...opts, flags: { films: 'all', 'from-map': map, writer: 'heuristic' } });
  assert.equal(res.name, 'demo');
  assert.deepEqual(res.results.map((r) => r.film), ['hero', 'walkthrough', 'pitch', 'social', 'spotlight', 'howto']);
  assert.ok(res.results.every((r) => r.dir), JSON.stringify(res.results));
  assert.ok(written.every((w) => w.out.beats.length > 0));
  assert.match(written[0].out.notes.join('\n'), /tone "punchy" not applied/);
});

test('an app with nothing past its front door still gets four films, and two named skips', async () => {
  const { map, opts } = setup([DEEP[0]]);
  const res = await filmsCommand({ ...opts, flags: { films: 'all', 'from-map': map } });
  const skipped = res.results.filter((r) => r.skipped).map((r) => r.film);
  assert.deepEqual(skipped, ['spotlight', 'howto']);
  assert.equal(res.results.filter((r) => r.dir).length, 4);
});

test('a typed --tone without a model writer is refused before anything runs', async () => {
  const { map, written, opts } = setup();
  await assert.rejects(
    filmsCommand({ ...opts, flags: { films: 'hero', 'from-map': map, tone: 'dry', writer: 'heuristic' } }),
    /--tone dry needs a model to write in it/);
  assert.equal(written.length, 0);
});

test('existing film profiles are refused before walking, naming every one', async () => {
  const { root, map, opts } = setup();
  for (const f of ['hero', 'howto']) {
    mkdirSync(join(root, `demo-${f}`), { recursive: true });
    writeFileSync(join(root, `demo-${f}`, 'profile.mjs'), 'export default {}\n');
  }
  await assert.rejects(
    filmsCommand({ ...opts, flags: { films: 'hero,howto', 'from-map': map } }),
    /already exist: .*demo-hero.*demo-howto.* — pass --force/s);
});

test('--aim needs a film that can be aimed', async () => {
  const { map, opts } = setup();
  await assert.rejects(
    filmsCommand({ ...opts, flags: { films: 'hero', 'from-map': map, aim: 'Settings' } }),
    /--aim re-targets spotlight or howto — add one of them to --films/);
});

test('--aim re-targets spotlight', async () => {
  const { map, written, opts } = setup();
  await filmsCommand({ ...opts, flags: { films: 'spotlight', 'from-map': map, aim: 'Profile' } });
  assert.deepEqual(written[0].out.screens.map((x) => x.name), ['Home', 'Profile']);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test core/films-command.test.mjs`
Expected: FAIL. `Cannot find module '…/core/films-command.mjs'`.

- [ ] **Step 3: Implement `core/films-command.mjs`**

```js
// @ts-check
/**
 * `tour --films`: walk once (or load a saved walk), then cut one film per kind.
 *
 * The walk is the expensive half and the only one that needs the app running,
 * so it happens once and is saved; every film is a cutTour over (a selection
 * of) it. cli.mjs owns writing profiles — injected as `scaffold` — so this
 * stays testable without a filesystem or a browser.
 */

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { walkTour, cutTour, parseRefuse, tourName } from './tour-command.mjs';
import { saveWalk, loadWalk } from './walk-file.mjs';
import { FILMS, filmNames, filmFlags, selectScreens, writesTone } from './films.mjs';

/**
 * A walk that feeds several films goes deeper than one hero video's: the flow
 * forward, payoff controls, every picker sibling, and a budget of its own.
 * Anything the person typed still wins.
 */
export function deeperFlags(flags = {}) {
  return {
    ...flags,
    ...(flags['no-deep'] ? {} : { deep: true }),
    'explore-all-cards': flags['explore-all-cards'] ?? true,
    'max-screens': flags['max-screens'] ?? 40,
    'all-siblings': true,
  };
}

/**
 * @param {object} opts
 * @param {Record<string, any>} opts.flags
 * @param {(m: string) => void} [opts.log]
 * @param {object} [opts.learnedOpts]
 * @param {(app: string, film: string) => string} opts.dirFor
 * @param {(app: string) => string} opts.mapPath
 * @param {(out: any, film: string, dir: string) => string|Promise<string>} opts.scaffold
 */
export async function filmsCommand(opts) {
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const flags = opts.flags || {};
  const names = filmNames(flags.films);

  // Refused before anything runs — every one of these would otherwise be found
  // out after a walk that takes minutes.
  if (flags.aim && !names.some((n) => FILMS[n].select !== 'all')) {
    throw new Error('--aim re-targets spotlight or howto — add one of them to --films');
  }
  if (flags.tone && !writesTone(flags.writer)) {
    throw new Error(`tour: --tone ${flags.tone} needs a model to write in it — add --writer cloud `
      + '(with COFISAMPLE_LLM_URL / --llm-url, or an API key), or drop --tone');
  }
  const doc = flags['from-map'] ? loadWalk(resolve(String(flags['from-map'])), { driver: flags.driver }) : null;
  const app = flags.name || doc?.app || tourName(flags);
  if (!flags.force) {
    const clash = names.map((n) => opts.dirFor(app, n)).filter((d) => existsSync(join(d, 'profile.mjs')));
    if (clash.length) {
      throw new Error(`tour --films: these profiles already exist: ${clash.join(', ')} — pass --force to re-cut `
        + '(hand-edited dialogue is kept), or choose another --name');
    }
  }

  let walk;
  if (doc) {
    walk = { name: app, kind: doc.kind, refuse: parseRefuse(flags), ...doc.walk };
    log(`▸ cutting from ${flags['from-map']} — ${walk.screens.length} screen(s), walked ${doc.exploredAt}`);
  } else {
    walk = await walkTour({ flags: deeperFlags(flags), log, learnedOpts: opts.learnedOpts });
    const path = opts.mapPath(walk.name);
    saveWalk(path, walk, {
      app: walk.name, url: flags.url ?? null,
      driver: flags.driver && flags.driver !== 'auto' ? String(flags.driver) : 'cdp',
      kind: walk.kind, exploredAt: new Date().toISOString(),
    });
    log(`✓ wrote ${path}`);
  }

  /** @type {Array<{ film: string, dir: string } | { film: string, skipped: string }>} */
  const results = [];
  for (const film of names) {
    const aim = FILMS[film].select === 'all' ? null : (flags.aim || null);
    const picked = selectScreens(film, walk.screens, aim);
    if ('refused' in picked) {
      log(`  · ${film}: skipped — ${picked.refused}`);
      results.push({ film, skipped: picked.refused });
      continue;
    }
    const { flags: cutFlags, notes } = filmFlags(film, flags);
    log(`▸ ${film}: ${picked.screens.length} screen(s)`);
    const out = await cutTour({ ...walk, screens: picked.screens }, { flags: cutFlags, log, learnedOpts: opts.learnedOpts });
    out.notes.push(...notes);
    const dir = await opts.scaffold(out, film, opts.dirFor(walk.name, film));
    results.push({ film, dir });
  }
  return { name: walk.name, results };
}
```

- [ ] **Step 4: Declare the flags.** In `core/flags.mjs`, inside `tour: { … flags: { … } }`, add after the `force:` line:

```js
      films: { arg: 'A,B', doc: 'cut several films from one walk: hero, walkthrough, pitch, social, spotlight, howto, or all' },
      'from-map': { arg: 'FILE', doc: 'cut --films from a saved walk (profiles/<app>.map.json) without the app running' },
      aim: { arg: 'SCREEN', doc: 'with --films spotlight/howto: the screen to aim at (default: the busiest / longest route)' },
```

- [ ] **Step 5: Wire `cli.mjs`.**
  - Add imports at the top, beside the existing ones:
    ```js
    import { filmsCommand } from './core/films-command.mjs';
    import { loadGenerated, recordGenerated, keepHandEdits } from './core/script/generated.mjs';
    ```
    `saveGenerated` and `markAllGenerated` are already imported from there; merge these names into that existing import line.
  - Replace the `if (command === 'tour') { … }` block with:

```js
  if (command === 'tour') {
    // The profile one tour or one film is written to. Shared so a film is
    // exactly the profile a plain tour would write — driver block, generated
    // dialogue hashes, analysis.md, registration — plus, when re-cutting over
    // an existing film, the person's dialogue edits kept and beats.json.bak.
    const scaffoldTour = (out, dir, profileName, { keepEdits = false } = {}) => {
      let beats = out.beats;
      let generated = markAllGenerated(out.beats);
      const beatsPath = join(dir, 'beats.json');
      if (keepEdits && existsSync(beatsPath)) {
        const raw = readFileSync(beatsPath, 'utf8');
        writeFileSync(`${beatsPath}.bak`, raw);
        const parsed = JSON.parse(raw);
        const before = Array.isArray(parsed) ? parsed : (parsed.beats || []);
        const prev = loadGenerated(dir);
        const kept = keepHandEdits(before, out.beats, prev);
        beats = kept.beats;
        generated = recordGenerated(prev || {}, before, beats);
        for (const k of kept.kept) log(`  · kept your edit: ${k}`);
      }
      const scaffolded = scaffoldProfile({
        dir,
        name: profileName,
        title: out.title,
        probe: out.screens[0].probe,
        proposal: { beats, notes: out.notes },
        pacing: out.pacing,
        themeTokens: flags['theme-tokens'] || null,
        force: !!flags.force,
        log,
        kind: flags['third-party'] ? 'third-party' : 'own-app',
        driver: driverSpec(
          resolveDriver(flags.driver, { bundleId: flags['bundle-id'], pid: flags.pid, port: flags['bridge-port'] }),
          flags,
          { port: flags['bridge-port'] }),
      });
      saveGenerated(scaffolded.dir, generated);
      if (out.dialogueLines?.length) {
        rememberDialogue(out.name, out.dialogueLines, { digest: out.dialogueDigest });
      }
      // The written read, beside the video it describes. Never fatal: the
      // profile and beats are the primary artifacts — but loud, because a
      // silent absence reads as "this site had nothing to say".
      try {
        const analysisPath = join(scaffolded.dir, 'dist', 'analysis.md');
        mkdirSync(dirname(analysisPath), { recursive: true });
        writeFileSync(analysisPath, out.analysis);
        log(`✓ wrote ${analysisPath}`);
      } catch (err) {
        log(`  ⚠ could not write the analysis: ${err.message}`);
      }
      const entry = addApp(scaffolded.dir, profileName);
      log(`✓ registered "${entry.name}" — ${entry.dir}`);
      return scaffolded.dir;
    };

    if (flags.films) {
      const base = flags.dir ? resolve(flags.dir) : join(HERE, 'profiles');
      const res = await filmsCommand({
        flags, log,
        dirFor: (app, film) => join(base, `${app}-${film}`),
        mapPath: (app) => join(base, `${app}.map.json`),
        scaffold: (out, film, dir) => scaffoldTour(out, dir, `${out.name}-${film}`, { keepEdits: !!flags.force }),
      });
      log('');
      for (const r of res.results) {
        log('dir' in r ? `  ✓ ${r.film}: cofisample build --profile ${r.dir}` : `  · ${r.film}: skipped — ${r.skipped}`);
      }
      return;
    }

    const out = await tourCommand({ flags, log });
    const dir = resolve(flags.dir || join(HERE, 'profiles', out.name));
    const made = scaffoldTour(out, dir, out.name);
    log('');
    log('  next:');
    log(`    cofisample doctor --profile ${made}`);
    log(`    cofisample build  --profile ${made}`);
    return;
  }
```

Plain `tour` must still print exactly what it printed before, in the same order: the `next:` lines come after registration. Step 7 checks this.

- [ ] **Step 6: Register `@ts-check`.** Add `'films-command.mjs',` to `OPTED_IN` in `core/collectors.test.mjs`, after `'films.mjs',`.

- [ ] **Step 7: Run every check**

Run:
```bash
node --test core/films-command.test.mjs core/collectors.test.mjs && npm test 2>&1 | grep -E '^ℹ (pass|fail)' && npm run typecheck
T=/tmp/films-t6; rm -rf $T
# `before` = the previous commit's cli.mjs and flags.mjs. The new, untracked
# films-command.mjs can stay: nothing imports it once cli.mjs is reverted.
git stash push -q -- cli.mjs core/flags.mjs && .claude/skills/run-cofisample/compare-tours.sh $T/before; git stash pop -q
.claude/skills/run-cofisample/compare-tours.sh $T/after; diff -r $T/before $T/after && echo IDENTICAL
```
Expected: tests pass, `fail 0`, typecheck silent, then `IDENTICAL`: plain `tour` is unchanged by the `cli.mjs` refactor.

- [ ] **Step 8: Commit**

```bash
git add core/films-command.mjs core/films-command.test.mjs core/flags.mjs cli.mjs core/collectors.test.mjs
git commit -m "tour --films: walk once, cut hero/walkthrough/pitch/social/spotlight/howto; --from-map, --aim

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 7: End to end: a `films` scenario in `run-cofisample`

**Files:**
- Modify: `.claude/skills/run-cofisample/driver.mjs` (a new `films()` function, a `case 'films'`, and a call in `smoke`)
- Modify: `.claude/skills/run-cofisample/SKILL.md` (one line in the commands list)

**Interfaces:**
- Consumes: the `origin` fixture (Task 1); `tour --films`, `--from-map`, `--aim` (Task 6); the driver's existing `hc`, `bg`, `waitFor`, `ok`, `bad`, `log`, `OUT`, `SKILL_DIR`.

- [ ] **Step 1: Write the scenario.** In `driver.mjs`, beside the other port constants, add `const FILMS_PORT = 5183;      // fixtures/origin — see films() below`. Then add this function before the `const [cmd = 'smoke', …]` line:

```js
/**
 * One walk, every film, every film captured.
 *
 * `tour --films all` on fixtures/origin: a link, then clicks, then a tab two
 * screens deep — the shape that broke replay before. Each film is captured for
 * real; a film whose beats cannot be filmed is a red line here, not a broken
 * video someone finds later. Then the saved walk is re-cut with --aim, which
 * needs no browser for the cut itself.
 */
async function films() {
  const url = `http://localhost:${FILMS_PORT}/origin/index.html`;
  if (!await waitFor(url, 1)) {
    bg('python3', ['-m', 'http.server', String(FILMS_PORT),
      '--directory', join(SKILL_DIR, 'fixtures')], 'films-fixture');
    if (!await waitFor(url)) { bad(`films fixture never answered on :${FILMS_PORT}`); return false; }
  }
  ok(`films fixture on :${FILMS_PORT}`);

  const base = join(OUT, 'films');
  rmSync(base, { recursive: true, force: true });
  const made = hc(['tour', '--url', url, '--name', 'hc-films', '--dir', base,
    '--films', 'all', '--writer', 'heuristic']);
  if (made.code !== 0) { bad(`tour --films: ${made.out.trim().split('\n').pop()}`); return false; }

  const mapPath = join(base, 'hc-films.map.json');
  existsSync(mapPath) ? ok('the walk was saved') : bad(`no saved walk at ${mapPath}`);

  for (const film of ['hero', 'walkthrough', 'pitch', 'social', 'spotlight', 'howto']) {
    const dir = join(base, `hc-films-${film}`);
    if (!existsSync(join(dir, 'beats.json'))) { bad(`${film}: no profile written`); continue; }
    const cap = hc(['capture', '--profile', dir]);
    let failures = [];
    try {
      failures = JSON.parse(readFileSync(join(dir, 'work', 'timeline.json'), 'utf8')).failures || [];
    } catch (err) { failures = [`no timeline (${err.message})`]; }
    cap.code === 0 && failures.length === 0
      ? ok(`${film}: captured, no failed beats`)
      : bad(`${film}: capture exit ${cap.code}, ${failures.length} failed — ${JSON.stringify(failures[0]).slice(0, 160)}`);
  }

  const recut = hc(['tour', '--from-map', mapPath, '--name', 'hc-films', '--dir', base,
    '--films', 'spotlight', '--aim', 'History', '--force', '--writer', 'heuristic']);
  recut.code === 0 && existsSync(join(base, 'hc-films-spotlight', 'beats.json.bak'))
    ? ok('--from-map --aim re-cut spotlight, previous beats kept as .bak')
    : bad(`re-cut: ${recut.out.trim().split('\n').pop()}`);
  return failed === 0;
}
```

Add `case 'films': await films(); break;` to the command switch, and `await films();` to the `smoke` case after `await csp();`. Check that `existsSync`, `readFileSync` and `rmSync` are imported at the top of `driver.mjs` from `node:fs`; add any that are missing to that import.

- [ ] **Step 2: Document it.** In `.claude/skills/run-cofisample/SKILL.md`, in the command list that has `driver.mjs nav`, add:
```
node .claude/skills/run-cofisample/driver.mjs films       # one walk → all six films, each captured; re-cut with --aim
```

- [ ] **Step 3: Run it**

Run: `node .claude/skills/run-cofisample/driver.mjs films`
Expected: ends with `OK`. Each of the six films reports "captured, no failed beats" (or, if a film is legitimately skipped for this fixture, the run log names why and `bad()` reports "no profile written"; investigate before accepting). The re-cut line passes.

- [ ] **Step 4: Run the rest of the scenarios**

Run: `for s in nav controls thirdparty; do node .claude/skills/run-cofisample/driver.mjs $s 2>&1 | tail -1; done`
Expected: `OK` three times.

- [ ] **Step 5: Commit**

```bash
git add .claude/skills/run-cofisample/driver.mjs .claude/skills/run-cofisample/SKILL.md
git commit -m "run-cofisample: films scenario — one walk, six films captured, re-cut with --aim

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Self-review against the spec

| Spec section | Task |
|---|---|
| §1 the map is the walk, saved; `version`, app, url, driver, kind, exploredAt | 3 (file), 6 (written by `--films`) |
| §1 `from` on deeper screens | 5 |
| §2 deeper defaults (`deep`, `explore-all-cards`, `max-screens 40`), every picker sibling | 6 (`deeperFlags`), 5 (`allSiblings`) |
| §3 walk/cut split, plain `tour` verified unchanged | 2 (+ comparison in 2, 5, 6) |
| §4 presets, spotlight/howto selectors and default aims, named skips, tone needs a model writer | 4, 6 |
| §5 `--films`, `--from-map`, `--aim`, `.bak` + hand edits kept on re-cut, registration as `<app>-<film>` | 6 |
| Safety: refusals untouched; replay routes; `--from-map` version/driver refusals | 5 (no policy change), 3 |
| Testing: unit, before/after comparison, `films` scenario, fixtures committed | 1–7 |
| Prerequisite: `--tone` work committed first | 0 |

Deviation, stated in Task 4: walkthrough and howto don't set `maxHold`, because with no `target` it has no effect.
