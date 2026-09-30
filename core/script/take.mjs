// @ts-check
/**
 * A take, as `script --from-take` reads it — and every reason not to trust one.
 *
 * Stages are re-runnable independently, so work/ routinely holds files from
 * different runs. Narrating one take's effects over another take's video looks
 * like a success and is wrong in every line — the same class of silent mismatch
 * render.sh refuses a stale cut for. Every refusal names the fix.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EFFECTS_FILE } from '../capture-effects.mjs';
import { chapterScreens } from '../script-command.mjs';

const RECAPTURE = 're-run capture';

function readJson(path, name) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new Error(`script --from-take: ${name} is not valid JSON (${err.message}) — ${RECAPTURE}`);
  }
}

export function loadTake(work, beats) {
  const ep = join(work, EFFECTS_FILE);
  const tp = join(work, 'timeline.json');
  if (!existsSync(ep)) {
    throw new Error(`script --from-take: no effects recorded in ${work} — ${RECAPTURE} `
      + '(effects are recorded from this version on)');
  }
  if (!existsSync(tp)) throw new Error(`script --from-take: no timeline.json in ${work} — ${RECAPTURE}`);
  const effects = readJson(ep, 'effects.json');
  const timeline = readJson(tp, 'timeline.json');

  if (effects?.unsupported) {
    throw new Error(`script --from-take: the ${effects.driver} driver does not record effects `
      + '— only the browser driver (cdp) does');
  }
  if (!effects?.run || effects.run !== timeline?.run) {
    throw new Error(`script --from-take: effects.json is from a different take — ${RECAPTURE}`);
  }
  if (!effects.beats || typeof effects.beats !== 'object' || !Array.isArray(timeline.beats)) {
    throw new Error(`script --from-take: effects.json or timeline.json is malformed — ${RECAPTURE}`);
  }

  const ids = new Set(beats.map((b) => b.id));
  const filmed = new Set(timeline.beats.map((b) => b.id));
  const unfilmed = [...ids].filter((id) => !filmed.has(id));
  if (unfilmed.length) {
    throw new Error(`script --from-take: ${unfilmed.join(', ')} not filmed in this take `
      + `(a partial capture?) — ${RECAPTURE}`);
  }
  const stray = [...filmed, ...Object.keys(effects.beats)].filter((id) => !ids.has(id));
  if (stray.length) {
    throw new Error(`script --from-take: beats changed since the take (${[...new Set(stray)].join(', ')}) — ${RECAPTURE}`);
  }
  if (!effects.home) {
    throw new Error('script --from-take: the take has no state-changing beats, so there is '
      + 'nothing to narrate from — use cofisample script instead');
  }
  return { effects, timeline };
}

const recorded = (effects, id) => {
  const e = effects?.beats?.[id];
  return e && !e.error ? e : null;
};

export function digestsByChapter(beats, effects) {
  const out = {};
  for (const b of chapterScreens(beats)) {
    const e = recorded(effects, b.id);
    if (b.chapter && e?.digest) out[b.chapter] = e.digest;
    else if (b.chapter && !out[b.chapter] && effects?.home) out[b.chapter] = effects.home;
  }
  return out;
}

export function planEffects(beats, effects) {
  const out = {};
  for (const b of beats) {
    const e = recorded(effects, b.id);
    if (e) out[b.id] = e.effect ?? null;
  }
  return out;
}

export function inertPresses(beats, effects) {
  return beats.filter((b) => {
    const e = recorded(effects, b.id);
    return e && e.effect === null;
  });
}
