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
- Registry torn read: writer looping `addApp` over an 84-app registry while a reader loops `loadRegistry`
  (HOME=throwaway, 4s). Non-atomic `save` (HEAD): 14,953 torn reads / ~107k. Atomic tmp+rename: 0. An earlier
  probe with a tiny registry showed 0 and was WRONG to conclude the fix was unneeded; size matters.
  Lost updates (8 concurrent `addApp`, 2/8 kept) happen with both and are separate.
- Orphaned players: after any smoke, `ps -axo command= | grep -c '[u]i/player/serve.mjs'` must be 0 and
  `lsof -nP -iTCP:4173-4185 -sTCP:LISTEN` empty. `cli.mjs serve` runs serve.mjs via spawnSync, so killing the
  wrapper orphaned it (one per run, PPID 1); each orphan pushed the next player up one port until the 8th took
  :4180 and `ui` hit the player server ("app picker is empty", 3 of 3 runs). Fixed by spawning serve.mjs directly
  with an explicit port. The earlier attribution of this failure to torn registry reads was WRONG; both were real
  and separate. After the fix: 3 green smokes, 0 orphans each.
- Flakiness: repeat `smoke` 3x and check the orphan count; a green run that leaves a server behind is not clean.

## Untouchable
`compute/plan/refusals.mjs`, `ui/cli/flags.mjs`, the `OPTIONS` allowlist in `ui/server/server-run.mjs`,
stage drift guards, directory layout. Uncommitted user work: `render.sh`, `manifest.test.mjs`,
`profiles/localhost/{beats.json,profile.mjs}`.
