// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * presenter.mjs is pure on purpose, so the two things most likely to go wrong
 * silently are directly testable:
 *
 *   - corner arithmetic, where an unclamped subtraction puts the pip half off
 *     the frame and ffmpeg composites it anyway rather than complaining;
 *   - the piecewise position expression, where a missing fallthrough leaves the
 *     pip at 0,0 during the leader and between beats.
 *
 * Nothing here spawns ffmpeg — the repo's convention is that tests exercise
 * logic, never encoders.
 *
 *   npm test        (node --test compute/present/presenter.test.mjs)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CORNERS, cornerRect, pipSize, beatCorner, positionExpr, enableExpr,
  presenterGraph, normalizePresenter,
} from './presenter.mjs';

const VIDEO = { width: 1600, height: 900 };
const CFG = { corner: 'bottom-right', size: 0.25, margin: 32, shape: 'rect' };
// 1600 * 0.25 = 400 wide; 16:9 gives 225, rounded up to the next even number.
const PIP = { w: 400, h: 226 };

const beat = (id, start, end, extra = {}) => ({ id, start, end, ...extra });

// ── geometry ────────────────────────────────────────────────────────────────

test('each corner lands against its own two edges', () => {
  const at = (c) => cornerRect(c, PIP.w, PIP.h, 1600, 900, 32);
  assert.deepEqual(at('top-left'), { x: 32, y: 32 });
  assert.deepEqual(at('top-right'), { x: 1600 - 32 - PIP.w, y: 32 });
  assert.deepEqual(at('bottom-left'), { x: 32, y: 900 - 32 - PIP.h });
  assert.deepEqual(at('bottom-right'), { x: 1600 - 32 - PIP.w, y: 900 - 32 - PIP.h });
});

test('a pip too big for its frame is clamped inside it, not pushed off the edge', () => {
  // 2000px pip in a 1600px frame: the naive x is -432 and ffmpeg would happily
  // composite it half off-screen.
  const at = cornerRect('bottom-right', 2000, 1200, 1600, 900, 32);
  assert.deepEqual(at, { x: 0, y: 0 });
});

test('an unknown corner is refused by name, and the message lists the real ones', () => {
  assert.throws(() => cornerRect('middle', 100, 100, 1600, 900, 32), (err) => {
    assert.match(err.message, /middle/);
    for (const c of CORNERS) assert.match(err.message, new RegExp(c));
    return true;
  });
});

test('pip dimensions are even — yuv420p refuses odd ones', () => {
  for (const size of [0.111, 0.2, 0.237, 0.33]) {
    const { width, height } = pipSize({ size }, VIDEO);
    assert.equal(width % 2, 0, `width ${width} is odd for size ${size}`);
    assert.equal(height % 2, 0, `height ${height} is odd for size ${size}`);
  }
});

test('size outside (0,1] is refused — it is a fraction, not pixels', () => {
  assert.throws(() => pipSize({ size: 220 }, VIDEO), /fraction of frame width/);
  assert.throws(() => pipSize({ size: 0 }, VIDEO), /fraction of frame width/);
});

// ── which corner a beat wants ───────────────────────────────────────────────

test('a beat without a presenter field inherits the default corner', () => {
  assert.equal(beatCorner({ id: 'x' }, 'bottom-right'), 'bottom-right');
  assert.equal(beatCorner({ id: 'x', presenter: 'top-left' }, 'bottom-right'), 'top-left');
  assert.equal(beatCorner({ id: 'x', presenter: false }, 'bottom-right'), null);
});

// ── the position expression ─────────────────────────────────────────────────

test('with every beat in the default corner the expression is a bare constant', () => {
  const { x, y, moves } = positionExpr(
    [beat('a', 0, 3), beat('b', 3, 6), beat('c', 6, 9)], VIDEO, CFG);
  assert.equal(moves.length, 0);
  // A twenty-deep if() that evaluates to a constant is a per-frame cost for
  // nothing; it must compile away.
  assert.equal(x, String(1600 - 32 - PIP.w));
  assert.equal(y, String(900 - 32 - PIP.h));
});

test('a moved beat gets a term, and everything outside it falls through home', () => {
  const { x, moves } = positionExpr(
    [beat('a', 0, 3), beat('b', 3, 6, { presenter: 'top-left' }), beat('c', 6, 9)],
    VIDEO, CFG);
  assert.equal(moves.length, 1);
  assert.deepEqual(moves[0], { start: 3, end: 6, x: 32, y: 32 });
  assert.equal(x, `if(between(t,3,6),32,${1600 - 32 - PIP.w})`);
});

test('the leader and the gaps between beats inherit the default corner', () => {
  // The first beat starts at 1.2s — the recorder's leader. Nothing may resolve
  // to 0,0 there.
  const { x, y } = positionExpr(
    [beat('a', 1.2, 3, { presenter: 'top-left' })], VIDEO, CFG);
  const homeX = String(1600 - 32 - PIP.w);
  assert.equal(x, `if(between(t,1.2,3),32,${homeX})`);
  assert.ok(!y.startsWith('if(between(t,0'), 'no term should claim t=0');
});

