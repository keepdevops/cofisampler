/**
 * The beat list: reorder, retime, recaption, re-narrate, remove.
 *
 * Deliberately limited to the fields it is safe to edit blind. A beat's
 * `action` and `selector` are load-bearing — change those in beats.json where
 * you can see the whole shape — so this panel does not offer them.
 */

import { $, el, api, say, state, markDirty } from './shared.js';
import { readNarration, writeNarration } from './beats-fields.js';
import { renderTourMap } from './tour-map.js';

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
      toolBtn('✕', 'remove this beat', false, () => {
        beats.splice(i, 1);
        markDirty();
        renderBeats();
      }),
    );
    head.append(tools);
    li.append(head);

    const cap = el('input', 'caption');
    cap.value = b.caption || '';
    cap.placeholder = 'caption shown over this beat';
    cap.oninput = () => { b.caption = cap.value; markDirty(); };
    li.append(cap);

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

    const muteLab = el('label', 'pick check');
    mute.onchange = () => {
      nar.disabled = mute.checked;
      writeNarration(b, { text: nar.value, silent: mute.checked });
      markDirty();
    };
    muteLab.append(mute, document.createTextNode(' silent'));
    muteLab.title = 'Do not speak this beat — title cards and holds that only need the caption';
    row.append(muteLab);
    li.append(row);

    list.append(li);
  });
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
  const out = await api('/api/beats', {
    method: 'PUT',
    body: JSON.stringify({ dir: state.dir, spec: state.spec }),
  });
  state.dirty = false;
  $('#save').disabled = true;
  // Naming the backup is what makes it an undo. A .bak nobody is told about
  // is a file on disk, not a way back from having removed the wrong beat.
  $('#savenote').textContent = `saved ${out.beats} beats — previous kept as beats.json.bak`;
  return out;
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
