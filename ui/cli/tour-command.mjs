// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * `cofisample tour` and `cofisample fit` — the two length-aware commands.
 *
 *   cofisample tour --url http://localhost:3000 --target 1:00
 *   cofisample fit  --profile . --target 30
 *
 * `tour` walks the application, plans a video across every screen it found,
 * fits that to the length you asked for, writes the dialogue to the per-beat
 * word budget the fit produced, and scaffolds a runnable profile.
 *
 * `fit` re-lengths a profile you already have. That is the "give me a
 * thirty-second version of this" case, and it is deliberately a separate
 * command: it must not need the app running, so you can re-cut on a train.
 *
 * The order inside `tour` matters and is the whole design:
 *
 *     explore → plan → FIT → write dialogue
 *
 * Fitting before writing is what makes the length reach the words. Fit
 * afterwards and you have a 30-second video carrying narration written for two
 * minutes, which narrate.mjs can only paper over by speeding every line up.
 */

import { styleFor } from '../../compute/script/tones.mjs';
import { copyFileSync, existsSync, writeFileSync } from 'node:fs';
import { exploreApp, DEFAULT_MAX_SCREENS } from '../../compute/explore/explore.mjs';
import { DRIVER_NAMES, driverNamed } from '../../compute/driver/index.mjs';
import { planTour } from '../../compute/plan/plan.mjs';
import { analysisMarkdown } from '../../compute/explore/analysis.mjs';
import { recall, remember } from '../../data/learned-cycle.mjs';
import { fromNavigation, rememberCapabilities } from '../../data/capability.mjs';
import { rottenStrategies } from '../../data/learned-records.mjs';
import { index as indexKnowledge } from '../../data/knowledge/retrieve.mjs';
import { recordsFrom } from '../../data/knowledge/records.mjs';
import { fitToTarget, resolveExclusions } from '../../compute/plan/fit.mjs';
import { budgets, tightLines } from '../../compute/plan/word-budget.mjs';
import { estimate, parseTarget, clock, screensForTarget } from '../../compute/plan/duration.mjs';
import { composeScript } from './script-command.mjs';
import { BACKUP_SUFFIX } from './script-command.mjs';
import { llmConfigFrom, llmEngineFrom } from '../../compute/llm/config.mjs';

/**
 * How far a tour walks, derived from --target unless the operator typed a budget.
 *
 * Fit cannot invent selectors. A long target with a short walk only stretches
 * holds, which is linger. So the target owns max-screens and turns on `deep`
 * (follow the flow) unless --no-deep.
 */
export function walkBudget(flags = {}) {
  const target = parseTarget(flags.target);
  const typed = flags['max-screens'] != null && flags['max-screens'] !== '';
  const maxScreens = typed
    ? Number(flags['max-screens'])
    : (screensForTarget(target) ?? DEFAULT_MAX_SCREENS);
  const deep = flags['no-deep']
    ? false
    : (flags.deep === false ? false : true);
  return { maxScreens, deep };
}

/**
 * Which kind of app this tour is walking: 'browser' or 'native'.
 *
 * `exploreApp` needs a Chromium and identifies screens by URL. A native app has
 * neither, and sending one down that path films a browser showing the bridge's
 * JSON — a real video of the wrong thing, reported as a success.
 *
 * Looked up by NAME rather than inferred from the URL: a bridge port looks
 * like any other localhost URL, and guessing wrong here is exactly the silent
 * failure above.
 */
export function walkKindFor(flags = {}) {
  const want = flags.driver && flags.driver !== 'auto' ? String(flags.driver) : 'cdp';
  const chosen = driverNamed(want);
  if (!chosen) {
    throw new Error(`tour: unknown driver "${want}". One of: ${DRIVER_NAMES.join(', ')}`);
  }
  return chosen.kind;
}

/**
 * What this tour's profile is called: --name, else the URL's host.
 *
 * --url is optional on purpose (a native app has none), so a bare
 * `new URL(flags.url)` threw "Invalid URL" — naming neither the flag nor the
 * command — for every native tour that forgot --name. Same guard `init` has.
 */
export function tourName(flags = {}) {
  if (flags.name) return flags.name;
  if (!flags.url) {
    const kind = walkKindFor(flags);
    if (kind === 'native') {
      throw new Error(`tour: --name is required for the ${flags.driver} driver — it has no URL to take one from`);
    }
    throw new Error('tour: --url is required for the browser driver');
  }
  let host;
  try {
    host = new URL(flags.url).hostname;
  } catch (err) {
    throw new Error(`tour: --url "${flags.url}" is not a URL (${err.message})`, { cause: err });
  }
  return host.replace(/[^a-z0-9]+/gi, '-');
}

