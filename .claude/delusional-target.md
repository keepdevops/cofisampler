# Delusional target: cofisample (herocap)

Created 2026-12-15 on branch `films-agent`. Per-app state lives here, not in the skill.

## Goal
- **Speed: 10x on the edit-and-check loop** (the smoke command), not the full build.
  The full build is bound by Chromium recording, ffmpeg encode and TTS (hardware/vendor
  bound). It is reported as measured, with no Nx claim.
- **Code: dead code and duplicates only.** No feature removal without the user's per-feature yes.

## Invariant (one sentence)
`npm test` and `npm run typecheck` are green, and `node .claude/skills/run-cofisample/driver.mjs smoke` exits 0.

## Untouchable (do not move, rename, or loosen)
- Directory layout: `ui/`, `compute/`, `data/`, `scripts/`, `profiles/`
- `compute/plan/refusals.mjs` (the one refusal list)
- `ui/cli/flags.mjs` and the `OPTIONS` allowlist in `ui/server/server-run.mjs` (security boundaries)
- Stage-handoff drift guards (`render.sh`, `narrate.mjs`, `app-summary.mjs`)
- Logging and error handling (no silent failures)
- Uncommitted user work at start: `compute/pipeline/render.sh`, `data/manifest.test.mjs`,
  `profiles/localhost/{beats.json,profile.mjs}`. Do not touch or commit these.

## Gates (in order; stop at first failure)
1. `npm run typecheck`
2. `npm test`
3. `node .claude/skills/run-cofisample/driver.mjs smoke`

## Rules in force
- Every deletion: its own commit, with evidence (no importer, no test, no entry point,
  no dynamic lookup by string name, not in `package.json` `exports`).
- Commit only when asked (project CLAUDE.md). Until then, stage nothing and keep each cut
  as a separate, revertable working-tree change. No pull requests.
- Repo convention: files 250-300 LOC; every try/catch logs.

## Baseline (2026-12-15, measured on this machine)
| What | Result |
|---|---|
| Tracked non-test source (`.mjs/.js/.sh/.html/.css`) | 52,615 LOC |
| Tracked tests (`*.test.mjs`) | 27,442 LOC |
| `npm test` | 8.2s wall, 2305 pass, 0 fail (CLAUDE.md still says 1601: stale) |
| `npm run typecheck` | 1.0s |
| `smoke` (full, serial) | 590s wall, exit 0 (documented 60-70s) |

Per-section, run alone (sum 602s): films 313, thirdparty 99, pipeline 63, controls 60, nav 40,
player 12, help 9, ui 4, csp 2.


## Dead-code status (scan: module-level import/string-reference scan + per-export scan, 2026-12-15)
- Done (own commits): `.cursor/` removed, 4 unreferenced scripts removed, `focusedApp`, `queryClaims`, `findApp` removed.
- Left on purpose: `markDeadAir` (public: `package.json` exports `./gaps` + README); ~49 exports used only
  inside their own file (needless `export`, not dead); 165 exports referenced only by tests (suspect, not proven).
- Open: `focusJson` / `focus` command in `native-shim.swift` may have no caller now (unchecked).

## Progress log
- 2026-12-15: bootstrapped. Gates 1-2 verified green. Smoke baseline running.
- 2026-12-15: baseline measured (above). Change 1: `films` captures run concurrently via `hcAsync`
  in `.claude/skills/run-cofisample/driver.mjs`. `films` section 313s -> 100s (3.1x), all six films
  captured with no failed beats. Full `smoke` not yet re-run end to end; the 10x loop target is NOT reached
  (590s -> est. ~380s). Next: overlap thirdparty/controls/nav (separate ports), then see what remains.
- 2026-12-15: Change 2: smoke sections overlap in one process (`section()` + AsyncLocalStorage log buffers,
  `hc` now async, `pipeline` async). `data/registry.mjs` `save` now writes tmp + rename so concurrent tours
  cannot read a torn registry. Full `smoke` 590s -> 100.6s wall (5.9x), exit 0; now bounded by `films` (100s).
  Gates: typecheck ok, npm test 2305/2305. 10x (~59s) NOT reached. Not yet judged by /hostile-judge.
  Known pre-existing leak: films/agent-films profiles (hc-films-*, hc-af-*) are never removed from the
  user's app picker by `stopAll`.
- 2026-12-15: /hostile-judge run. Reverted the `data/registry.mjs` atomic-save change: untested (mutant
  survived 2305 tests) and torn reads were not reproducible. Concurrent `addApp` loses updates (2/8 kept) in
  original code too; smoke does not depend on registrations. Smoke 3 runs green at ~100s.
