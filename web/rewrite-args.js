// @ts-check
/**
 * The writer + tone pair, as both forms that offer it use it: the connect
 * tour's More options, and Advanced → Rewrite the captions.
 *
 * A tone is a brief for a model. The offline writer writes the same lines under
 * every tone, so `tour` and `script` both refuse the pair — correctly, but only
 * after the button was pressed. The select is disabled instead, so the form
 * cannot hold a combination the CLI will throw at.
 * `.js` rather than `.mjs`: the web server maps .js to text/javascript.
 */

import { llmSpawnArgs } from './llm-fields.js';

/** Writers that call a model, and so can write in a tone. */
const MODEL_WRITERS = new Set(['auto', 'cloud']);

export function toneUsable(writer) {
  return MODEL_WRITERS.has(String(writer || ''));
}

/**
 * Enable the tone select only beside a model writer, and clear it when it is
 * disabled — a disabled select still holding "punchy" would still be sent.
 *
 * @param writerSel  the writer <select>
 * @param toneSel    the tone <select>
 * @param note       optional element that says why the tone is off
 */
export function syncTone(writerSel, toneSel, note) {
  if (!writerSel || !toneSel) return;
  const ok = toneUsable(writerSel.value);
  toneSel.disabled = !ok;
  if (!ok) toneSel.value = '';
  if (note) note.textContent = ok ? '' : 'A pitch needs an LLM writer — the offline one ignores it.';
}

export function wireTone(writerSel, toneSel, note) {
  if (!writerSel || !toneSel) return;
  writerSel.addEventListener('change', () => syncTone(writerSel, toneSel, note));
  syncTone(writerSel, toneSel, note);
}

/**
 * Body `/api/run` passes through OPTIONS into `script` argv.
 *
 * `fromTake` rewrites from what the last recording filmed (work/effects.json)
 * instead of re-reading the app, so it works with the app down. `overwrite`
 * only means anything there: the plain re-read already keeps hand edits.
 * @param {{ writer?: string, tone?: string, fromTake?: boolean, overwrite?: boolean,
 *   url?: string, model?: string, engine?: string }} [o]
 */
export function rewriteSpawnArgs({ writer, tone, fromTake, overwrite, url, model, engine } = {}) {
  const w = writer || 'auto';
  if (tone && !toneUsable(w)) {
    throw new Error(`A "${tone}" pitch needs an LLM writer — pick an LLM writer, or no pitch`);
  }
  return {
    writer: w,
    ...(tone ? { tone } : {}),
    ...(fromTake ? { 'from-take': true } : {}),
    ...(fromTake && overwrite ? { overwrite: true } : {}),
    ...(toneUsable(w) ? llmSpawnArgs({ url, model, engine }) : {}),
  };
}
