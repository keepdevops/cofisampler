// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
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

/**
 * Whether this writer NAME asks for a model — the same test `tour --tone`
 * applies. It cannot see whether `auto` will find one; callers that can
 * resolve the writer pass the real answer to filmFlags instead.
 */
export function writesTone(writer) {
  return Boolean(writer) && writer !== 'heuristic';
}

/**
 * The flags one film is cut with: the preset, under whatever the person typed.
 * A typed --target or --tone applies to every film; a preset tone is dropped
 * when no model will write it, and the film's notes say so — a film never
 * fails over its tone.
 *
 * @param {string} name
 * @param {Record<string, any>} [flags]
 * @param {boolean} [toneable]  whether a model writer will actually run; by
 *        default guessed from the writer's name (see writesTone)
 */
export function filmFlags(name, flags = {}, toneable = writesTone(flags.writer)) {
  const film = FILMS[name];
  const out = { ...flags };
  /** @type {string[]} */
  const notes = [];
  if (out.target === undefined && film.target) out.target = film.target;
  if (out.tone === undefined) {
    if (toneable) out.tone = film.tone;
    else {
      notes.push(`${name}: tone "${film.tone}" not applied — no model writer is available (the heuristic `
        + 'writer writes one way); pass --writer cloud with COFISAMPLE_LLM_URL / --llm-url or an API key');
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
