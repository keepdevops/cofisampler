// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Overlay palette — read from the app's own design tokens, never hardcoded.
 *
 * The rule is "use variables/tokens for styling, no hardcoded hex codes". The
 * overlay renders in a standalone page that cannot import the app's CSS cascade,
 * so instead of copying values we parse them out of the app's tokens file at
 * render time. If a token is renamed there, this throws with the missing name —
 * the overlay never silently drifts off-brand.
 *
 * The tokens path comes from the profile (`themeTokens`). A profile that does
 * not supply one gets FALLBACK below, so cofisample works against an app with no
 * token file at all.
 */

import { readFileSync } from 'node:fs';

// Neutral dark palette for profiles with no design-token file. Deliberately
// plain: it should look deliberate, not like a broken brand.
const FALLBACK = {
  'color-primary': '#4c8dff',
  'color-primary-dim': '#2f5fb0',
  'color-primary-glow': 'rgba(76, 141, 255, 0.35)',
  'color-accent': '#37d5a8',
  'color-warn': '#ffb545',
  'color-bg-base': '#0d1117',
  'color-bg-surface': '#161b22',
  'color-text-body': '#e6edf3',
  'color-text-muted': '#8b949e',
  'color-border': '#30363d',
};

// Tokens the overlay needs. Keep this list minimal — each one is a real
// dependency on the app's palette.
const REQUIRED = [
  'color-primary',
  'color-primary-dim',
  'color-primary-glow',
  'color-accent',
  'color-warn',
  'color-bg-base',
  'color-bg-surface',
  'color-text-body',
  'color-text-muted',
  'color-border',
];

/**
 * Parse `--name: value;` declarations from the :root block of tokens.css.
 * Only the first (dark, default) :root is read — the hero video is filmed dark.
 */
function parseRoot(css, source) {
  const start = css.indexOf(':root');
  if (start === -1) throw new Error(`theme: no :root block in ${source}`);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  if (open === -1 || close === -1) throw new Error(`theme: malformed :root block in ${source}`);
  const body = css.slice(open + 1, close);

  const out = {};
  for (const line of body.split('\n')) {
    const m = /^\s*--([a-z0-9-]+)\s*:\s*([^;]+);/i.exec(line);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}

/**
 * Load and validate the palette.
 *
 * @param tokensCss path to the app's design-token CSS, or null for FALLBACK.
 * @throws naming every missing token, so a rename fails the render rather than
 *         quietly producing off-brand captions.
 */
export function loadTheme(tokensCss = null) {
  if (!tokensCss) {
    return decorate(FALLBACK);
  }

  let css;
  try {
    css = readFileSync(tokensCss, 'utf8');
  } catch (err) {
    throw new Error(`theme: cannot read design tokens at ${tokensCss} — ${err.message}`);
  }

  const all = parseRoot(css, tokensCss);
  const missing = REQUIRED.filter((k) => !all[k]);
  if (missing.length > 0) {
    throw new Error(
      `theme: ${tokensCss} is missing ${missing.map((m) => `--${m}`).join(', ')}. ` +
      'Either the tokens were renamed, or this profile needs its own palette.');
  }

  return decorate(Object.fromEntries(REQUIRED.map((k) => [k, all[k]])));
}

/** Add the overlay's own type/spacing scale to a resolved palette. */
function decorate(t) {

  // Typographic + spacing scale for the overlay itself. Not app tokens (the app
  // has no video-caption scale), but centralised here for the same reason.
  return {
    ...t,
    fontStack: '"SF Mono", "JetBrains Mono", ui-monospace, Menlo, monospace',
    fontUi: '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif',
    chapterSize: 15,
    captionSize: 27,
    titleSize: 62,
    subtitleSize: 25,
    pad: 26,
    gutter: 52,
    radius: 12,
    ringRadius: 14,
    // Height of the letterboxed strip captions live in, added below the
    // captured frame so a caption never sits over the app it is describing.
    captionBand: 160,
  };
}
