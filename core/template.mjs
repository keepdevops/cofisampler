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
 * Where the caption card sits. `box` (the measured highlight target) is avoided
 * so the card never covers the thing it describes: for top/bottom we pin to the
 * frame edge opposite the box's centre of mass.
 */
function captionRect(position, box, W, H, theme) {
  const g = theme.gutter;
  const maxW = Math.min(760, W - g * 2);
  switch (position) {
    case 'top':    return { left: g, top: g + 46, width: maxW, align: 'left' };
    case 'left':   return { left: g, top: Math.round(H * 0.62), width: maxW, align: 'left' };
    case 'right':  return { left: W - g - maxW, top: Math.round(H * 0.62), width: maxW, align: 'left' };
    case 'center': return null; // handled by the title plate
    case 'bottom':
    default:       return { left: g, top: H - g - 132, width: maxW, align: 'left' };
  }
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

export function overlayHtml(beat, theme, video) {
  const { width: W, height: H } = video;
  const isPlate = beat.position === 'center';
  const cap = captionRect(beat.position, beat.box, W, H, theme);
  const ring = ringRect(beat.box, W, H);

  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: ${W}px; height: ${H}px; background: transparent; overflow: hidden; }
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

  /* Caption card. Left rule in accent blue distinguishes narration from the
     chapter chip's green without introducing a new hue. */
  .caption {
    position: absolute;
    background: ${theme['color-bg-surface']}f2;
    border: 1px solid ${theme['color-border']};
    border-left: 3px solid ${theme['color-accent']};
    border-radius: ${theme.radius}px;
    padding: ${theme.pad}px ${theme.pad + 4}px;
    color: ${theme['color-text-body']};
    font-size: ${theme.captionSize}px; line-height: 1.4; font-weight: 450;
    box-shadow: 0 18px 44px rgba(0,0,0,.55);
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
${isPlate ? `
  <div class="plate">
    <h1>${esc(beat.chapter)}</h1>
    <div class="rule"></div>
    <p>${esc(beat.caption)}</p>
  </div>` : `
  <div class="chapter">${esc(beat.chapter)}</div>
  <div class="caption" style="left:${cap.left}px;top:${cap.top}px;width:${cap.width}px;text-align:${cap.align}">
    ${esc(beat.caption)}
  </div>`}
</body></html>`;
}
