/**
 * Choosing a voice to re-voice a cut with, from the browser.
 *
 * `voiceOptions` is pure and unit-tested — no test in this repo executes DOM
 * code (see the header on any web/*.test.mjs), so the mapping from
 * /api/voices' report to picker options has to live where a test can reach it.
 * The DOM wiring sits beside it rather than in app.js, the same split
 * llm-fields.js uses for the LLM picker.
 *
 * Two roster shapes look similar and must not be confused:
 *   - unavailable (not installed) — shown disabled, with the fix in the label
 *   - available but voices: [] — the engine cannot enumerate its own roster
 *     (ElevenLabs voice ids, for one); that means "type a name", never
 *     "this engine has no voices".
 */

import { $, el, say, state, api } from './shared.js';
import { runStage } from './runner.js';

/**
 * Map /api/voices' report into option descriptors for the provider select.
 * Never throws on a missing/malformed report — a picker that cannot draw
 * itself should show an empty list, not take the panel down with it.
 */
export function voiceOptions(report) {
  const providers = report?.providers || [];
  return providers.map((p) => {
    const disabled = !p.available;
    const voices = Array.isArray(p.voices) ? p.voices : [];
    return {
      value: p.name,
      label: disabled ? `${p.name} — unavailable (${p.reason || 'not available'})` : p.name,
      disabled,
      // Only an available engine can be "free text" — an unavailable one is
      // just disabled, not also asking for a name nobody can use yet.
      freeText: !disabled && voices.length === 0,
      voices,
    };
  });
}

/**
 * Fetch the roster and (re)draw the provider select, the voice datalist and
 * the free-text hint. Split from wireRevoice so app.js can call this again
 * after connecting a different profile, whose narration config can change
 * which engines are available (a profile-pinned voice, for one).
 */
export async function loadVoicePicker() {
  const providerSel = $('#voiceprovider');
  const voiceInput = $('#voicename');
  const voiceList = $('#voicelist');
  const note = $('#voicenote');
  const btn = $('#revoice');
  if (!providerSel || !voiceInput || !btn) return; // page without the picker (tests, older cache)

  providerSel.innerHTML = '<option value="">loading…</option>';
  providerSel.disabled = true;
  btn.disabled = true;
  if (note) note.textContent = '';

  let options;
  try {
    const qs = state.dir ? `?profile=${encodeURIComponent(state.dir)}` : '';
    options = voiceOptions(await api(`/api/voices${qs}`));
  } catch (err) {
    // Loading state must never silently become success — an empty select
    // with no message looks exactly like "no voices installed".
    say(`✗ voices: ${err.message}`);
    providerSel.innerHTML = '<option value="">could not load voices</option>';
    if (note) note.textContent = `could not load voices — ${err.message}`;
    return;
  }

  providerSel.innerHTML = '';
  providerSel.disabled = false;
  for (const o of options) {
    const opt = el('option', null, o.label);
    opt.value = o.value;
    opt.disabled = o.disabled;
    providerSel.append(opt);
  }
  const firstEnabled = options.find((o) => !o.disabled);
  if (firstEnabled) providerSel.value = firstEnabled.value;
  btn.disabled = !firstEnabled;
  if (!firstEnabled && note) note.textContent = 'no voice provider is installed here';

  const syncVoice = () => {
    const chosen = options.find((o) => o.value === providerSel.value);
    voiceList.innerHTML = '';
    for (const v of chosen?.voices || []) {
      const opt = el('option', null, null);
      // .id, because a roster entry now carries gender and locale with it.
      opt.value = v.id;
      voiceList.append(opt);
    }
    voiceInput.placeholder = chosen?.freeText
      ? 'type a voice name — this engine cannot list one'
      : (chosen?.voices?.[0] ? `e.g. ${chosen.voices[0].id}` : 'default voice');
  };
  providerSel.onchange = syncVoice;
  syncVoice();
}

/** Wire the Re-voice button. Reuses runStage, so loading/success/error are
 *  the same convention as every other stage: the button gets `.running`
 *  while the SSE log streams, and the log's final line is ✓ or ✗ — never
 *  ambiguous about which one happened. */
export function wireRevoice() {
  const btn = $('#revoice');
  const providerSel = $('#voiceprovider');
  const voiceInput = $('#voicename');
  const saveBox = $('#voicesave');
  if (!btn || !providerSel || !voiceInput) return;
  btn.onclick = () => {
    // save is opt-in: every Re-voice used to force save:true, so trying a
    // voice always rewrote profile.mjs whether or not you meant to keep it.
    // Trying a voice must cost nothing you have to undo — see the "keep this
    // voice" checkbox beside the button.
    const args = { provider: providerSel.value };
    if (saveBox?.checked) args.save = true;
    const voice = voiceInput.value.trim();
    if (voice) args.voice = voice;
    runStage('revoice', btn, args);
  };
}