/**
 * Flags a recut / `agent --profile` needs that the web UI does not send.
 *
 * Re-cut posts --profile and --target. Capture already reads `spec.driver`;
 * the agent used to copy only `video.url`, so walkKindFor defaulted to cdp
 * and Chromium opened the bridge URL. Connection refused, or a JSON dump.
 */
export function walkFlagsFromProfile(flags = {}, spec = {}) {
  const driver = spec.driver || {};
  const next = { ...flags };
  if (!next.url && spec.video?.url) next.url = spec.video.url;
  if (!next.driver && driver.name) next.driver = driver.name;
  if (next['bridge-port'] == null && driver.port != null) {
    next['bridge-port'] = Number(driver.port);
  }
  return next;
}

/**
 * Walk the application with whichever explorer its driver calls for.
 *
 * Both return the same { screens, skipped, tail }, which is the contract
 * planTour reads — so everything downstream of here is driver-blind.
 */
async function walkApp(flags, { name, refuse, kind, log, learnedOpts }) {
  // Asked of the driver, never decided by naming one here: a third driver
  // would otherwise mean finding and correctly editing this branch, and missing
  // it is silent. The thunk keeps the shim out of `fit`, which must work with
  // no app running and no swiftc.
  const chosen = driverNamed(flags.driver && flags.driver !== 'auto' ? flags.driver : 'cdp');
  // A browser tour with no URL has nothing to visit. Refused here rather than
  // by a `required` flag, because a native app legitimately has no URL at all —
  // the same relaxation `probe` and `init` took when the first native driver
  // landed.
  if (!chosen?.surface && !flags.url) {
    throw new Error('tour: --url is required for the browser driver');
  }
  // What earlier tours of this app found out — ONE cycle, above the drivers.
  // It used to live inside each native surface and not at all on the browser
  // path, so a web tour started blind every time. Learned labels join the
  // operator's own --refuse rather than going anywhere new: refusals.mjs owns
  // the list, and mayOperate cannot tell a learned label from a typed one.
  const known = recall(name, learnedOpts, log);
  const refuseAll = [...(refuse || []), ...known.refuse];
  const knowledge = indexKnowledge(recordsFrom(known.store));

  const out = chosen?.surface
    ? await walkNative(chosen, flags, { name, refuse: refuseAll, log })
    : await walkBrowser(flags, {
      refuse: refuseAll,
      kind,
      log,
      // Which anchoring strategies have broken in THIS app, so the probe
      // prefers one that has not — evidence over the shape-based prior.
      rotted: rottenStrategies(known.store),
      // And the whole store, searchable, for the navigator's prompt.
      knowledge,
    });

  remember(known.store, {
    lessons: out.lessons || [],
    screens: out.screens || [],
    alreadyKnown: known.refuse,
    opts: learnedOpts,
    log,
  });
  // What the walk found the app can do, beside what it learned about controls.
  // Screen 0 is the front door: nothing was pressed to reach it.
  const run = new Date().toISOString();
  // Logged, not thrown, matching remember() above: a store that cannot take a
  // record must not cost a tour that already walked the app.
  try {
    rememberCapabilities(name, (out.screens || []).slice(1).map((s) => fromNavigation(s, run)), learnedOpts || {});
  } catch (err) {
    log(`  ⚠ could not remember capabilities in the learned store: ${err.message}`);
  }
  return out;
}

/** The native explorers, which find the app rather than a URL. */
async function walkNative(chosen, flags, { name, refuse, log }) {
  const { exploreLive } = await chosen.surface();
  const budget = walkBudget(flags);
  return exploreLive({
    url: flags.url,
    port: flags['bridge-port'] || flags.port,
    pid: flags.pid,
    config: {
      bundleId: flags['bundle-id'],
      pid: flags.pid,
      port: flags['bridge-port'] || flags.port,
    },
    maxScreens: budget.maxScreens,
    maxDepth: flags.depth == null ? undefined : Number(flags.depth),
    name,
    refuse,
    log,
  });
}