test('consecutive beats sharing a corner coalesce into one interval', () => {
  const { x, moves } = positionExpr([
    beat('a', 0, 3, { presenter: 'top-left' }),
    beat('b', 3, 6, { presenter: 'top-left' }),
    beat('c', 6, 9, { presenter: 'top-left' }),
  ], VIDEO, CFG);
  assert.equal(moves.length, 1);
  assert.deepEqual(moves[0], { start: 0, end: 9, x: 32, y: 32 });
  assert.equal(x, `if(between(t,0,9),32,${1600 - 32 - PIP.w})`);
});

test('two moves nest outermost-first, so earlier windows are tested first', () => {
  const { x } = positionExpr([
    beat('a', 0, 3, { presenter: 'top-left' }),
    beat('b', 3, 6, { presenter: 'top-right' }),
  ], VIDEO, CFG);
  const right = 1600 - 32 - PIP.w;
  assert.equal(x, `if(between(t,0,3),32,if(between(t,3,6),${right},${right}))`);
});

test('a hidden beat contributes no position term', () => {
  const { moves } = positionExpr([
    beat('a', 0, 3, { presenter: 'top-left' }),
    beat('b', 3, 6, { presenter: false }),
  ], VIDEO, CFG);
  assert.equal(moves.length, 1);
});

// ── the enable expression ───────────────────────────────────────────────────

test('nothing hidden compiles to a literal 1, not a chain that is always true', () => {
  assert.equal(enableExpr([beat('a', 0, 3), beat('b', 3, 6)]), '1');
});

test('hidden beats become a sum of windows compared against 1', () => {
  const e = enableExpr([
    beat('a', 0, 3),
    beat('b', 3, 6, { presenter: false }),
    beat('c', 6, 9, { presenter: false }),
  ]);
  // Exact rather than a float tolerance: between() is 0 or 1 and the windows
  // never overlap, so the sum is 0 or 1.
  assert.equal(e, 'lt(between(t,3,6)+between(t,6,9),1)');
});

// ── the graph ───────────────────────────────────────────────────────────────

const graph = (over = {}) => presenterGraph({
  index: 4, prev: '[bg3]', next: '[vout]',
  cfg: CFG, source: '/clips/me.mp4', video: VIDEO,
  beats: [beat('a', 0, 3), beat('b', 3, 6, { presenter: 'top-left' })],
  duration: 12.5,
  ...over,
});

test('the presenter is one input, and it reads the clip at the index it was given', () => {
  const g = graph();
  assert.deepEqual(g.inputs, ['-i', '/clips/me.mp4']);
  assert.ok(g.filters[0].startsWith('[4:v]'),
    'the scale chain must read the input index the caller assigned');
});

test('the chain terminates at the label the caller asked for', () => {
  const g = graph();
  assert.ok(g.filters.at(-1).endsWith('[vout]'));
  assert.ok(g.filters.at(-1).startsWith('[bg3][pip]overlay='),
    'the pip composites on top of the last caption layer');
});

test('a short clip freezes rather than looping, and a long one is trimmed', () => {
  const g = graph();
  assert.match(g.filters[0], /tpad=stop_mode=clone:stop_duration=12\.5/);
  // Without the trim a take that runs long extends the video past the picture.
  assert.match(g.filters[0], /trim=duration=12\.5/);
});

test('eval=frame is set — without it the position is computed once and never moves', () => {
  assert.match(graph().filters.at(-1), /eval=frame/);
});

test('rect is unmasked; circle adds a geq alpha and nothing else', () => {
  assert.ok(!graph().filters[0].includes('geq='));
  const c = graph({ cfg: { ...CFG, shape: 'circle' } });
  assert.match(c.filters[0], /geq=/);
  assert.match(c.filters[0], /hypot/);
});

test('a bad shape or a missing source is refused with a named field', () => {
  assert.throws(() => graph({ cfg: { ...CFG, shape: 'hexagon' } }), /"shape"/);
  assert.throws(() => graph({ source: null }), /no source clip/);
});

// ── profile normalisation ───────────────────────────────────────────────────

test('an absent presenter block is off, and carries usable defaults', () => {
  const p = normalizePresenter(undefined, 'demo');
  assert.equal(p.enabled, false);
  assert.equal(p.corner, 'bottom-right');
  assert.equal(p.shape, 'rect');
  assert.equal(p.audio, 'none');
});

test('every bad field is refused at load, naming itself and the profile', () => {
  const bad = (over) => () => normalizePresenter({ ...over }, 'demo');
  for (const [over, pattern] of [
    [{ corner: 'middle' }, /presenter\.corner/],
    [{ shape: 'blob' }, /presenter\.shape/],
    [{ audio: 'mixed' }, /presenter\.audio/],
    [{ size: 4 }, /presenter\.size/],
    [{ margin: -1 }, /presenter\.margin/],
    [{ enabled: true }, /presenter\.source/],
  ]) {
    assert.throws(bad(over), pattern);
    assert.throws(bad(over), /demo/);
  }
});

test('numeric fields are coerced, so "32" from a flag is not a string downstream', () => {
  const p = normalizePresenter({ size: '0.3', margin: '48' }, 'demo');
  assert.equal(p.size, 0.3);
  assert.equal(p.margin, 48);
});
