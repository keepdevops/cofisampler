// @ts-check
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
 * Narrow a roster to one gender — or, on an engine that publishes none, to
 * everything.
 *
 * The no-op is the point. `say` ships 184 voices and no gender for any of
 * them; a filter that honoured "female" there would empty the list and look
 * like it had worked. Nothing is ever hidden for a fact we do not have.
 */
export function filterVoices(voices, gender) {
  const want = String(gender || 'any').toLowerCase();
  if (want === 'any' || want === '') return voices;
  if (genderState(voices).inert) return voices;
  return voices.filter((v) => v.gender === want);
}

/**
 * Whether the gender control can do anything here, and what to say if not.
 *
 * It stays VISIBLE either way: a control that appears and disappears as you
 * switch provider reads as a bug, so this reports inertness rather than
 * absence.
 */
export function genderState(voices) {
  const roster = voices || [];
  const known = roster.some((v) => v.gender === 'female' || v.gender === 'male');
  if (known) return { inert: false, reason: null };
  if (roster.length === 0) {
    // Empty is a different fact than "no genders": it means this engine
    // cannot enumerate its voices at all (ElevenLabs ids, for one), and the
    // free-text input's own placeholder already says so. Asserting "does not
    // publish genders" here would be a claim about a roster that was never
    // seen — so this carries no reason, and the caller leaves the note blank.
    return { inert: true, reason: null };
  }
  return { inert: true, reason: 'this engine does not publish voice genders' };
}

/**
 * The visible text for one voice's <option> — id plus the facts we have
 * about it. The VALUE stays the bare id (that is what `--voice` takes);
 * only the label carries gender and locale. "unknown" is printed rather
 * than omitted — say's 184 voices are all unknown gender and still get
 * listed and chosen exactly like a known one, never hidden for a fact we
 * do not have.
 */
export function voiceLabel(v) {
  const gender = v.gender || 'unknown';
  return v.locale ? `${v.id} — ${gender}, ${v.locale}` : `${v.id} — ${gender}`;
}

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
      // Carried through so the picker can preselect the engine's own default
      // instead of guessing (see selectedVoiceId) — dropping this is what let
      // Re-voice silently override `say`'s Samantha with the alphabetically
      // first installed voice.
      defaultVoice: p.defaultVoice ?? null,
    };
  });
}

/**
 * Which voice id, if any, the select should preselect.
 *
 * Preferring the engine's own default over "just pick the first one" is the
 * whole fix: before voices carried gender, an untouched free-text input sent
 * nothing and the provider's own default voice was used. Picking `shown[0]`
 * instead silently changed the voice a plain Re-voice produces. When the
 * roster does not contain the default (or there is no default, or gender
 * filtering excluded it), this returns null rather than guessing — an empty
 * selection means "let the engine decide", the old behaviour.
 */
export function selectedVoiceId(roster, defaultVoiceId) {
  if (!defaultVoiceId) return null;
  return roster.some((v) => v.id === defaultVoiceId) ? defaultVoiceId : null;
}

/**
 * The {provider, voice} a picker's controls currently say.
 *
 * Pure, because it encodes the one rule both panels have to agree on:
 * syncVoice() toggles `hidden` on exactly one of the select and the input, and
 * reading the other returns the stale value of a control nobody can see. An
 * empty choice is null rather than '' — empty means "let the engine decide"
 * (see selectedVoiceId), and an '' written into a profile.mjs would be a
 * pinned voice belonging to no engine.
 *
 * A missing control is no choice at all, not a crash: the connect dialog can
 * be opened on a page whose voice panel never loaded (/api/voices down), and
 * that must scaffold the stock profile rather than take the button down.
 *
 * @param {{ provider?: HTMLSelectElement|null, select?: HTMLSelectElement|null,
 *   input?: HTMLInputElement|null }} [els]  the three elements, any of them absent
 */
export function pickedVoice(els = {}) {
  const provider = els.provider?.value || null;
  const visible = els.select && !els.select.hidden ? els.select : els.input;
  const voice = String(visible?.value || '').trim();
  return { provider, voice: voice || null };
}

/**
 * The speed typed beside the voice, as words per minute, or null for "the
 * profile's". Blank and junk are both null rather than 0 or NaN: the server
 * refuses a rate outside 60–400, and a run refused for a field you left empty
 * would be a puzzle.
 */
export function pickedRate(input) {
  const raw = String(input?.value ?? '').trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isInteger(n) ? n : null;
}

/**
 * The elements one voice panel is made of. Two panels now share this module —
 * Re-voice, and the connect dialog — so the ids are a parameter rather than
 * baked into loadVoicePicker.
 *
 * `run` is the button the panel disables while it has nothing to offer; the
 * connect dialog has none, because its own button is the action and must stay
 * pressable whether or not a voice was chosen.
 */
export const REVOICE_IDS = {
  provider: '#voiceprovider',
  select: '#voiceselect',
  input: '#voicename',
  note: '#voicenote',
  gender: '#voicegender',
  genderNote: '#gendernote',
  run: '#revoice',
  // Re-voice acts on the profile that is open, whose narration block can make
  // an engine available or not (a profile-pinned local model, for one).
  scoped: true,
};

export const CONNECT_IDS = {
  provider: '#connectvoiceprovider',
  select: '#connectvoiceselect',
  input: '#connectvoicename',
  note: '#connectvoicenote',
  gender: '#connectvoicegender',
  genderNote: '#connectgendernote',
  run: null,
  // Unscoped: the profile being connected does not exist yet, so there is no
  // narration block to read and asking about the open one would describe a
  // different application.
  scoped: false,
};

