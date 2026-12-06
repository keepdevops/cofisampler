// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The tour half of the connect form.
 *
 * Returns {} when the box is unticked, which is what keeps the original
 * behaviour byte-identical: no tour key, no tour on the server.
 */
/**
 * What the scaffold button says. The button names the action rather than staying
 * "Scaffold": a tour opens several screens of a live application and the button
 * is the last place to say so before it happens.
 *
 * A function rather than two string literals because `doConnect` has to put the
 * label back when a scaffold fails, and a second literal there said "Scaffold
 * this profile" over a ticked tour box — the button disagreeing with the
 * checkbox about what pressing it would do.
 */
function connectLabel() {
  return $('#dotour')?.checked ? 'Tour this app and build a profile' : 'Scaffold this profile';
}

function wireTourToggle() {
  const box = $('#dotour');
  if (!box) return;
  const sync = () => {
    const opts = $('#touropts');
    if (opts) opts.hidden = !box.checked;
    const go = $('#doconnect');
    if (go) go.textContent = connectLabel();
  };
  box.onchange = sync;
  sync();
}

function tourBody() {
  if (!$('#dotour')?.checked) return {};
  const val = (id) => ($(id)?.value || '').trim() || undefined;
  return {
    tour: true,
    target: val('#target'),
    writer: val('#writer'),
    tone: val('#tone'),
    // Blank is "the default", not zero: a 0 would be refused by the server.
    maxHold: val('#maxhold') ? Number(val('#maxhold')) : undefined,
    maxScreens: Number($('#maxscreens')?.value) || undefined,
    // Positive checkbox: following grids is the default, matching the engine.
    noFollowButtons: $('#followbuttons') ? !$('#followbuttons').checked : false,
    noPress: !!$('#nopress')?.checked,
    deep: !!$('#deep')?.checked,
    llmExplore: !!$('#llmexplore')?.checked,
    llmPath: !!$('#tourllmpath')?.checked,
    readHelp: !!$('#readhelp')?.checked,
    path: val('#path'),
    pathOnly: Boolean(val('#path')),
    refuse: val('#refuse'),
    ...llmConnectBody({
      url: $('#tourllmurl')?.value,
      model: $('#tourllmmodel')?.value,
      engine: $('#tourllmengine')?.value,
    }),
  };
}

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
import { llmConnectBody } from './llm-fields.js';
import { connectVoiceBody, loadVoicePicker, CONNECT_IDS } from './voice-picker.js';
import { drawable, hotLabel, hotTitle, hiddenCounts, hiddenNote, roomForLabel }
  from './hotspots.js';

export const KINDS = ['buttons', 'inputs', 'tabs', 'scrollables', 'landmarks'];
// The controls collectControls() (compute/explore/probe-controls.mjs) reports that collect()
// does not: not buttons, but what an application is actually OPERATED with.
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
    $('#probeout').hidden = true;
    $('#probeform').hidden = false;
    // A clash offer from a previous attempt would otherwise still be sitting
    // there, its Overwrite button pointing at the profile you looked at last.
    $('#clash').hidden = true;
    // Failure here already says so in the log and leaves the panel reading
    // "could not load voices" — a dialog that refuses to open because the
    // OPTIONAL voice picker could not draw would be the worse bug.
    await loadVoicePicker(CONNECT_IDS);
    $('#dlg').showModal();
  };
  $('#probeclose').onclick = () => $('#dlg').close();
  $('#doprobe').onclick = doProbe;
  $('#doconnect').onclick = () => doConnect(onConnected);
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
    $('#probeout').hidden = false;
    $('#shotwrap').innerHTML = '';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Look at it';
  }
}

function showProbe(p) {
  $('#probeform').hidden = true;
  $('#probeout').hidden = false;
  const counts = KINDS.map((k) => `${(p[k] || []).length} ${k}`).join(' · ');
  const waited = p.settleMs != null ? ` after ${p.settleMs / 1000}s` : '';
  const kind = p.driver === 'imgui' ? 'native ImGui  ·  ' : '';
  const ready = p.ready != null ? ` — ready: ${p.ready}` : '';
  // What the counts promise and what the picture can show are different
  // numbers on any page longer than the viewport. Saying so is cheaper than
  // an operator concluding the probe missed half the app.
  const hidden = hiddenNote(hiddenCounts(p, KINDS));
  $('#probesum').textContent = `${kind}${p.title || p.url}${ready}${waited} — ${counts}${hidden}`;
  const total = KINDS.reduce((a, k) => a + (p[k] || []).length, 0);
  if (total <= 2 && p.driver !== 'imgui') {
    $('#probesum').textContent += ' — try a longer settle time';
  }
  // A native app has no hostname worth scaffolding under. Prefill the binary
  // name Look at it already saw, unless the operator has typed something.
  if (p.suggestedName && !$('#name').value.trim()) $('#name').value = p.suggestedName;

  const wrap = $('#shotwrap');
  wrap.innerHTML = '';
  if (!p.shot) {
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
  if (img.complete) draw(); else img.onload = draw;
  // Rects are in probe-viewport pixels, so they must be rescaled if the image
  // is laid out at a different width.
  window.addEventListener('resize', draw);
}

/**
 * @param wrap  the `.shotwrap` element holding the screenshot
 * @param img   the screenshot `<img>`, already loaded
 * @param p     a probe result (from /api/probe or /api/beat-candidates)
 * @param opts  { kinds = KINDS, onPick(kind, item), isPicked(kind, item) }
 *   `kinds` lets a caller widen the set past the display-only connect dialog's
 *   five (e.g. + CONTROL_KINDS, for the insert-a-beat picker). `onPick`, when
 *   given, makes each enabled hotspot clickable instead of purely visual.
 *   `isPicked`, when given, marks a hotspot as already-selected — used for the
 *   first port of a connection while the second click is still pending.
 */
export function drawHotspots(wrap, img, p, opts = {}) {
  const kinds = opts.kinds || KINDS;
  wrap.querySelectorAll('.hot').forEach((n) => n.remove());
  const scale = img.clientWidth / (p.viewport?.width || 1600);
  for (const kind of kinds) {
    for (const item of p[kind] || []) {
      // The shot is the viewport; the rects are not. See hotspots.js.
      if (!drawable(item.rect, p.viewport)) continue;
      const r = item.rect;
      const hot = el('div', 'hot');
      hot.dataset.kind = kind;
      // A 30px navbar button wearing its label covers itself. The tooltip
      // still has it, and more besides.
      if (roomForLabel(r.w * scale)) hot.dataset.label = hotLabel(item);
      hot.style.left = `${r.x * scale}px`;
      hot.style.top = `${r.y * scale}px`;
      hot.style.width = `${r.w * scale}px`;
      hot.style.height = `${r.h * scale}px`;
      // The label sits above its box, so a control at the top of the page hangs
      // it over the edge of the picture — where the wrapper now clips it away
      // entirely. Those few wear it inside the box instead.
      if (r.y * scale < 18) hot.dataset.labelinside = '1';
      // A disabled control is shown but marked: it is part of the app, yet a
      // beat aimed at it would sit there until the click timed out.
      if (item.disabled) hot.dataset.disabled = '1';
      hot.title = hotTitle(kind, item);
      if (opts.onPick && !item.disabled) {
        hot.classList.add('pickable');
        hot.onclick = () => opts.onPick(kind, item);
      }
      if (opts.isPicked?.(kind, item)) hot.classList.add('picked');
      wrap.append(hot);
    }
  }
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
    $('#probesum').textContent = `✗ ${err.message}`;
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
