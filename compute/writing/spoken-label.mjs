// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * A label a viewer may read or hear — or null when it is only an identity.
 *
 * Two kinds of label are identities, not names, and both used to reach the
 * picture: plan-controls falls back to a port's SELECTOR when it has no node or
 * text, and the probe names an icon-only node by its POSITION ("node@312,140")
 * so connections can be planned at all. Both are right for keying a graph and
 * wrong in a caption — a hero video once read
 * "div.cf-node__handle.source:nth-of-type(2) →".
 *
 * Called where text leaves for a writer or the screen, never where labels are
 * stored: path-attempt keys remembered graphs by the raw label, and rewriting
 * it would orphan every attempt already scored.
 */

/** "node", or "node@x,y" — what compute/explore/probe-controls.mjs's nodeOf() falls back to. */
const POSITIONAL = /^node(@-?\d+,-?\d+)?$/;

/**
 * @param {unknown} label     the stored label
 * @param {string} [selector] the element's selector, which a label may equal
 * @returns {string|null}
 */
export function spokenLabel(label, selector) {
  const s = String(label ?? '').trim();
  if (!s) return null;
  if (selector && s === selector) return null;
  if (POSITIONAL.test(s)) return null;
  return s;
}