- 2026-12-15: Dead code removed, each in its own commit, typecheck + 2305 tests green before each:
  `6a29e4f` focusedApp (-5), `16950ce` queryClaims (-5), `01e1e0d` findApp (-4), `9bc8363` .cursor (-2667 tracked
  lines incl. .md, 13 files; 59M ignored out/ also deleted from disk), `a9043e9` four scripts (-266).
  Re-measured with the baseline command: non-test source 52,615 -> 50,744 LOC (-1,871, 3.6%); tests unchanged
  at 27,442. Correction: an earlier message said ~285 lines / 5.6%; that was wrong, 3.6% is the measured figure.
- Where it stands: speed 590s -> ~100s smoke (5.9x; 4 green runs, 10x = ~59s NOT reached, bounded by `films`
  ~100s). Code cut 3.6% by dead code + duplicates only; more needs feature removal (user's call, per feature).
  Not yet re-judged by /hostile-judge after the deletions.
- 2026-12-15: /hostile-judge on the deletions. Deletions held (no references at base, .cursor fixtures
  byte-identical to .claude, skills differ only by frontmatter, driver was the older serial copy). It found the
  smoke red at HEAD ("app picker is empty"), which was NOT the deletions: eleven orphaned preview players
  (`cli.mjs serve` runs serve.mjs via spawnSync, so SIGTERM on the wrapper left it running, PPID 1), one per
  smoke, each sliding the next up a port until the 8th took :4180. Fixed in `5aa944f` (driver spawns serve.mjs
  directly, explicit port). Orphans were mine; stopped by pid.
- 2026-12-15: separate real bug, torn registry reads (14,953/~107k with an 84-app registry), fixed in `5113cbb`
  (tmp + rename, two tests red first). I had reverted this fix earlier on a probe that used a tiny registry;
  that conclusion was wrong. Lost updates under concurrent `addApp` (2/8 kept) are unchanged and not fixed.
  Also wrong earlier: I blamed the picker failure on torn reads; the cause was the orphans.
- 2026-12-15: after both fixes, 3 full smokes: exit 0, ~101s, 0 failed checks, 0 orphans. npm test 2307/2307.
  Speed target unchanged: 590s -> ~101s (5.8x), 10x (~59s) NOT reached, bounded by `films` (~100s).
  Open: `focus` command in native-shim.swift has no JS caller; .gitignore:54 still lists the deleted
  .cursor out/ path; hc-films-*/hc-af-* leak into the app picker.
- 2026-12-15: `films` section 100s -> 49s (`54777f9`): scratch-profile holds x0.25 (floor 0.3s) and walk --settle 0.5
  on the static origin fixture. Planted bad selector still turns it red. Full smoke unchanged (~102s) because
  `thirdparty` (100s) is now the slowest section.
- 2026-12-15: equivalence checked, origin fixture only. Walks at settle 0.5 vs 1.5: identical beat ids, actions and
  selectors (hero narration differs, but also between two 0.5 runs: writer variation). Real-paced capture (settle
  1.5, holds x1, 69s for six films) and scaled capture (30s): both 0 failures on all six. Not covered: a real-paced
  vs scaled comparison on any page other than the static origin one.
- 2026-12-15: settle on moving content. Probe on fixtures/animated.html: 0.5s sees 3 buttons, 1.5s sees 4 (misses
  the 1.8s control), 3s sees 5. A full tour+capture at real pace has 0 failures at 0.5 and 1.5, but plans different
  films (13 vs 15 beats, different order). New `animated` smoke section (`8b450ed`, 69s) asserts the probe sees more
  as settle grows and that a default-settle tour captures cleanly; planted 5s delay turns it red.
- 2026-12-15: preview player takes a free port (`a1f83be`). Cursor (the editor) held :4173, so the smoke read its 404.
  Not caused by my changes; fixed in the driver, not by touching Cursor.
- 2026-12-15: 3 full smokes with nine sections: exit 0, 102-103s, 0 failed checks, 0 leftover servers. npm test
  2307/2307, typecheck clean. Sections: thirdparty 100, demo 76, animated 69, controls 61, films 49, nav 40, help 9,
  csp 1. Speed: 590s -> ~102s (5.8x); 10x (~59s) NOT reached. To reach it every section above ~59s must shrink
  (thirdparty, demo, animated, controls), not just the slowest.
  Open: driver does not clean up its servers when killed by SIGTERM (finally block is skipped), which left 8
  servers after one stuck run; a stuck run reached 1083s on `demo` after a ~25 min tool gap, cause not found
  (machine pause or load, unverified); hc-films-*/hc-af-* still leak into the app picker.
