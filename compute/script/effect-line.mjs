// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The offline writer's line for a beat whose effect was filmed.
 *
 * Quotes the app, as the rest of heuristic.mjs does: the control's own label,
 * and the words that appeared after it was pressed. An effect of null means the
 * press changed nothing cofisample could read, and nothing is claimed for it —
 * from-take asks for that take to be checked instead.
 */
import { EFFECT_KINDS, pathOf } from '../pipeline/effect.mjs';
import { clip, sentence } from './prose.mjs';

/** "· First load…" is a list marker the app drew, not words to say. Icons stay. */
const unbullet = (t) => String(t).replace(/^\s*(?:[·•\-–—]\s+)+/, '').trim();
const appearedItems = (e) => EFFECT_KINDS.flatMap((k) => e.appeared?.[k] || []).map(unbullet).filter(Boolean);

export function effectLine(beat = {}) {
  const e = beat.effect;
  if (!e) return {};
  const who = String(beat.target || 'It').trim();
  const shown = appearedItems(e).slice(0, 3);
  const [label, move] = Object.entries(e.counts || {})[0] || [];
  const [thing, change] = Object.entries(e.states || {})[0] || [];
  // Two different lines, not one clipped twice. The caption is the EFFECT —
  // what a muted viewer needs to read — and the narration is cause and effect.
  // Clipping the narration into the caption cut it mid-phrase ("…for 40") and
  // made the caption a prefix of what was spoken.
  let line = null;
  let short = null;
  if (label) {
    const [from, to] = String(move).split('→');
    line = `${who} takes ${label} from ${from} to ${to}`;
    short = `${label}: ${from} → ${to}`;
  } else if (thing) {
    const [from, to] = String(change).split('→');
    line = `${who} turns ${thing} from ${from} to ${to}`;
    short = `${thing}: ${from} → ${to}`;
  } else if (shown.length) {
    line = `${who} brings up ${shown.join(', ')}`;
    short = shown.join(', ');
  } else if (e.text?.length) {
    line = `${who}: ${unbullet(e.text[0])}`;
    short = unbullet(e.text[0]);
  } else if (e.url) {
    line = `${who} opens ${pathOf(e.url.to)}`;
    short = `Opens ${pathOf(e.url.to)}`;
  }
  if (!line) return {};
  return { caption: clip(short, 52), narration: sentence(line) };
}

/**
 * One candidate per item the press brought up — the single most specific line
 * is often the right one ("Edit Agent"), and joining them is what produced
 * "Edit Agent, Lower these to reduce projected memory". Ranking chooses
 * (compute/script/rank.mjs); this only offers.
 */
export function effectCandidates(beat = {}) {
  const e = beat.effect;
  if (!e) return [];
  const who = String(beat.target || 'It').trim();
  return appearedItems(e).slice(0, 3)
    .map((item) => ({ caption: clip(item, 52), narration: sentence(`${who} brings up ${item}`) }));
}
