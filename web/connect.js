/**
 * Connecting a new application: probe a URL, show what cofisample found as
 * hotspots over a screenshot, then scaffold a profile from it.
 *
 * The screenshot-with-hotspots approach exists because an iframe would not work:
 * most applications send X-Frame-Options or a frame-ancestors CSP, so the very
 * apps this is for cannot be embedded. A still plus geometry is honest about
 * what it is and works everywhere.
 */

import { $, el, api, say, state } from './shared.js';
import { connectVoiceBody, loadVoicePicker, CONNECT_IDS } from './voice-picker.js';
import { hotspotPlan, hotspotNote, probeFrame } from './hotspots.js';
import { showStep } from './connect-steps.js';
import { wireTourToggle, tourBody, connectLabel } from './connect-tour.js';

// What the connect dialog outlines: the five it can describe without operating
// anything. Exported because the insert-a-beat picker in beats.js draws the
// same hotspots over the same screenshot and widens the set.
export const KINDS = ['buttons', 'inputs', 'tabs', 'scrollables', 'landmarks'];
// The operable four. Only the picker asks for these: the connect dialog is
// display-only, and a checkbox it cannot tick is noise on the still.
export const CONTROL_KINDS = ['checkboxes', 'radios', 'selects', 'ports'];

export function wireConnect(onConnected, { refreshList } = {}) {
  wireTourToggle();
  // Drawn once the dialog opens rather than on page load: /api/voices asks
  // every engine whether it is installed, and a page that may never connect
  // anything should not pay for that. Awaited before the modal so the panel is
  // never a "loading…" select the operator can already choose from.
  $('#connect').onclick = async () => {
    // Refresh the picker without loading beats: a profile connected from the
    // CLI (or another tab) while this page sat idle would otherwise be missing
    // from both the header dropdown and the name suggestions.
    if (refreshList) await refreshList();
    const current = state.apps.find((a) => a.dir === state.dir);
    if (current?.url) $('#url').value = current.url;
    showStep('probe');
    // A clash offer from a previous attempt would otherwise still be sitting
    // there, its Overwrite button pointing at the profile you looked at last.
    $('#clash').hidden = true;
    // Failure here already says so in the log and leaves the panel reading
    // "could not load voices" — a dialog that refuses to open because the
    // OPTIONAL voice picker could not draw would be the worse bug.
    await loadVoicePicker(CONNECT_IDS);
    $('#dlg').showModal();
  };
  for (const id of ['#probeclose', '#captureclose']) {
    const btn = $(id);
    if (btn) btn.onclick = () => $('#dlg').close();
  }
  $('#doprobe').onclick = doProbe;
  $('#doconnect').onclick = () => doConnect(onConnected);
  // Forward off the capture, back onto it, and out to the URL form. The
  // summary moves with you: on the setup step it says which app you are
  // configuring, and it is where a failed scaffold reports why.
  $('#tosetup').onclick = (e) => {
    e.preventDefault();
    $('#setupsum').textContent = recap;
    showStep('setup');
  };
  $('#tocapture').onclick = (e) => { e.preventDefault(); showCapture(); };
  $('#setupthumb').onclick = () => showCapture();
  $('#lookagain').onclick = (e) => { e.preventDefault(); showStep('probe'); };
}

/** What the capture step said, repeated on the setup step. */
let recap = '';

/**
 * The capture step, with its picture redrawn as it appears.
 *
 * Not on probe: hotspots are placed against the laid-out width of the
 * screenshot, and a panel that is `hidden` measures zero. Drawing before the
 * step is visible produces an empty frame and a note claiming every control in
 * the application is off-screen.
 */
function showCapture() {
  return showStep('capture', { onShow: () => redraw?.() });
}

async function doProbe(e) {
  e.preventDefault();
  const url = $('#url').value.trim();
  if (!url) return;
  const btn = $('#doprobe');
  btn.disabled = true;
  btn.textContent = 'looking…';
  try {
    state.probe = await api('/api/probe', {
      method: 'POST',
      body: JSON.stringify({ url, settle: $('#settle').value }),
    });
    showProbe(state.probe);
  } catch (err) {
    // An unreachable app is the common case here (nothing running on that port),
    // so say exactly what happened instead of an empty picker.
    $('#probesum').textContent = `✗ ${err.message}`;
    $('#shotwrap').innerHTML = '';
    redraw = null;
    showCapture();
  } finally {
    btn.disabled = false;
    btn.textContent = 'Look at it';
  }
}

