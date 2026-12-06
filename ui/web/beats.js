// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The beat list: reorder, retime, recaption, re-narrate, remove.
 *
 * Deliberately limited to the fields it is safe to edit blind. A beat's
 * `action` and `selector` are load-bearing — change those in beats.json where
 * you can see the whole shape — so this panel does not offer them.
 */

import { $, el, api, say, state, markDirty } from './shared.js';
import {
  readNarration, writeNarration, writePosition, readVoice, writeVoice,
  CAPTION_SOFT, CAPTION_POSITIONS,
} from './beats-fields.js';
import { renderTourMap } from './tour-map.js';
import { drawHotspots, KINDS, CONTROL_KINDS } from './connect.js';
import { buildInsertedBeat, buildConnectionBeat } from './beat-insert.js';

const PICKABLE_KINDS = [...KINDS, ...CONTROL_KINDS];

export function renderBeats() {
  const list = $('#beatlist');
  list.innerHTML = '';
  const beats = state.spec?.beats || [];
  $('#beatcount').textContent = `(${beats.length})`;
  renderTourMap();

  beats.forEach((b, i) => {
    const li = el('li', 'beat');
    if (b.id) li.dataset.beatId = b.id;
    li.title = b.selector || b.url || '';
    const head = el('header');
    head.append(el('span', 'id', b.id));
    head.append(el('span', 'act', b.action));

    const tools = el('div', 'tools');
    tools.append(
      toolBtn('↑', 'move earlier', i === 0, () => move(i, -1)),
      toolBtn('↓', 'move later', i === beats.length - 1, () => move(i, 1)),
      toolBtn('+', 'insert a beat after this one', false, () => openInsertPicker(b.id, i + 1)),
      toolBtn('✕', 'remove this beat', false, () => {
        beats.splice(i, 1);
        state.structuralDirty = true;
        markDirty();
        renderBeats();
      }),
    );
    head.append(tools);
    li.append(head);

    const cap = el('input', 'caption');
    cap.value = b.caption || '';
    cap.placeholder = `caption shown over this beat (≤${CAPTION_SOFT} chars)`;
    cap.title = `Burned into the picture. Keep to ${CAPTION_SOFT} characters — most feeds autoplay muted.`;
    const capHint = el('span', 'muted small caplen', `${(b.caption || '').length}/${CAPTION_SOFT}`);
    const paintCap = () => {
      const n = (b.caption || '').length;
      capHint.textContent = `${n}/${CAPTION_SOFT}`;
      capHint.classList.toggle('warn', n > CAPTION_SOFT);
    };
    paintCap();
    cap.oninput = () => { b.caption = cap.value; paintCap(); markDirty(); };
    li.append(cap);
    li.append(capHint);

    const spoken = readNarration(b);
    const mute = el('input');
    mute.type = 'checkbox';
    mute.checked = spoken.silent;

    const nar = el('textarea', 'narration');
    nar.rows = 2;
    nar.value = spoken.text;
    nar.placeholder = 'spoken over this beat — blank uses the caption';
    nar.disabled = spoken.silent;
    nar.oninput = () => {
      writeNarration(b, { text: nar.value, silent: mute.checked });
      markDirty();
    };
    li.append(nar);

    const row = el('div', 'row');
    const hold = el('input', 'hold');
    hold.type = 'number';
    hold.step = '0.5';
    hold.min = '0';
    hold.value = b.hold ?? 3;
    hold.oninput = () => { b.hold = Number(hold.value); markDirty(); };
    row.append(el('span', 'muted small', 'hold s'), hold);

    const pos = el('select', 'pos');
    pos.title = 'Captions live in their own strip below the video. right aligns them there; center is a full-frame title plate.';
    for (const name of CAPTION_POSITIONS) {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      pos.append(opt);
    }
    pos.value = CAPTION_POSITIONS.includes(b.position) ? b.position : 'bottom';
    pos.onchange = () => { writePosition(b, pos.value); markDirty(); };
    row.append(el('span', 'muted small', 'caption'), pos);

    const muteLab = el('label', 'pick check');
    mute.onchange = () => {
      nar.disabled = mute.checked;
      writeNarration(b, { text: nar.value, silent: mute.checked });
      markDirty();
    };
    muteLab.append(mute, document.createTextNode(' silent'));
    muteLab.title = 'Do not speak this beat — title cards and holds that only need the caption';
    row.append(muteLab);

    // Hidden entirely on a profile with no cast: a select whose only option
    // is "the profile voice" is a control that does nothing, and a control
    // that does nothing reads as broken.
    const roles = state.cast || [];
    if (roles.length > 0) {
      const voiceLab = el('label', 'pick beatvoice');
      voiceLab.append(document.createTextNode('Voice '));
      const sel = el('select', 'voicerole');
      sel.setAttribute('aria-label', 'Which cast role speaks this beat');
      for (const [value, label] of [['', 'the profile voice'], ...roles.map((r) => [r, r])]) {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = label;
        sel.append(opt);
      }
      sel.value = readVoice(b);
      sel.onchange = () => { writeVoice(b, sel.value); markDirty(); };
      voiceLab.append(sel);
      row.append(voiceLab);
    }

    li.append(row);

    list.append(li);
  });

  const addAtEnd = el('li', 'beat addend');
  const addBtn = el('button', 'ghost', '+ add a beat at the end');
  addBtn.type = 'button';
  addBtn.disabled = beats.length === 0;
  addBtn.onclick = () => openInsertPicker(beats[beats.length - 1]?.id ?? null, beats.length);
  addAtEnd.append(addBtn);
  list.append(addAtEnd);
}

