# Hostile-judge: cofisample (herocap)

Bootstrapped 2026-12-15, scoped to the smoke-overlap change. Extend, don't trust blindly.

## Checkers (a run counts only with its pass marker)
- `npm run typecheck`: `tsc -p tsconfig.json` exits 0, no output.
- `npm test`: ends `ℹ pass N` / `ℹ fail 0` (2305 on 2026-12-15).
- `node .claude/skills/run-cofisample/driver.mjs smoke`: last line `OK`, exit 0 (~100s).

## Rules
- Files 250-300 LOC (driver.mjs is 1063, pre-existing 1033). Every try/catch logs.
- No branch for a named app in `compute/` or `data/`.

## Planted defects (confirmed to fail unless noted)
- Throw at the top of any smoke section: smoke exits 1, `✗ <section>: threw`, other sections finish. CAUGHT.
- Drop `renameSync(tmp, REGISTRY_PATH)` in `data/registry.mjs` `save`: **SURVIVES** all 2305 tests (hole: `save` untested).
  Run mutations with `HOME=$(mktemp -d)`, since the registry lives at `~/.cofisample/registry.json` (the user's real app list).

## Attack probes
- Registry race: 8 concurrent `addApp` processes under a throwaway HOME. Lost updates: 2/8 kept, in both the
  original and the atomic `save`. Torn reads: 0 in both, so the atomic write is unproven by experiment.
- Flakiness: repeat `smoke` 3x; all green at 100s on 2026-12-15.

## Untouchable
`compute/plan/refusals.mjs`, `ui/cli/flags.mjs`, the `OPTIONS` allowlist in `ui/server/server-run.mjs`,
stage drift guards, directory layout. Uncommitted user work: `render.sh`, `manifest.test.mjs`,
`profiles/localhost/{beats.json,profile.mjs}`.