function showProbe(p) {
  const counts = KINDS.map((k) => `${(p[k] || []).length} ${k}`).join(' · ');
  const waited = p.settleMs != null ? ` after ${p.settleMs / 1000}s` : '';
  const kind = p.driver === 'imgui' ? 'native ImGui  ·  ' : '';
  const ready = p.ready != null ? ` — ready: ${p.ready}` : '';
  // The recap the setup step shows. Two things the capture step's line has are
  // dropped: the "try a longer settle" advice, which is only actionable next to
  // the picture, and the kinds that came back empty. "0 checkboxes" is worth
  // saying where you are judging whether the probe worked, and is noise where
  // you are naming the profile.
  const found = KINDS.filter((k) => (p[k] || []).length)
    .map((k) => `${p[k].length} ${k}`).join(' · ');
  recap = `${kind}${p.title || p.url}${ready} — ${found || 'nothing found'}`;
  $('#probesum').textContent = `${kind}${p.title || p.url}${ready}${waited} — ${counts}`;
  const total = KINDS.reduce((a, k) => a + (p[k] || []).length, 0);
  if (total <= 2 && p.driver !== 'imgui') {
    $('#probesum').textContent += ' — try a longer settle time';
  }
  // A native app has no hostname worth scaffolding under. Prefill the binary
  // name Look at it already saw, unless the operator has typed something.
  if (p.suggestedName && !$('#name').value.trim()) $('#name').value = p.suggestedName;

  // The thumbnail on the setup step, from the same data URL — no second
  // request, and no second scaled copy to keep in step with the first. Hidden
  // when there is no shot: a native window with no Screen Recording permission
  // probes fine and photographs nothing, and an empty frame beside the recap
  // would read as "the capture failed" when only the picture is missing.
  const thumb = $('#setupthumb');
  thumb.hidden = !p.shot;
  thumb.src = p.shot || '';

  const wrap = $('#shotwrap');
  wrap.innerHTML = '';
  redraw = null;
  if (!p.shot) {
    showCapture();
    wrap.append(el('p', 'muted small',
      p.driver === 'imgui'
        ? 'Could not capture the window (Screen Recording permission). The tour still films the native app, not the JSON bridge.'
        : 'no screenshot returned'));
    return;
  }
  const img = document.createElement('img');
  img.src = p.shot;
  img.alt = 'the application as cofisample sees it';
  wrap.append(img);

  const draw = () => drawHotspots(wrap, img, p);
  redraw = draw;
  if (img.complete) draw(); else img.onload = draw;
  // Rects are in probe-viewport pixels, so they must be rescaled if the image
  // is laid out at a different width. Exactly one listener: probing a second
  // time used to add another, and every earlier one kept a detached wrap and
  // image alive to redraw hotspots into a screenshot no longer on the page.
  if (onResize) window.removeEventListener('resize', onResize);
  onResize = draw;
  window.addEventListener('resize', draw);
  showCapture();
}

/** Redraws the current probe's hotspots, or null when there is no picture. */
let redraw = null;

/** The live redraw handler, so re-probing replaces it instead of stacking one. */
let onResize = null;

/**
 * @param wrap  the `.shotwrap` element holding the screenshot
 * @param img   the screenshot `<img>`, already loaded
 * @param p     a probe result (from /api/probe or /api/beat-candidates)
 * @param opts  { kinds = KINDS, onPick(kind, item), isPicked(kind, item) }
 *   `kinds` widens the set past the connect dialog's display-only five.
 *   `onPick` makes each enabled hotspot clickable rather than purely visual;
 *   `isPicked` marks one already chosen — the first port of a connection,
 *   while the second click is still pending.
 */
export function drawHotspots(wrap, img, p, opts = {}) {
  wrap.querySelectorAll('.hot, .hotlabel').forEach((n) => n.remove());
  wrap.parentNode?.querySelectorAll('.hotnote').forEach((n) => n.remove());
  // A redraw before layout, or after the dialog closed, measures zero. That is
  // a layout state and not geometry: counting it would report every control in
  // the app as missing from its own screenshot.
  if (!img.clientWidth) return;
  // No guessed default. hotspots.js refuses a frame it was not given, and a
  // caller that quietly supplies 1600x900 puts every box in the wrong place on
  // the native path, where the frame is the window's real size.
  const frame = probeFrame(p);
  const scale = frame.width > 0 ? img.clientWidth / frame.width : 0;

  const { spots, dropped } = hotspotPlan(p, opts.kinds || KINDS, scale);
  for (const s of spots) {
    const hot = el('div', 'hot');
    hot.dataset.kind = s.kind;
    // A disabled control is shown but marked: it is part of the app, yet a
    // beat aimed at it would sit there until the click timed out.
    if (s.item.disabled) hot.dataset.disabled = '1';
    hot.style.left = `${s.box.left}px`;
    hot.style.top = `${s.box.top}px`;
    hot.style.width = `${s.box.width}px`;
    hot.style.height = `${s.box.height}px`;
    // The full selector, which the label is too short to carry — and the only
    // place the dashed grey box for a disabled control is ever explained.
    hot.title = `${s.kind}: ${s.item.selector || s.item.tag}`
      + (s.item.disabled ? ' (disabled — not clickable)' : '');
    // Only in the picker, and never on a control the app has switched off:
    // a beat aimed at a disabled control can only ever time out.
    if (opts.onPick && !s.item.disabled) {
      hot.classList.add('pickable');
      hot.onclick = () => opts.onPick(s.kind, s.item);
    }
    if (opts.isPicked?.(s.kind, s.item)) hot.classList.add('picked');
    wrap.append(hot);

    // A separate element rather than a ::after on the box: the label is placed
    // in the picture's own coordinates, not its control's, because whether it
    // fits is a question about its neighbours and the frame edge.
    if (s.label?.visible) {
      const lab = el('div', 'hotlabel', s.label.text);
      lab.dataset.kind = s.kind;
      lab.style.left = `${s.label.left}px`;
      lab.style.top = `${s.label.top}px`;
      wrap.append(lab);
    }
  }

  // Say what is not drawn, and why — the summary line above counts controls the
  // picture cannot show, so an operator counting outlines against that number
  // should not have to wonder which of the two is lying. Outside the wrap: it
  // is a caption for the picture, and the wrap now clips to the picture.
  const note = hotspotNote(dropped);
  if (note) wrap.insertAdjacentElement('afterend', el('p', 'muted small hotnote', note));
}

