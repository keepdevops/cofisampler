/**
 * Where the overlay paints — especially the chapter chip, which used to sit
 * on the left-hand toolbar of every app that has one.
 *
 *   node --test core/template.test.mjs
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