/** The Chromium explorer. */
function walkBrowser(flags, { refuse, kind, log, rotted, knowledge }) {
  const budget = walkBudget(flags);
  return exploreApp(flags.url, {
    rotted,
    knowledge,
    maxScreens: budget.maxScreens,
    settleMs: flags.settle == null ? undefined : Math.round(Number(flags.settle) * 1000),
    storageState: flags['storage-state'],
    // Button grids are navigation by default now: plenty of applications have
    // no nav links at all and are driven entirely by cards.
    followButtons: !flags['no-follow-buttons'],
    // The model widens what gets NOTICED; compute/explore/navigate.mjs still decides what
    // may be done, so this does not loosen any of the refusal rules.
    // Filling --llm-url so the *writer* can talk to a local model must not
    // also send every leftover screen to that model. --llm-explore is the
    // switch; --llm / --llm-url only name the engine when that switch is on.
    useLLM: !!flags['llm-explore'],
    deep: budget.deep,
    // Off by default: the default walk already visits every card/option
    // sibling, but stops short of following a payoff verb (Edit, Launch, ...)
    // as if it were a destination — those are work ON a screen, pressed by the
    // press planner, not corridors. This opts into following them too, for a
    // full inventory of the app rather than one hero-video path through it.
    exploreAllCards: !!flags['explore-all-cards'],
    // Set by `tour --films` (not a user flag): visit every picker sibling.
    allSiblings: !!flags['all-siblings'],
    // Go and read the app's own Help or Docs page for prose about the product.
    // Costs one page load before anything is filmed, so it is asked for.
    readHelp: !!flags['read-help'],
    refuse,
    kind,
    route: flags.path ? String(flags.path).split(',').map((x) => x.trim()).filter(Boolean) : [],
    routeOnly: !!flags['path-only'],
    llm: llmEngineFrom(flags),
    llmConfig: llmConfigFrom(flags),
    log,
  });
}

/** Report a fit the way a person checks one: what it was, what it is now. */
function reportFit(out, log) {
  log(`▸ ${clock(out.before)} → ${clock(out.after)}  (asked for ${clock(out.target)})`);
  for (const n of out.notes) log(`  · ${n}`);
}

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

  const home0 = screens[0].digest || {};
  const productTitle = home0.brand
    || String(home0.title || '').split(/\s+[|·—–-]\s+/).map((x) => x.trim())
      .filter(Boolean).sort((a, b) => a.length - b.length)[0]
    || name;

  const planned = planTour({
    screens, name, tail, title: productTitle,
    knowledge: indexKnowledge(recordsFrom(recall(name, opts.learnedOpts || {}, () => {}).store)),
    // Pressing is the demonstration; --no-press opts out.
    press: !flags['no-press'],
    refuse,
    kind,
    // What the walk found out about individual controls. The tour has always
    // recorded this and the planner has never seen it, so a control the tour
    // pressed and watched do nothing was still chosen as the screen's press —
    // a beat that can only fail verification and film as a broken take.
    lessons: lessons || [],
    graph: flags.graph || null,
  });
  const pacing = {
    settle: 0.45, captionFade: 0.35, typeDelay: 45,
    // Longer holds, more words a beat: what a sales pitch needs. fit refuses
    // a value out of range (holdCeiling) rather than quietly clamping it.
    ...(flags['max-hold'] !== undefined ? { maxHold: Number(flags['max-hold']) } : {}),
  };

  let beats = planned.beats;
  const notes = [...planned.notes];
  // How much of the plan did not survive. Reported rather than only logged
  // because `agent` scores a lap on it: a cut that had to drop four beats to
  // reach the target is a lap that found more app than the video has room for,
  // and only the caller can decide what to do about that.
  let dropped = 0;

  if (target !== null) {
    const fitted = fitToTarget({ beats, pacing, target, log });
    beats = fitted.beats;
    notes.push(...fitted.notes);
    dropped = fitted.dropped.length;
    reportFit(fitted, log);
  } else {
    // No target, so nothing is fitted — but a pair that cannot coexist is
    // broken at any length, and this is the common path: most tours are run
    // without --target. Leaving it to fit would mean the default tour is the
    // one that films a beat which can only fail.
    const conflicts = resolveExclusions(beats, pacing);
    beats = conflicts.beats;
    notes.push(...conflicts.notes);
    dropped = conflicts.dropped.length;
    for (const n of conflicts.notes) log(`  · ${n}`);
    log(`▸ ${clock(estimate(beats, pacing).seconds)} of video across ${screens.length} screen(s)`);
    log('  · no --target given, so nothing was cut or stretched');
  }

  // Dialogue LAST, and to the budgets the fit produced.
  let dialogueLines = null;
  let dialogueDigest = null;
  if (flags.writer) {
    try {
      const written = await composeScript({
        probe: screens[0].probe,
        beats,
        name,
        writer: flags.writer,
        llm: llmConfigFrom(flags),
        engine: llmEngineFrom(flags),
        budgets: budgets(beats, pacing),
        digests: Object.fromEntries(screens.map((s) => [s.name, s.digest])),
        appHelp: help?.text || null,
        profileName: name,
        style,
        tone: flags.tone,
        log,
      });
      beats = written.beats;
      notes.push(...written.notes);
      dialogueLines = written.dialogueLines || null;
      dialogueDigest = written.digest || null;
    } catch (err) {
      const msg = String(err.message || err).split('\n')[0];
      log(`  · dialogue skipped — ${msg}`);
      notes.push(`dialogue skipped — ${msg}`);
    }
  } else {
    notes.push('no dialogue written — pass --writer auto, or run cofisample script later');
  }

  // What the video should call this product on its title card — the app's own
  // name, taken from the same evidence the dialogue is written from.
  return {
    beats, notes, screens, pacing, name, title: productTitle, dropped,
    seconds: estimate(beats, pacing).seconds,
    dialogueLines,
    dialogueDigest,
    // The written read of the site, from data the walk already collected and
    // the planner discards. Returned rather than written here for the same
    // reason the profile is: cli.mjs owns the filesystem, and this stays
    // testable without one.
    analysis: analysisMarkdown({
      name, url: flags.url, screens, skipped, policy: { refuse, kind },
      capabilities: Object.values(recall(name, opts.learnedOpts || {}, () => {}).store.capabilities || {}),
    }),
  };
}