async function doConnect(onConnected, force = false) {
  if (!state.probe) return;
  const btn = $('#doconnect');
  btn.disabled = true;
  // A tour walks the application and takes minutes; "scaffolding…" reads as the
  // one-page-load version and makes a working run look hung.
  btn.textContent = force ? 'overwriting…'
    : ($('#dotour')?.checked ? 'touring the app…' : 'scaffolding…');
  $('#clash').hidden = true;
  try {
    const out = await api('/api/connect', {
      method: 'POST',
      body: JSON.stringify({
        url: state.probe.url,
        name: $('#name').value.trim() || undefined,
        probe: state.probe,
        driver: state.probe.driver,
        // The tour options. Sent only when the tour is asked for, so the plain
        // path stays exactly the one-page-load scaffold it always was.
        ...(tourBody()),
        // The voice, on both paths — it is a property of the profile being
        // written, not of the walk. Absent keys when nothing was chosen, so an
        // untouched picker scaffolds the same stock narration block as before.
        ...connectVoiceBody(),
        force,
      }),
    });
    $('#dlg').close();
    await onConnected(out.dir);
    say(`✓ ${force ? 'overwrote' : 'connected'} "${out.name}" — ${out.beats} beats scaffolded`);
    // What each lap was worth, and whether it stopped early. Without this the
    // agent is indistinguishable from a slow tour.
    for (const l of out.laps || []) {
      say(`  lap ${l.lap}: score ${l.score}`
        + (l.changed?.screens?.length ? ` — new screens: ${l.changed.screens.join(', ')}` : ''));
    }
    if (out.stopped === 'plateau') say('  · stopped early — a lap stopped finding anything new');
    // The notes say what could NOT be scaffolded; surfacing them is the point.
    for (const n of out.notes || []) say(`  · ${n}`);
  } catch (err) {
    // The setup step, not the capture step: that is the screen the button is
    // on, and a reason written onto a panel you cannot see is no reason at all.
    $('#setupsum').textContent = `✗ ${err.message}`;
    // A name clash is the one failure with obvious next moves, so it gets them
    // rather than leaving you to delete files by hand and probe again.
    if (err.body?.exists) offerClash(err.body, onConnected);
  } finally {
    btn.disabled = false;
    btn.textContent = connectLabel();
  }
}

/**
 * The two ways out of a name clash.
 *
 * Overwriting is deliberately the quiet option and asks first: a scaffold
 * regenerates beats.json, so it discards every caption and timing that was
 * hand-written since — which is most of the work in a profile.
 */
function offerClash(info, onConnected) {
  const row = $('#clash');
  row.hidden = false;

  const open = $('#clashopen');
  open.onclick = async () => {
    $('#dlg').close();
    row.hidden = true;
    // Register even if discovery would have listed it: an existing profile
    // that was never in the registry must still become a picker row, or
    // "open the existing profile" lands on whatever was already selected.
    try {
      await api('/api/apps', {
        method: 'POST',
        body: JSON.stringify({ dir: info.dir, name: info.name }),
      });
    } catch (err) {
      say(`⚠ ${err.message}`);
    }
    await onConnected(info.dir);
    say(`▸ opened the existing "${info.name}" — ${info.dir}`);
  };

  const force = $('#clashforce');
  force.onclick = () => {
    const ok = window.confirm(
      `Overwrite ${info.name}?\n\n${info.clash.join(' and ')} will be regenerated from `
      + 'this probe. Any captions, timings and beats edited since are lost.');
    if (ok) doConnect(onConnected, true);
  };
}
