// @ts-check
/**
 * Args and copy for Walk the app again / Forget lessons.
 *
 * Both overwrite the last cut at the length the Re-cut chips picked, instead
 * of leaving beats.json (and the last video's length and captions) in place.
 * `.js` rather than `.mjs`: the web server maps .js to text/javascript.
 */

import { llmSpawnArgs } from './llm-fields.js';

/** @param {{ url?: string, model?: string, engine?: string }} [o] */
function writerLlm({ url, model, engine } = {}) {
  // matrix-safe lists local_mlx_agent on :9000. That is not a chat writer.
  if (/_agent$/i.test(String(model || ''))) return {};
  return llmSpawnArgs({ url, model, engine });
}

/** The length the next walk should fit to. A chip pick beats the last video. */
/** @param {{ wantTarget?: string, preset?: string, presets?: { label?: string, target?: string }[] }} [o] */
export function chosenTarget({ wantTarget, preset, presets } = {}) {
  if (wantTarget) return wantTarget;
  if (preset) return preset;
  const list = presets || [];
  const minute = list.find((p) => p.target === '1:00' || p.label === '1:00');
  return minute?.target || list[0]?.target || '1:00';
}

export function lengthLabel(target, presets) {
  const hit = (presets || []).find((p) => p.target === target);
  return hit?.label || target;
}

/**
 * Body `/api/run` will pass through OPTIONS into `agent` argv.
 *
 * `force` is what lets the scaffold replace beats.json. `target` is the chip
 * they picked — without it a tour logs "no --target" and keeps the last
 * length. `writer` rewrites captions so the last narrative does not survive.
 * @param {{ laps?: number, build?: boolean, target?: string, url?: string, model?: string,
 *   llmPath?: boolean, engine?: string }} [o]
 */
export function walkSpawnArgs({ laps, build, target, url, model, llmPath, engine } = {}) {
  if (!target) {
    throw new Error('Walk needs a length — pick one of the Re-cut chips');
  }
  const llm = writerLlm({ url, model, engine });
  return {
    laps: laps ?? 3,
    build: !!build,
    force: true,
    target,
    writer: llm.llm ? 'auto' : 'heuristic',
    ...llm,
    ...(llmPath ? { 'llm-path': true } : {}),
  };
}

/** Confirm copy: both buttons throw away the last video and rewrite captions. */
/** @param {{ action?: string, label?: string }} [o] */
export function recutConfirm({ action, label } = {}) {
  const at = label || 'the length you picked';
  if (action === 'forget') {
    return `Forget lessons, drop the old video, and walk the app again at ${at} with new captions?\n\n`
      + 'The previous learned store is kept as a .bak. work/ and dist/ are deleted.';
  }
  return `Overwrite this app's beats and drop the last video, then walk again at ${at} with new captions?\n\n`
    + 'The last cut in work/ and dist/ is deleted. Hand-edited captions will not survive.';
}
