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
import { FILMS, filmNames, filmFlags, selectScreens } from './films.mjs';
import { resolveWriter } from './script/index.mjs';
import { llmConfigFrom } from './llm/config.mjs';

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
  const toneable = modelWrites(flags, log);
  if (flags.tone && !toneable) {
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
    const { flags: cutFlags, notes } = filmFlags(film, flags, toneable);
    log(`▸ ${film}: ${picked.screens.length} screen(s)`);
    const out = await cutTour({ ...walk, screens: picked.screens }, { flags: cutFlags, log, learnedOpts: opts.learnedOpts });
    out.notes.push(...notes);
    const dir = await opts.scaffold(out, film, opts.dirFor(walk.name, film));
    results.push({ film, dir });
  }
  return { name: walk.name, results };
}
