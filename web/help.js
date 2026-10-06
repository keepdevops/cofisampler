// @ts-check
/**
 * Help dialog: the same topics as `cofisample help <topic>`, loaded from GET /api/help.
 *
 * `.js` rather than `.mjs`: the web server maps .js to text/javascript.
 */

import { $, el, api, say } from './shared.js';

/**
 * Paint the topic nav and the body. `start` is a topic id; missing or unknown
 * falls through to the first topic rather than a blank panel.
 * @param {any[]} topics
 * @param {{ nav?: HTMLElement|null, body?: HTMLElement|null, start?: string }} [o]
 */
export function fillHelp(topics, { nav, body, start } = {}) {
  const n = nav || $('#helptopics');
  const b = body || $('#helpbody');
  if (!n || !b) throw new Error('Help dialog is missing #helptopics or #helpbody');
  if (!Array.isArray(topics) || topics.length === 0) {
    throw new Error('GET /api/help returned no topics');
  }

  const show = (id) => {
    const t = topics.find((x) => x.id === id) || topics[0];
    for (const btn of n.querySelectorAll('button')) {
      btn.classList.toggle('on', btn.dataset.id === t.id);
    }
    b.replaceChildren();
    b.append(el('h3', null, t.title));
    for (const line of t.lines) {
      if (!line) {
        b.append(el('div', 'helpgap'));
        continue;
      }
      b.append(el('p', null, line));
    }
  };

  n.replaceChildren();
  for (const t of topics) {
    const btn = el('button', 'ghost', t.id);
    btn.type = 'button';
    btn.dataset.id = t.id;
    btn.title = t.title;
    btn.onclick = () => show(t.id);
    n.append(btn);
  }
  show(start || topics[0].id);
  return show;
}

export function wireHelp() {
  const btn = $('#help');
  const dlg = $('#helpdlg');
  if (!btn || !dlg) throw new Error('Help control is missing from the page');
  let loaded = null;
  btn.onclick = async () => {
    dlg.showModal();
    try {
      if (!loaded) {
        const payload = await api('/api/help');
        loaded = payload.topics;
      }
      fillHelp(loaded);
    } catch (err) {
      say(`✗ Help did not load: ${err.message}`);
      const body = $('#helpbody');
      if (body) body.textContent = err.message;
    }
  };
}