function toolBtn(label, title, disabled, onclick) {
  const b = el('button', null, label);
  b.title = title;
  b.disabled = disabled;
  b.onclick = onclick;
  return b;
}

function move(i, delta) {
  const beats = state.spec.beats;
  const j = i + delta;
  if (j < 0 || j >= beats.length) return;
  [beats[i], beats[j]] = [beats[j], beats[i]];
  markDirty();
  renderBeats();
}

/** Save, and report a refusal rather than losing the edit silently. */
export async function saveBeats() {
  if (!state.dir || !state.spec) throw new Error('Connect an application first.');
  const structural = !!state.structuralDirty;
  const out = await api('/api/beats', {
    method: 'PUT',
    body: JSON.stringify({ dir: state.dir, spec: state.spec, structural }),
  });
  state.dirty = false;
  state.structuralDirty = false;
  $('#save').disabled = true;
  // Naming the backup is what makes it an undo. A .bak nobody is told about
  // is a file on disk, not a way back from having removed the wrong beat.
  $('#savenote').textContent = out.shed?.length
    ? `saved ${out.beats} beats — cleared ${out.shed.join(' and ')}, recapture needed `
      + '(previous kept as beats.json.bak)'
    : `saved ${out.beats} beats — previous kept as beats.json.bak`;
  return out;
}

/**
 * Reach the state after beat `afterId` and offer what's on screen there.
 *
 * @param afterId  the beat this one follows, or null to insert at the start
 * @param atIndex  where in the array to splice the picked beat
 */
async function openInsertPicker(afterId, atIndex) {
  const dlg = $('#insertdlg');
  const sum = $('#insertsum');
  const wrap = $('#insertshotwrap');
  sum.textContent = 'reaching that point in the app…';
  wrap.innerHTML = '';
  dlg.showModal();
  let probe;
  try {
    probe = await api('/api/beat-candidates', {
      method: 'POST',
      body: JSON.stringify({ dir: state.dir, beforeIndex: atIndex }),
    });
  } catch (err) {
    sum.textContent = `✗ ${err.message}`;
    return;
  }
  const counts = PICKABLE_KINDS.map((k) => `${(probe[k] || []).length} ${k}`).join(' · ');
  const basePrompt = `${counts} — click one to add a beat for it, or a port to start a connection`;
  sum.textContent = basePrompt;
  if (!probe.shot) {
    wrap.append(el('p', 'muted small', 'no screenshot returned'));
    return;
  }
  const img = document.createElement('img');
  img.src = probe.shot;
  img.alt = 'the application at this point in the tour';
  wrap.append(img);
  // A connection needs two picks. `pending` holds the first port between the
  // two clicks — nothing else in this dialog needs cross-click state, so it
  // lives locally rather than on `state`.
  let pending = null;
  const draw = () => drawHotspots(wrap, img, probe, {
    kinds: PICKABLE_KINDS,
    isPicked: (kind, item) => kind === 'ports' && item === pending,
    onPick: (kind, item) => {
      if (kind === 'ports') {
        if (pending === item) {
          // Clicking the armed port again cancels it rather than connecting a
          // port to itself.
          pending = null;
          sum.textContent = basePrompt;
          draw();
          return;
        }
        if (!pending) {
          pending = item;
          sum.textContent = `picked ${item.text || item.node || 'a port'} — click a second, different port to connect it to`;
          draw();
          return;
        }
        let beat;
        try {
          beat = buildConnectionBeat(state.spec.beats, afterId, pending, item);
        } catch (err) {
          sum.textContent = `✗ ${err.message}`;
          return;
        }
        state.spec.beats.splice(atIndex, 0, beat);
        state.structuralDirty = true;
        markDirty();
        renderBeats();
        dlg.close();
        return;
      }
      let beat;
      try {
        beat = buildInsertedBeat(state.spec.beats, afterId, kind, item);
      } catch (err) {
        sum.textContent = `✗ ${err.message}`;
        return;
      }
      state.spec.beats.splice(atIndex, 0, beat);
      state.structuralDirty = true;
      markDirty();
      renderBeats();
      dlg.close();
    },
  });
  if (img.complete) draw(); else img.onload = draw;
}

export function wireInsert() {
  $('#insertclose').onclick = () => $('#insertdlg').close();
}

export function wireSave() {
  $('#save').onclick = async () => {
    try {
      await saveBeats();
    } catch (err) {
      $('#savenote').textContent = '';
      say(`✗ save refused: ${err.message}`);
    }
  };
}
