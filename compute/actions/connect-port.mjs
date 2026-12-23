// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Find a graph port by the node it belongs to.
 *
 * A connect beat stores two CSS paths. Those paths are unique when the probe
 * ran and stale the moment a sibling mounts — a memory panel, a banner, a
 * loaded graph — and every nth-child index below it moves. The node name on
 * the beat (`fromLabel` / `toLabel`) is what the graph still calls that end.
 *
 * Nothing here invents a selector. The live probe already named each port;
 * this only picks the one whose node matches the beat.
 */

import { collectControls } from '../explore/probe-controls.mjs';
import { collectorArgs } from '../explore/descriptor.mjs';
import { resolveSelectors } from '../explore/selector-rank.mjs';

/**
 * A label the graph itself wrote. A selector, a coordinate, or an empty
 * string is not a name a port can be found by.
 *
 * @param {unknown} label
 * @returns {string|null}
 */
export function usableNodeName(label) {
  if (typeof label !== 'string') return null;
  const t = label.replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (/nth-child|nth-of-type|\[data-|^[.#]/.test(t)) return null;
  if (/^node@\d+,\d+$/.test(t)) return null;
  return t;
}

/**
 * The one port on the node with this name.
 *
 * `side` is `'source'` for the drag's start and `'target'` for its end. A node
 * with a single handle is that handle whichever side was asked for — some
 * editors draw one port and infer direction from where it sits.
 *
 * Two ports that still match after the side filter are refused. Picking the
 * first would film a wire the beat did not name.
 *
 * @param {{ node?: string|null, side?: string|null, selector?: string|null }[]} ports
 * @param {unknown} name
 * @param {'source'|'target'} side
 */
export function pickPortByName(ports, name, side) {
  const want = usableNodeName(name);
  if (!want) return null;
  const named = (ports || []).filter((p) => p?.selector && usableNodeName(p.node) === want);
  if (named.length === 0) return null;
  if (named.length === 1) return named[0];
  const sided = named.filter((p) => p.side === side);
  return sided.length === 1 ? sided[0] : null;
}

/**
 * Re-probe the live page and return a locator for the named node's port.
 *
 * @returns {Promise<import('playwright-core').Locator|null>}
 */
export async function locatorByNodeName(page, label, side) {
  if (!usableNodeName(label)) return null;
  const probe = await page.evaluate(collectControls, collectorArgs({ maxPerKind: 48 }));
  resolveSelectors(probe);
  const picked = pickPortByName(probe.ports, label, side);
  if (!picked?.selector) return null;
  return page.locator(picked.selector).first();
}

/**
 * The port a connect beat means, waiting up to 15s for it to appear.
 *
 * The stored selector is tried first. When it never shows — a path that
 * described yesterday's layout — the node name on the beat is asked of a
 * fresh probe. A beat inside a frame keeps the selector-only path: the
 * collector runs in the main document.
 *
 * @param {import('playwright-core').Page} page
 * @param {import('playwright-core').Page | import('playwright-core').FrameLocator} scope
 * @param {{ id: string, from: string, to: string, fromLabel?: string, toLabel?: string, frame?: unknown }} beat
 * @param {'from'|'to'} which
 */
export async function resolveConnectPort(page, scope, beat, which) {
  const selector = beat[which];
  const label = which === 'from' ? beat.fromLabel : beat.toLabel;
  const side = which === 'from' ? 'source' : 'target';
  const stored = scope.locator(selector).first();
  const started = Date.now();
  let lastErr = null;

  while (Date.now() - started < 15000) {
    try {
      if (await stored.isVisible()) return stored;
    } catch (err) {
      lastErr = err;
    }
    if (!beat.frame) {
      try {
        const named = await locatorByNodeName(page, label, side);
        if (named && await named.isVisible()) return named;
      } catch (err) {
        lastErr = err;
      }
    }
    await page.waitForTimeout(150);
  }

  throw new Error(`beat "${beat.id}": the "${which}" port ${selector} never appeared`
    + (lastErr ? ` — ${lastErr.message}` : ''));
}
