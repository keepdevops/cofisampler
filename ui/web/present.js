// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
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
import { foldInTake } from './present-fold.js';

/** How the verdict levels colour, using the same classes as the status row. */
const TONE = { ok: 'good', quiet: 'warn', hot: 'warn', unknown: 'warn', silent: 'bad' };

/** Fill the two device pickers. Deferred until Advanced opens — listing
 *  cameras via ffmpeg/AVFoundation blocked the whole web server when it hung. */
let devicesAsked = false;
async function loadDevices() {
  if (devicesAsked) return;
  devicesAsked = true;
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
    // An explicit empty value, not just the word. An option with no value
    // attribute reports its text, so "default" was being sent as a device NAME
    // and refused as an unknown device — the one selection that should always
    // work was the one that never did.
    const first = el('option', null, 'default');
    first.value = '';
    sel.append(first);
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

/**
 * Read a number field, or complain about it here rather than at the server.
 *
 * The server refuses an out-of-range value too, but it does so after the button
 * has been pressed and the log has scrolled — and a countdown is spent standing
 * in front of a camera, so being told before the take starts is the difference
 * between a corrected setting and a wasted run.
 */
function intField(sel, label, min, max) {
  const raw = $(sel).value.trim();
  if (raw === '') return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    say(`⚠ ${label} wants a whole number between ${min} and ${max} — using the default`);
    return null;
  }
  return n;
}

/**
 * What the panel will pass to the stage. Absent means "let cofisample choose".
 *
 * The check takes only the three settings that change what it samples: a
 * countdown or a retry budget means nothing to a run that never asks anyone to
 * perform, and the server refuses them for that stage.
 */
function chosen(stage) {
  const args = {};
  if ($('#camera').value) args.camera = $('#camera').value;
  if ($('#mic').value) args.mic = $('#mic').value;
  if ($('#camsize').value) args['camera-size'] = $('#camsize').value;
  if (stage === 'check') return args;

  const countdown = intField('#countdown', 'countdown', 0, 30);
  const takes = intField('#takes', 'runs at it', 1, 10);
  if (countdown != null) args.countdown = countdown;
  if (takes != null) args.takes = takes;
  // Only sent when on: the flags are the non-default, and an absent one is the
  // pipeline's own default rather than a decision this panel made.
  if ($('#noprompter').checked) args['no-prompter'] = true;
  if ($('#nocheck').checked) args['no-check'] = true;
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
  $('#docheck').onclick = (e) => runStage('check', e.target, chosen('check'));
  $('#dopresent').onclick = (e) => {
    if (!state.dir) return say('Connect an application first.');
    const args = chosen('present');
    // Said before the screen is taken over, because once it is, this pane is not
    // visible to explain what just happened.
    say(`▸ present — a fullscreen window is opening in ${args.countdown ?? 3}s. `
      + 'Talk over the video; R starts the take over, Esc abandons it.');
    // The one setting worth repeating at the moment it costs something: a take
    // recorded past a muted microphone is silent, exits zero, and is not
    // discovered until it is played back.
    if (args['no-check']) say('  ⚠ recording without the pre-flight — the microphone is unproven.');
    // A take is not a video until something composites it. `present` writes the
    // clip and points profile.mjs at it; overlay and render are what put it on
    // screen — the third line of the order in compute/present/present.mjs. Running only the
    // first left four takes in one profile's capture/ and none in a video.
    foldInTake(async (stage) => {
      if (stage !== 'present') {
        say(`▸ folding the take into the video — ${stage}`);
      }
      return runStage(stage, e.target, stage === 'present' ? args : undefined);
    });
  };
  // A setting that was changed and then forgotten is a take recorded under it.
  // The summary carries the non-defaults so the panel says what it will do even
  // while it is collapsed.
  for (const sel of ['#countdown', '#takes', '#camsize', '#noprompter', '#nocheck']) {
    $(sel).onchange = summariseOpts;
  }
  summariseOpts();
  const ask = () => loadDevices().catch((err) => say(`✗ ${err.message}`));
  const adv = $('#advanced');
  if (adv) {
    adv.addEventListener('toggle', () => { if (adv.open) ask(); });
    if (adv.open) ask();
  } else {
    ask();
  }
}

/** Put the non-default take settings on the collapsed summary. */
function summariseOpts() {
  const bits = [];
  const countdown = intField('#countdown', 'countdown', 0, 30);
  const takes = intField('#takes', 'runs at it', 1, 10);
  if (countdown != null && countdown !== 3) bits.push(`${countdown}s countdown`);
  if (takes != null && takes !== 3) bits.push(`${takes} runs`);
  if ($('#camsize').value) bits.push($('#camsize').value);
  if ($('#noprompter').checked) bits.push('no prompter');
  if ($('#nocheck').checked) bits.push('no pre-flight');
  const note = $('#optsum');
  note.textContent = bits.length ? ` — ${bits.join(', ')}` : '';
  note.className = $('#nocheck').checked ? 'warn small' : 'muted small';
}
