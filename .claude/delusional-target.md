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


## Dead-code candidates (evidence needed before any cut)
- `.cursor/skills/run-cofisample/driver.mjs` (953 LOC) vs `.claude/` copy (1033 LOC): diverged older
  copy, no references to `.cursor` in code. It is the user's Cursor IDE config, so **ask before deleting**.
- No `knip`/`ts-prune` installed. Plan: write a static import scan over `ui/ compute/ data/ scripts/ cli.mjs`
  plus `package.json` `exports`, `bin`, and string-name lookups (action registries, provider registries).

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
