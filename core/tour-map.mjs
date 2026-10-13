// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Beats.json as a path: chapters in play order, verbs on each, edges between.
 *
 * The beat list is a vertical editor. This is the same data as a map — where
 * the tour went and what it pressed — so a graph and a canvas can share one
 * grouping instead of each inventing chapter splits.
 */

const SHOWN = new Set([
  'click', 'type', 'connect', 'selectOption', 'scroll', 'awaitResult',
  'goto', 'tabTo', 'choose', 'check', 'hover',
]);

const NAV = /-(to|back)-/;

function labelOf(b) {
  return b.text || b.label || b.caption || b.action || '';
}

function isArrival(b) {
  return (b.action === 'goto' || b.action === 'click' || b.action === 'tabTo')
    && NAV.test(String(b.id || ''));
}

/**
 * @param beats  spec.beats
 * @returns { nodes: { chapter, kind, actions }[], edges: { from, to, action, label, id }[] }
 */
export function tourMap(beats) {
  const list = Array.isArray(beats) ? beats : [];
  const chapters = [];
  for (const b of list) {
    const chapter = b.chapter || '';
    if (!chapter) continue;
    if (chapters.at(-1)?.chapter !== chapter) {
      chapters.push({ chapter, beats: [] });
    }
    chapters.at(-1).beats.push(b);
  }

  const last = chapters.length - 1;
  const nodes = chapters.map((c, i) => {
    const bookend = chapters.length <= 1 || i === 0 || i === last;
    const actions = c.beats
      .filter((b) => {
        if (bookend && (b.action === 'hold' || b.action === 'hover')) return false;
        return SHOWN.has(b.action) || (!bookend && b.action === 'hold');
      })
      .map((b) => ({ id: b.id, action: b.action, label: labelOf(b) }));
    return {
      chapter: c.chapter,
      kind: bookend ? 'bookend' : 'screen',
      firstId: c.beats[0]?.id,
      actions,
    };
  });

  const edges = [];
  for (let i = 0; i < chapters.length - 1; i++) {
    const next = chapters[i + 1];
    const arrival = next.beats.find(isArrival)
      || next.beats.find((b) => b.action !== 'hold' && b.action !== 'hover');
    edges.push({
      from: chapters[i].chapter,
      to: next.chapter,
      action: arrival?.action || 'hold',
      label: arrival ? labelOf(arrival) : '',
      id: arrival?.id,
    });
  }

  return { nodes, edges };
}
