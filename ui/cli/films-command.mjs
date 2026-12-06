// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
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
import { saveWalk, loadWalk } from '../../data/walk-file.mjs';
import { FILMS, filmNames, filmFlags, selectScreens } from '../../compute/films/films.mjs';
import { resolveWriter } from '../../compute/script/index.mjs';
import { llmConfigFrom } from '../../compute/llm/config.mjs';
import { styleFor } from '../../compute/script/tones.mjs';
import { parseTarget } from '../../compute/plan/duration.mjs';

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
 * Whether a model will actually write this run's dialogue. `--writer auto`
 * falls back to the heuristic writer when no model is configured, and
 * composeScript refuses a tone outright then — so this is asked of the
 * resolved writer, the same call composeScript makes, not of the flag's name.
 */
function modelWrites(flags, log) {
  if (!flags.writer) return false;
  try {
    return resolveWriter(flags.writer, { llm: llmConfigFrom(flags) }).name !== 'heuristic';
  } catch (err) {
    // Not fatal here: cutTour meets the same refusal and reports the dialogue
    // as skipped, exactly as plain `tour` does. Said now so it is not a surprise.
    log(`  ⚠ ${/** @type {Error} */ (err).message}`);
    return false;
  }
}

/**
 * @param {object} opts
 * @param {Record<string, any>} opts.flags
 * @param {(m: string) => void} [opts.log]
 * @param {object} [opts.learnedOpts]
 * @param {(app: string, film: string) => string} opts.dirFor
 * @param {(app: string) => string} opts.mapPath
 * @param {(out: any, film: string, dir: string, meta: { kind: string, driver: string|null, refuse: string[] }) => string|Promise<string>} opts.scaffold
 *        `meta` is the WALK's kind, driver and refuse list — a re-cut's
 *        profile must be what was walked, not what this run's flags say.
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
  // The same refusals plain `tour` makes before walking: a misspelt tone, an
  // unreadable target.
  styleFor({}, flags.tone);
  parseTarget(flags.target);
  const toneable = modelWrites(flags, log);
  if (flags.tone && !toneable) {
    throw new Error(`tour: --tone ${flags.tone} needs a model to write in it — add --writer cloud `
      + '(with COFISAMPLE_LLM_URL / --llm-url, or an API key), or drop --tone');
  }
  const mapFile = flags['from-map'] ? resolve(String(flags['from-map'])) : null;
  const doc = mapFile ? loadWalk(mapFile, { driver: flags.driver }) : null;
  if (doc && flags['third-party'] && doc.kind !== 'third-party') {
    throw new Error(`--from-map: ${mapFile} was walked as ${doc.kind} — drop --third-party, or walk again with it`);
  }
  // A typed --aim that matches nothing is a mistake, not an empty film: say so
  // before cutting anything, while the walk is already in hand.
  if (doc && flags.aim) {
    for (const n of names) {
      if (FILMS[n].select === 'all') continue;
      const picked = selectScreens(n, doc.walk.screens, flags.aim);
      if ('refused' in picked) throw new Error(`--aim: ${picked.refused}`);
    }
  }
  const app = flags.name || doc?.app || tourName(flags);
  if (!flags.force) {
    // profile.mjs OR beats.json: scaffoldProfile refuses on either, and finding
    // that out after a walk costs minutes.
    const clash = names.map((n) => opts.dirFor(app, n))
      .filter((d) => existsSync(join(d, 'profile.mjs')) || existsSync(join(d, 'beats.json')));
    if (clash.length) {
      throw new Error(`tour --films: these profiles already exist: ${clash.join(', ')} — pass --force to re-cut `
        + '(hand-edited dialogue is kept), or choose another --name');
    }
  }

  let walk;
  let mapPath;
  let driver;
  if (doc) {
    // The walk's refusals AND this run's — a re-cut may hold back more, never less.
    const refuse = [...new Set([...(doc.walk.refuse || []), ...parseRefuse(flags)])];
    walk = { ...doc.walk, name: app, kind: doc.kind, refuse };
    mapPath = mapFile;
    driver = doc.driver;
    log(`▸ cutting from ${flags['from-map']} — ${walk.screens.length} screen(s), walked ${doc.exploredAt}`);
  } else {
    walk = await walkTour({ flags: deeperFlags(flags), log, learnedOpts: opts.learnedOpts });
    mapPath = opts.mapPath(walk.name);
    driver = flags.driver && flags.driver !== 'auto' ? String(flags.driver) : null;
    saveWalk(mapPath, walk, {
      app: walk.name, url: flags.url ?? null, driver: driver || 'cdp',
      kind: walk.kind, exploredAt: new Date().toISOString(),
    });
    log(`✓ wrote ${mapPath}`);
  }
  const meta = { kind: walk.kind, driver, refuse: walk.refuse };

  /** @type {Array<{ film: string, dir: string } | { film: string, skipped: string } | { film: string, failed: string }>} */
  const results = [];
  for (const film of names) {
    const aim = FILMS[film].select === 'all' ? null : (flags.aim || null);
    const picked = selectScreens(film, walk.screens, aim);
    if ('refused' in picked) {
      // A film the walk cannot fill is a fact about the app; a typed --aim
      // that matched nothing is the person's mistake, and fails the run.
      if (aim) {
        log(`  ✗ ${film}: failed — --aim: ${picked.refused}`);
        results.push({ film, failed: `--aim: ${picked.refused}` });
      } else {
        log(`  · ${film}: skipped — ${picked.refused}`);
        results.push({ film, skipped: picked.refused });
      }
      continue;
    }
    const { flags: cutFlags, notes } = filmFlags(film, flags, toneable);
    log(`▸ ${film}: ${picked.screens.length} screen(s)`);
    try {
      const out = await cutTour({ ...walk, screens: picked.screens }, { flags: cutFlags, log, learnedOpts: opts.learnedOpts });
      out.notes.push(...notes);
      const dir = await opts.scaffold(out, film, opts.dirFor(walk.name, film), meta);
      results.push({ film, dir });
    } catch (err) {
      // One film failing must not lose the others — the walk is saved, so
      // this one can be re-cut alone, without walking again.
      const msg = String(/** @type {Error} */ (err).message || err).split('\n')[0];
      log(`  ✗ ${film}: failed — ${msg}. Re-cut it without walking again: `
        + `cofisample tour --from-map ${mapPath} --films ${film} --force`);
      results.push({ film, failed: msg });
    }
  }
  return { name: walk.name, results };
}
