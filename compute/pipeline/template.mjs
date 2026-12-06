// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The overlay layer for a single beat, as a standalone HTML document.
 *
 * Rendered by Playwright with `omitBackground: true`, so everything not painted
 * here becomes transparent and ffmpeg composites it straight over the captured
 * frame. Nothing here animates — fades are applied per-layer by ffmpeg, which
 * keeps the composite deterministic and re-renderable without re-capturing.
 */

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

/**
 * Where the caption text sits inside the letterboxed band below the captured
 * frame (see `.caption-band` below). The band already keeps every caption off
 * the app, so `position` only ever controls horizontal alignment now —
 * 'right' hugs the right edge, everything else (including the legacy
 * 'top'/'left'/'bottom' values) sits left.
 */
function captionAlign(position) {
  return position === 'right' ? 'right' : 'left';
}

/** Ring geometry, clamped into frame and padded off the element's own border. */
function ringRect(box, W, H) {
  if (!box) return null;
  const p = 10;
  const x = Math.max(2, box.x - p);
  const y = Math.max(2, box.y - p);
  return {
    x,
    y,
    width: Math.min(W - x - 2, box.width + p * 2),
    height: Math.min(H - y - 2, box.height + p * 2),
  };
}

/**
 * A DAG/graph edge, when `connect` measured both ports (compute/pipeline/capture.mjs sets
 * `fromBox`/`toBox` the same way `highlight` sets `box`). The app already
 * draws its own wire while the drag happens, but node editors often render it
 * thin or low-contrast, so this reinforces it with a line the overlay
 * controls — visible even when the app's own wire is easy to miss on video.
 */
function edgeLine(fromBox, toBox) {
  if (!fromBox || !toBox) return null;
  return {
    a: { x: fromBox.x + fromBox.width / 2, y: fromBox.y + fromBox.height / 2 },
    b: { x: toBox.x + toBox.width / 2, y: toBox.y + toBox.height / 2 },
  };
}

export function overlayHtml(beat, theme, video) {
  const { width: W, height: H } = video;
  const band = theme.captionBand;
  const totalH = H + band;
  const isPlate = beat.position === 'center';
  const align = captionAlign(beat.position);
  const ring = ringRect(beat.box, W, H);
  const edge = edgeLine(beat.fromBox, beat.toBox);
  // A ring per port instead of the single-box one above — a connect beat has
  // two targets, not one.
  const edgeRings = edge ? [ringRect(beat.fromBox, W, H), ringRect(beat.toBox, W, H)] : [];

  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: ${W}px; height: ${totalH}px; background: transparent; overflow: hidden; }
  body { font-family: ${theme.fontUi}; -webkit-font-smoothing: antialiased; }

  /* Highlight ring: a hairline stroke plus an outward glow, both in the app's
     primary green. No inner fill — the UI underneath must stay readable. */
  .ring {
    position: absolute; border: 2px solid ${theme['color-primary']};
    border-radius: ${theme.ringRadius}px;
    box-shadow: 0 0 0 1px ${theme['color-primary-glow']},
                0 0 26px 4px ${theme['color-primary-glow']};
  }
  .ring::after {
    content: ''; position: absolute; inset: -9px;
    border: 1px solid ${theme['color-primary-glow']};
    border-radius: ${theme.ringRadius + 8}px;
  }

  /* DAG/graph edge: a dashed line between the two ports a connect beat
     wired, drawn over whatever line the app itself rendered. */
  .edge { position: absolute; left: 0; top: 0; overflow: visible; }
  .edge line {
    stroke: ${theme['color-primary']}; stroke-width: 3; stroke-linecap: round;
    stroke-dasharray: 11 7;
    filter: drop-shadow(0 0 6px ${theme['color-primary-glow']});
  }

  /* Chapter chip, top-right. Top-left is where File / Import / lang dropdowns
     live; a chip there covers the controls the video exists to show. The
     caption already owns the left edge, so the chapter sits on the other side. */
  .chapter {
    position: absolute; right: ${theme.gutter}px; top: ${theme.gutter}px;
    font-family: ${theme.fontStack}; font-size: ${theme.chapterSize}px;
    letter-spacing: .18em; text-transform: uppercase;
    color: ${theme['color-primary']};
    background: ${theme['color-bg-base']}e6;
    border: 1px solid ${theme['color-border']};
    border-left: 3px solid ${theme['color-primary']};
    padding: 9px 15px; border-radius: 4px;
  }

  /* The caption's own strip below the captured frame — see overlay.mjs's pad
     filter, which extends the base video by the same captionBand height and
     fills it with this same bg-base, so the seam is invisible. Text lives
     here instead of on a card floating over the app, so it never covers the
     thing it describes. */
  .caption-band {
    position: absolute; left: 0; top: ${H}px; width: ${W}px; height: ${band}px;
    display: flex; align-items: center;
    padding: 0 ${theme.gutter}px;
  }
  .caption {
    max-width: 760px;
    color: ${theme['color-text-body']};
    font-size: ${theme.captionSize}px; line-height: 1.4; font-weight: 450;
    border-left: 3px solid ${theme['color-accent']};
    padding-left: ${theme.pad}px;
  }

  /* Full-frame title plate for the brand/outro beats. */
  .plate {
    position: absolute; inset: 0; display: flex; flex-direction: column;
    align-items: center; justify-content: center; gap: 20px;
    background: radial-gradient(60% 60% at 50% 45%, ${theme['color-bg-base']}d9, ${theme['color-bg-base']}f7);
  }
  .plate h1 {
    font-family: ${theme.fontStack}; font-size: ${theme.titleSize}px;
    color: ${theme['color-primary']}; letter-spacing: -.015em; font-weight: 700;
    text-shadow: 0 0 34px ${theme['color-primary-glow']};
  }
  .plate p {
    font-size: ${theme.subtitleSize}px; color: ${theme['color-text-muted']};
    letter-spacing: .04em;
  }
  .plate .rule {
    width: 92px; height: 2px; background: ${theme['color-primary-dim']};
  }
</style></head><body>
${ring ? `<div class="ring" style="left:${ring.x}px;top:${ring.y}px;width:${ring.width}px;height:${ring.height}px"></div>` : ''}
${edge ? `<svg class="edge" width="${W}" height="${H}">
  <line x1="${edge.a.x}" y1="${edge.a.y}" x2="${edge.b.x}" y2="${edge.b.y}" />
</svg>
${edgeRings.map((r) => r
  ? `<div class="ring" style="left:${r.x}px;top:${r.y}px;width:${r.width}px;height:${r.height}px"></div>`
  : '').join('')}` : ''}
${isPlate ? `
  <div class="plate">
    <h1>${esc(beat.chapter)}</h1>
    <div class="rule"></div>
    <p>${esc(beat.caption)}</p>
  </div>` : `
  <div class="chapter">${esc(beat.chapter)}</div>
  <div class="caption-band" style="justify-content:${align === 'right' ? 'flex-end' : 'flex-start'}">
    <div class="caption" style="${align === 'right'
      ? `border-left:none;border-right:3px solid ${theme['color-accent']};padding-left:0;padding-right:${theme.pad}px;text-align:right`
      : ''}">${esc(beat.caption)}</div>
  </div>`}
</body></html>`;
}
