// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The writer registry — the seam that keeps the dialogue a swap, not a rewrite.
 *
 * Deliberately the same shape as compute/tts/index.mjs, because it is the same
 * problem: something app-specific has to be produced, there is a free offline
 * way and a better paid one, and nothing upstream should know which ran.
 *
 * A writer module exports:
 *   name                       identifier used by --writer
 *   available(config)          boolean, checked at call time
 *   unavailableReason(config)  a sentence naming the fix, printed when it is not
 *   write({ digest, plan, name, log }) → Promise<{ lines }>
 *     A line may carry `alternatives: [{ caption?, narration? }]` — other
 *     candidates for the same beat. composeScript ranks them against the
 *     primary and the existing line (compute/script/rank.mjs); a writer that
 *     offers none is ranked against the existing line only.
 *
 * `digest` is what the page said about itself (compute/explore/evidence.mjs), `plan` is
 * what each beat does (compute/script/apply.mjs). Neither carries a selector: a
 * writer's whole job is words, and it is given only what words need.
 */

import * as cloud from './cloud.mjs';
import * as heuristic from './heuristic.mjs';

/**
 * Order matters: 'auto' takes the first available.
 *
 * cloud first because setting an API key is an explicit request for that
 * writer; heuristic second, which is always there and needs nothing.
 */
export const WRITERS = [cloud, heuristic];

export const WRITER_NAMES = WRITERS.map((w) => w.name);

/**
 * Pick a writer.
 *
 * @param requested  a writer name, or 'auto'/null to choose by availability.
 * @throws naming the fix. Falling back from the cloud writer to the offline one
 *         without saying so would hand back plainer copy than was asked for,
 *         with nothing to explain why — the same quiet substitution the voice
 *         provider refuses.
 */
export function resolveWriter(requested, config = {}) {
  // A writer OBJECT, the way compute/llm/index.mjs takes an engine object: a
  // profile can supply its own, and a test can supply one that needs no key.
  if (requested && typeof requested === 'object') {
    if (!requested.name || !requested.write) {
      throw new Error('script: a custom writer needs { name, write } — see compute/script/index.mjs');
    }
    return { available: () => true, unavailableReason: () => 'custom writer', ...requested };
  }

  const want = requested && requested !== 'auto' ? String(requested) : null;

  if (want) {
    const chosen = WRITERS.find((w) => w.name === want);
    if (!chosen) {
      throw new Error(
        `script: unknown writer "${want}". One of: ${WRITER_NAMES.join(', ')}, auto`);
    }
    if (!chosen.available(config)) {
      throw new Error(
        `script: writer "${want}" is not usable here — ${chosen.unavailableReason(config)}`);
    }
    return chosen;
  }

  const found = WRITERS.find((w) => w.available(config));
  /* c8 ignore next 4 — heuristic is always available, so this is unreachable
     unless a future writer is added ahead of it and the list is misordered. */
  if (!found) {
    throw new Error('script: no usable writer.\n'
      + WRITERS.map((w) => `  ${w.name}: ${w.unavailableReason(config)}`).join('\n'));
  }
  return found;
}
