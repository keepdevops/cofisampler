// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Synthetic cursor + eased pointer motion.
 *
 * Playwright's real mouse is invisible to a screen recording and teleports
 * between coordinates, which reads as broken in a hero video. This injects a
 * visible pointer into the page and moves it along an ease-in-out path, issuing
 * real CDP mouse events the whole way — so hover states, drag-to-connect and
 * click ripples all behave exactly as they do for a human.
 *
 * The pointer lives in a shadow-DOM-free fixed overlay with pointer-events:none,
 * so it can never intercept a click or perturb layout.
 */

const CURSOR_ID = '__cofi_cursor';

/** Ease-in-out cubic — slow departure, slow arrival, no linear robot drift. */
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/**
 * Inject the pointer element. Colors come from the app's own design tokens
 * (--color-primary / --color-primary-glow) with a literal fallback only for the
 * case where the stylesheet has not resolved — no new palette is invented here.
 */
export async function installCursor(page) {
  await page.addStyleTag({
    content: `
      #${CURSOR_ID} {
        position: fixed; top: 0; left: 0; z-index: 2147483647;
        width: 22px; height: 22px; margin: -11px 0 0 -11px;
        border-radius: 50%; pointer-events: none;
        background: var(--color-primary, #00ff41);
        box-shadow: 0 0 0 3px var(--color-primary-glow, rgba(0,255,65,.4)),
                    0 0 18px 6px var(--color-primary-glow, rgba(0,255,65,.4));
        opacity: 0; transform: scale(1);
        transition: opacity .25s linear, transform .12s ease-out;
      }
      #${CURSOR_ID}[data-down="1"] { transform: scale(.62); }
      #${CURSOR_ID}[data-show="1"] { opacity: .95; }
      /* Freeze the caret so a recorded frame never blinks mid-encode. */
      * { caret-color: transparent !important; }
    `,
  });
  await page.evaluate((id) => {
    if (document.getElementById(id)) return;
    const el = document.createElement('div');
    el.id = id;
    document.body.appendChild(el);
  }, CURSOR_ID);
}

/** Re-inject after a client-side screen swap wiped the node (defensive). */
async function ensureCursor(page) {
  const present = await page.evaluate((id) => Boolean(document.getElementById(id)), CURSOR_ID);
  if (!present) await installCursor(page);
}

export async function showCursor(page, show = true) {
  await ensureCursor(page);
  await page.evaluate(([id, on]) => {
    const el = document.getElementById(id);
    if (el) el.dataset.show = on ? '1' : '0';
  }, [CURSOR_ID, show]);
}

async function paint(page, x, y) {
  await page.evaluate(([id, px, py]) => {
    const el = document.getElementById(id);
    if (el) el.style.translate = `${px}px ${py}px`;
  }, [CURSOR_ID, x, y]);
}

/**
 * Glide the pointer from its current position to (x, y) over `ms`, emitting a
 * real mouse move on every step so hover CSS tracks the visible pointer.
 */
export async function glideTo(page, state, x, y, ms = 620) {
  await ensureCursor(page);
  await showCursor(page, true);
  const steps = Math.max(2, Math.round((ms / 1000) * 30)); // ~30 samples/sec
  const [x0, y0] = [state.x, state.y];
  for (let i = 1; i <= steps; i++) {
    const t = ease(i / steps);
    const nx = x0 + (x - x0) * t;
    const ny = y0 + (y - y0) * t;
    await page.mouse.move(nx, ny);
    await paint(page, nx, ny);
    await page.waitForTimeout(Math.round(ms / steps));
  }
  state.x = x;
  state.y = y;
}

/** Center of an element, or throw naming the selector that never appeared. */
export async function centerOf(locator, label) {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`cursor: "${label}" has no bounding box (not visible?)`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Glide to an element and click it, with a visible press animation. */
export async function glideClick(page, state, locator, label, ms = 620) {
  const { x, y } = await centerOf(locator, label);
  await glideTo(page, state, x, y, ms);
  await page.evaluate((id) => {
    const el = document.getElementById(id);
    if (el) el.dataset.down = '1';
  }, CURSOR_ID);
  await page.waitForTimeout(110);
  await locator.click({ timeout: 15000 });
  await page.evaluate((id) => {
    const el = document.getElementById(id);
    if (el) el.dataset.down = '0';
  }, CURSOR_ID);
  await page.waitForTimeout(140);
}