/** The live elements for one panel, or null when its markup is not on the page. */
function panel(ids) {
  const at = (sel) => (sel ? $(sel) : null);
  const els = {
    providerSel: at(ids.provider),
    voiceSelect: at(ids.select),
    voiceInput: at(ids.input),
    note: at(ids.note),
    genderSel: at(ids.gender),
    genderNote: at(ids.genderNote),
    btn: at(ids.run),
  };
  // The three that carry the choice. A page without them is a page without
  // this panel (tests, an older cached index.html) — not an error.
  if (!els.providerSel || !els.voiceInput) return null;
  return els;
}

/** What the connect dialog should send with /api/connect. */
export function connectVoiceBody() {
  const els = panel(CONNECT_IDS);
  if (!els) return {};
  const { provider, voice } = pickedVoice({
    provider: els.providerSel, select: els.voiceSelect, input: els.voiceInput,
  });
  return { ...(provider ? { provider } : {}), ...(voice ? { voice } : {}) };
}

/**
 * Fetch the roster and (re)draw the provider select, the voice datalist and
 * the free-text hint. Split from wireRevoice so app.js can call this again
 * after connecting a different profile, whose narration config can change
 * which engines are available (a profile-pinned voice, for one).
 */
export async function loadVoicePicker(ids = REVOICE_IDS) {
  const els = panel(ids);
  if (!els) return; // page without this panel (tests, older cache)
  const { providerSel, voiceInput, voiceSelect, note, genderSel, genderNote, btn } = els;

  providerSel.innerHTML = '<option value="">loading…</option>';
  providerSel.disabled = true;
  if (btn) btn.disabled = true;
  if (note) note.textContent = '';

  let options;
  try {
    // No profile yet when the connect dialog asks — /api/voices answers the
    // machine's own roster without one, which is exactly what is wanted: the
    // profile being scaffolded cannot pin a voice it has not been given.
    const qs = ids.scoped !== false && state.dir
      ? `?profile=${encodeURIComponent(state.dir)}` : '';
    const report = await api(`/api/voices${qs}`);
    // Shared so the beats panel's role picker does not fetch this twice.
    if (ids.scoped !== false) state.cast = report.cast || [];
    options = voiceOptions(report);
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
  if (btn) btn.disabled = !firstEnabled;
  if (!firstEnabled && note) note.textContent = 'no voice provider is installed here';

  const syncVoice = () => {
    const chosen = options.find((o) => o.value === providerSel.value);
    const roster = chosen?.voices || [];

    // The gender control never disappears — only goes inert, with the
    // reason stated, on a roster (like `say`'s 184) that carries no gender
    // at all. Recomputed per provider, since `local` and `say` differ here.
    if (genderSel) {
      const gs = genderState(roster);
      genderSel.disabled = gs.inert;
      if (gs.inert) genderSel.value = 'any';
      if (genderNote) genderNote.textContent = gs.inert ? (gs.reason || '') : '';
    }

    const shown = filterVoices(roster, genderSel?.value);
    // A select when there is something to choose from; the free-text input
    // only when the engine's own roster came back empty (voices: [] — it
    // cannot enumerate itself, ElevenLabs ids being the case that matters).
    // filtering to zero on a filled roster must never flip this to typing —
    // that would ask you to type a name from a list that does exist.
    const useSelect = roster.length > 0;
    if (voiceSelect) {
      voiceSelect.hidden = !useSelect;
      voiceSelect.innerHTML = '';
      for (const v of shown) {
        const opt = el('option', null, voiceLabel(v));
        opt.value = v.id; // value is the bare id — what --voice actually takes
        voiceSelect.append(opt);
      }
      // Preselect the engine's own default when the (possibly
      // gender-filtered) roster still contains it; otherwise leave nothing
      // selected rather than guessing — see selectedVoiceId.
      const preselect = selectedVoiceId(shown, chosen?.defaultVoice);
      voiceSelect.value = preselect || '';
    }
    voiceInput.hidden = useSelect;
    voiceInput.placeholder = chosen?.freeText
      ? 'type a voice name — this engine cannot list one'
      : 'default voice';
  };
  providerSel.onchange = syncVoice;
  if (genderSel) genderSel.onchange = syncVoice;
  syncVoice();
}

/** Wire the Re-voice button. Reuses runStage, so loading/success/error are
 *  the same convention as every other stage: the button gets `.running`
 *  while the SSE log streams, and the log's final line is ✓ or ✗ — never
 *  ambiguous about which one happened. */
export function wireRevoice() {
  const els = panel(REVOICE_IDS);
  const saveBox = $('#voicesave');
  if (!els || !els.btn) return;
  const { btn, providerSel, voiceInput, voiceSelect } = els;
  btn.onclick = () => {
    // save is opt-in: every Re-voice used to force save:true, so trying a
    // voice always rewrote profile.mjs whether or not you meant to keep it.
    // Trying a voice must cost nothing you have to undo — see the "keep this
    // voice" checkbox beside the button.
    const { provider, voice } = pickedVoice({
      provider: providerSel, select: voiceSelect, input: voiceInput,
    });
    const args = { provider };
    if (saveBox?.checked) args.save = true;
    if (voice) args.voice = voice;
    // For this run only: --save writes provider and voice, never the rate.
    const rate = pickedRate($('#voicerate'));
    if (rate !== null) args.rate = rate;
    runStage('revoice', btn, args);
  };
}
