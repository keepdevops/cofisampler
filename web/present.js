/**
 * The narration panel: pick a camera and a microphone, check them, record a take.
 *
 * This is the one stage with a person in it, and until it had a panel it was the
 * one stage the UI could not run at all — the pipeline row went straight from
 * capture to narrate, with the human step reachable only from a terminal.
 *
 * Two things it puts on screen that no log can:
 *
 *   The frame. "Am I in shot?" is a question about pixels, and the check writes
 *   a real frame off the real camera precisely so it can be answered by looking.
 *
 *   The level, as a meter. A microphone that is muted records perfect silence
 *   and exits zero; a number in a scrolled-away log is not how anyone catches
 *   that before giving a take to it.
 */

import { $, el, api, say, state } from './shared.js';
import { runStage } from './runner.js';

/** How the verdict levels colour, using the same classes as the status row. */
const TONE = { ok: 'good', quiet: 'warn', hot: 'warn', unknown: 'warn', silent: 'bad' };

/** Fill the two device pickers. Called once — devices belong to the machine. */
async function loadDevices() {
  const cam = $('#camera');
  const mic = $('#mic');
  let devices;
  try {
    devices = await api('/api/devices');
  } catch (err) {
    say(`✗ could not list capture devices — ${err.message}`);
    return;
  }
  if (devices.error) {
    // Reported where the pickers would have been, not only in the log: empty
    // selects read as "still loading" rather than "this machine has no camera".
    $('#devnote').textContent = devices.error;
    cam.disabled = true;
    mic.disabled = true;
    return;
  }
  const fill = (sel, list, skipScreens) => {
    sel.innerHTML = '';
    sel.append(el('option', null, 'default'));
    for (const d of list) {
      // The screen shows up in the camera list, and recording the screen as the
      // presenter would film the video being played back — a hall of mirrors.
      if (skipScreens && /capture screen/i.test(d.name)) continue;
      const o = el('option', null, `[${d.index}] ${d.name}`);
      o.value = String(d.index);
      sel.append(o);
    }
  };
  fill(cam, devices.video, true);
  fill(mic, devices.audio, false);
}

/** What the panel will pass to the stage. Empty means "let herocap choose". */
function chosen() {
  const args = {};
  if ($('#camera').value) args.camera = $('#camera').value;
  if ($('#mic').value) args.mic = $('#mic').value;
  return args;
}

/**
 * Draw the last check: the frame, the level, and what it means.
 *
 * Absent is its own state and says so — "no check yet" is useful, whereas an
 * empty box is indistinguishable from a panel that failed to render.
 */
function renderCheck(p) {
  const box = $('#checkout');
  box.innerHTML = '';
  if (!p) {
    box.append(el('p', 'muted small', 'No check yet. Run one before you record — '
      + 'a muted microphone records silence without failing.'));
    return;
  }
  if (p.frame) {
    const img = el('img', 'checkframe');
    img.src = p.frame;
    img.alt = 'the last frame the camera delivered during the check';
    box.append(img);
  } else {
    box.append(el('p', 'muted small', 'The camera opened but delivered no frame.'));
  }

  const v = p.verdict || {};
  const row = el('div', 'levelrow');
  const rail = el('div', 'level');
  const fill = el('i', `level__fill ${TONE[v.level] || ''}`);
  // The meter spans the same -60 dB…0 range the terminal meter does, so a level
  // described in one place reads the same in the other.
  const max = p.level?.max;
  fill.style.width = max == null ? '0%'
    : `${Math.max(0, Math.min(1, (max + 60) / 60)) * 100}%`;
  rail.append(fill);
  row.append(rail);
  row.append(el('span', TONE[v.level] || 'muted', v.message || 'not measured'));
  box.append(row);

  const names = [p.camera?.name, p.mic?.name].filter(Boolean).join(' · ');
  if (names) box.append(el('p', 'muted small', names));
}

/**
 * The take itself.
 *
 * `sync` is the field that earns its place: a take aligned by the wall clock
 * instead of by the beep can sit half a second out, and that is invisible in the
 * file, invisible in the preview at a glance, and gone from the log by the time
 * you look. Every caption built from it inherits the error.
 */
function renderTake(t) {
  const box = $('#takeout');
  box.innerHTML = '';
  if (!t) {
    box.append(el('p', 'muted small', 'No take recorded yet.'));
    return;
  }
  const add = (k, v, cls) => {
    const pair = el('span', 'pair');
    pair.append(el('span', 'k', k));
    pair.append(el('span', cls || null, v));
    box.append(pair);
  };
  add('take', t.exists === false ? 'recorded, now missing' : `${(t.duration ?? 0).toFixed(1)}s`,
    t.exists === false ? 'bad' : 'good');
  if (t.attempts > 1) add('attempts', String(t.attempts));
  if (t.sync === 'beep') {
    add('sync', 'beep', 'good');
  } else if (t.sync) {
    add('sync', 'wall clock — may be ~0.5s out', 'warn');
  }
  if (t.mic) add('mic', t.mic);
}

/** Called by app.js on every status refresh. */
export function renderPresent(status) {
  renderCheck(status.preflight);
  renderTake(status.present);
}

export function wirePresent() {
  $('#docheck').onclick = (e) => runStage('check', e.target, chosen());
  $('#dopresent').onclick = (e) => {
    if (!state.dir) return say('✗ no application selected');
    // Said before the screen is taken over, because once it is, this pane is not
    // visible to explain what just happened.
    say('▸ present — a fullscreen window is opening. Talk over the video; '
      + 'R starts the take over, Esc abandons it.');
    runStage('present', e.target, chosen());
  };
  loadDevices().catch((err) => say(`✗ ${err.message}`));
}
