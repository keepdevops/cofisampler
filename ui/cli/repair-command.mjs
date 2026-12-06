// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * `cofisample capture --repair` — the loop, wired to a real profile on disk.
 *
 * The loop itself (compute/repair/repair-loop.mjs) knows nothing about profiles, files or
 * browsers; this is the thin layer that gives it a capture to run and a place to
 * write what it learned. Kept separate so the rules stay testable without either.
 *
 * **What it learned is written back to beats.json.** That is the whole value
 * over repairing by hand: a re-anchored selector or a discovered conflict costs
 * a recording to find, and if it lived only in this process it would cost one
 * again next run. The previous beats.json is kept as .bak, the same bargain
 * `fit` and `script` make.
 */

import { copyFileSync, existsSync, writeFileSync } from 'node:fs';
import { resolveDriver } from '../../compute/driver/index.mjs';
import { repairLoop } from '../../compute/repair/repair-loop.mjs';
import { proposeRepair } from '../../compute/repair/repair-propose.mjs';
import { BACKUP_SUFFIX } from './script-command.mjs';
import { recall, remember, rotsFrom } from '../../data/learned-cycle.mjs';

/**
 * @param opts { profile, flags, work, log, propose }
 * @returns the loop's result, plus `path` if beats.json was rewritten
 */
export async function repairCommand(opts = {}) {
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const { profile, flags = {}, work } = opts;
  // Same driver every lap. Resolved once, before the first recording, so a
  // machine that cannot drive this app says so in a second rather than after
  // one full capture.
  const driver = resolveDriver(flags.driver || profile.spec.driver?.name, profile.spec.driver || {});

  // What earlier runs of this app anchored where. Two uses, both evidence
  // rather than inference: it disambiguates two controls sharing one name, and
  // a beat that failed on the very selector the store recorded says that
  // ANCHORING STRATEGY has rotted here.
  const known = recall(profile.name, opts.learnedOpts, log);

  const out = await repairLoop({
    beats: profile.spec.beats,
    pacing: profile.spec.pacing || {},
    laps: flags.laps,
    only: flags.only ? String(flags.only).split(',') : null,
    log,
    // A fresh recording of the WHOLE cut, with whatever the beats are now. The
    // profile is cloned rather than mutated so a failed lap cannot leave the
    // caller holding half-repaired beats.
    capture: (beats) => driver.record(
      { ...profile, spec: { ...profile.spec, beats } },
      { url: flags.url, out: work, keepOpen: false, log },
    ),
    // No model by default: a beat carries the name of what it pointed at, and
    // the page offers names too, so the common repair is decidable offline.
    // compute/llm/ is not reached for it — see repair-propose.mjs.
    propose: opts.propose || (async (arg) => proposeRepair({
      ...arg, anchors: known.store.anchors, overwrote: arg.overwrote || [],
    })),
  });

  remember(known.store, {
    // The first lap, against the beats as they were written — see initialFailures.
    // This used to pass `out.beats, out.failures`, which on a converged run is a
    // repaired cut and an empty failure list, so a successful repair taught
    // cofisample nothing at all. Found by repairing a real application.
    rots: rotsFrom(known.store, out.initialBeats, out.initialFailures),
    opts: opts.learnedOpts,
    log,
  });

  if (out.changed === 0) {
    log('  · nothing was repaired, so beats.json is untouched');
    return { ...out, path: null };
  }

  const backup = `${profile.beatsPath}${BACKUP_SUFFIX}`;
  if (existsSync(profile.beatsPath)) copyFileSync(profile.beatsPath, backup);
  writeFileSync(profile.beatsPath,
    `${JSON.stringify({ ...profile.spec, beats: out.beats }, null, 2)}\n`);
  log(`✓ wrote ${profile.beatsPath}  (previous kept as ${backup})`);

  return { ...out, path: profile.beatsPath };
}
