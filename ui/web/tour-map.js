// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Draw beats.json as a node graph: screens as boxes, arrivals as arrows.
 *
 * The grouping is imported from core so the chips and the edges cannot drift.
 */

import { $, state } from './shared.js';
import { tourMap } from '/compute/explore/tour-map.mjs';

const NODE_W = 210;
const GAP = 88;
const TOP = 28;
const HEAD = 26;
const LINE = 13;
const PAD = 10;

function nodeH(node) {
  const n = Math.max(node.actions?.length || 0, 1);
  return HEAD + PAD + n * LINE + PAD;
}

function chip(a) {
  return a.label && a.label !== a.action ? `${a.action}  ${a.label}` : a.action;
}

function ns(name, attrs = {}) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  return n;
}

export function renderTourMap() {
  const host = $('#tourmap');
  if (!host) return;
  host.innerHTML = '';
  const { nodes, edges } = tourMap(state.spec?.beats || []);
  if (nodes.length === 0) {
    host.hidden = true;
    return;
  }
  host.hidden = false;

  const heights = nodes.map(nodeH);
  const maxH = Math.max(...heights, 48);
  const width = nodes.length * NODE_W + Math.max(0, nodes.length - 1) * GAP + 24;
  const height = TOP + maxH + 36;

  const svg = ns('svg', {
    class: 'tour-graph',
    viewBox: `0 0 ${width} ${height}`,
    width: String(width),
    height: String(height),
    role: 'img',
    'aria-label': 'Tour path from first chapter to last',
  });
  const defs = ns('defs');
  const mark = ns('marker', {
    id: 'tour-arrowhead',
    viewBox: '0 0 10 10',
    refX: '9',
    refY: '5',
    markerWidth: '7',
    markerHeight: '7',
    orient: 'auto-start-reverse',
  });
  mark.append(ns('path', { d: 'M 0 0 L 10 5 L 0 10 z', class: 'tour-head' }));
  defs.append(mark);
  svg.append(defs);

  const boxes = nodes.map((node, i) => {
    const h = heights[i];
    const x = 12 + i * (NODE_W + GAP);
    const y = TOP + (maxH - h) / 2;
    return { node, i, x, y, h, cxL: x, cxR: x + NODE_W, cy: y + h / 2 };
  });

  edges.forEach((edge, i) => {
    const a = boxes[i];
    const b = boxes[i + 1];
    if (!a || !b) return;
    const x1 = a.cxR;
    const x2 = b.cxL;
    const y1 = a.cy;
    const y2 = b.cy;
    const mid = (x1 + x2) / 2;
    const path = ns('path', {
      class: 'tour-edge-line',
      d: `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`,
      'marker-end': 'url(#tour-arrowhead)',
    });
    svg.append(path);
    const verb = [edge.action, edge.label].filter(Boolean).join(' ');
    if (!verb) return;
    const label = ns('text', {
      class: 'tour-edge-label',
      x: String(mid),
      y: String(Math.min(y1, y2) - 8),
      'text-anchor': 'middle',
    });
    label.textContent = verb.length > 28 ? `${verb.slice(0, 27)}…` : verb;
    svg.append(label);
  });

  boxes.forEach(({ node, x, y, h }) => {
    const g = ns('g', { class: `tour-box ${node.kind}`, tabindex: '0' });
    g.style.cursor = 'pointer';
    g.append(ns('rect', {
      x: String(x), y: String(y), width: String(NODE_W), height: String(h),
      rx: '8', class: 'tour-rect',
    }));
    g.append(ns('circle', { cx: String(x), cy: String(y + h / 2), r: '4', class: 'tour-port' }));
    g.append(ns('circle', { cx: String(x + NODE_W), cy: String(y + h / 2), r: '4', class: 'tour-port' }));
    const title = ns('text', {
      class: 'tour-title',
      x: String(x + 12),
      y: String(y + 18),
    });
    title.textContent = node.chapter.length > 26 ? `${node.chapter.slice(0, 25)}…` : node.chapter;
    g.append(title);
    const acts = node.actions.length ? node.actions : [{ action: 'hold', label: '' }];
    acts.forEach((a, k) => {
      const line = ns('text', {
        class: 'tour-act',
        x: String(x + 12),
        y: String(y + HEAD + PAD + k * LINE),
      });
      const t = chip(a);
      line.textContent = t.length > 32 ? `${t.slice(0, 31)}…` : t;
      g.append(line);
    });
    const go = () => {
      const id = node.firstId;
      const row = id && document.querySelector(`[data-beat-id="${CSS.escape(id)}"]`);
      row?.scrollIntoView({ block: 'nearest' });
    };
    g.addEventListener('click', go);
    g.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); }
    });
    svg.append(g);
  });

  host.append(svg);
}