/**
 * Tour an application and scaffold a profile for the video.
 *
 * @param opts { flags, log, learnedOpts }
 * @returns what cutTour returns
 */
export async function tourCommand(opts = {}) {
  const flags = opts.flags || {};
  // Only `tour --films` reads these. Without it they would be silently ignored
  // — and --from-map would walk the live app it was meant to replace.
  if (flags['from-map'] || flags.aim) {
    throw new Error('tour: --from-map and --aim only work with --films — add --films <list>');
  }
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

/**
 * Re-length a profile that already exists.
 *
 * @param opts { profile, flags, log }
 * @returns { changed, before, after, path }
 * @throws if no target was given — `fit` with nothing to fit to is a typo, and
 *         quietly doing nothing would hide it.
 */
export async function fitCommand(opts = {}) {
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const { profile, flags = {} } = opts;
  if (!profile) throw new Error('fit: no profile given');

  const target = parseTarget(flags.target);
  if (target === null) {
    throw new Error('fit: how long? Pass --target, e.g. --target 30 or --target 1:30');
  }

  const pacing = profile.spec.pacing || {};
  const out = fitToTarget({ beats: profile.spec.beats, pacing, target, log });
  reportFit(out, log);

  for (const b of out.beats) {
    const was = profile.spec.beats.find((x) => x.id === b.id);
    if (was && was.hold !== b.hold) {
      log(`  ${String(b.id).padEnd(12)} hold ${was.hold}s → ${b.hold}s`);
    }
  }

  // A shorter cut gives every line less room. Saying which lines no longer fit
  // is the difference between a re-cut that works and one that gets silently
  // sped up to 1.35x at narrate time.
  const tight = tightLines(out.beats, pacing);
  if (tight.length > 0) {
    log(`  ⚠ ${tight.length} line(s) no longer fit their beat: ${tight.map((b) => b.id).join(', ')}`);
    log('    rewrite them to the new length:  cofisample script --profile . --writer auto');
  }

  if (flags['dry-run']) {
    log('▸ --dry-run: nothing written');
    return { changed: out.dropped.length, before: out.before, after: out.after, path: null };
  }

  const backup = `${profile.beatsPath}${BACKUP_SUFFIX}`;
  if (existsSync(profile.beatsPath)) copyFileSync(profile.beatsPath, backup);
  writeFileSync(profile.beatsPath,
    `${JSON.stringify({ ...profile.spec, beats: out.beats }, null, 2)}\n`);

  log(`✓ wrote ${profile.beatsPath}  (previous kept as ${backup})`);
  log('  next:  cofisample build --profile .');
  return {
    changed: out.dropped.length, before: out.before, after: out.after, path: profile.beatsPath,
  };
}
