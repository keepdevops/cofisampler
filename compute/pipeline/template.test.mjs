// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Where the overlay paints — especially the chapter chip, which used to sit
 * on the left-hand toolbar of every app that has one.
 *
 *   node --test compute/pipeline/template.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overlayHtml } from './template.mjs';
import { loadTheme } from './theme.mjs';

const theme = loadTheme();
const video = { width: 1600, height: 900 };
const beat = { chapter: 'cofidiagrams', caption: 'Type, and it responds.', position: 'bottom' };

const chapterCss = (html) => {
  const m = html.match(/\.chapter\s*\{([^}]+)\}/);
  assert.ok(m, 'expected a .chapter rule');
  return m[1];
};

test('the chapter chip sits on the right, not over the left-hand toolbar', () => {
  // A top-left chip covers File, Import, lang dropdowns — the controls the
  // video exists to show. Menus live on the left; the chip does not.
  const css = chapterCss(overlayHtml(beat, theme, video));
  assert.match(css, /right:\s*52px/);
  assert.equal(css.includes('left: 52px'), false);
});

test('a title plate does not also draw the chip', () => {
  const html = overlayHtml({ ...beat, position: 'center' }, theme, video);
  assert.equal(html.includes('class="chapter"'), false);
  assert.match(html, /class="plate"/);
});

test('a connect beat with measured ports draws an edge between them', () => {
  const fromBox = { x: 100, y: 200, width: 20, height: 20 };
  const toBox = { x: 900, y: 400, width: 20, height: 20 };
  const html = overlayHtml({ ...beat, fromBox, toBox }, theme, video);
  assert.match(html, /class="edge"/);
  assert.match(html, /<line x1="110" y1="210" x2="910" y2="410"/);
  // Two rings for the ports, plus none from a single `box` — this beat never set one.
  assert.equal((html.match(/class="ring"/g) || []).length, 2);
});

test('a beat with no highlight and no connect draws neither a ring nor an edge', () => {
  const html = overlayHtml(beat, theme, video);
  assert.equal(html.includes('class="ring"'), false);
  assert.equal(html.includes('class="edge"'), false);
});
