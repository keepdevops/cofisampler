/**
 * herocap web UI — top level: app selection, status, running stages, preview.
 *
 * Talks only to /api/*, so it drives any profile without knowing anything about
 * the application behind it.
 */

import { $, el, api, say, state } from './shared.js';
import { renderBeats, wireSave } from './beats.js';
import { wireConnect } from './connect.js';

// ── Apps ────────────────────────────────────────────────────────────────────
async function loadApps(preferDir) {
  state.apps = await api('/api/apps');
  const sel = $('#apps');
  sel.innerHTML = '';
  if (state.apps.length === 0) {
    sel.append(el('option', null, 'no applications yet'));
    sel.disabled = true;
    say('No applications connected. Use “+ connect an application”.');
    return;
  }
  sel.disabled = false;
  for (const a of state.apps) {
    const o = el('option', null, `${a.name}${a.exists ? '' : '  (missing)'}`);
    o.value = a.dir;
    sel.append(o);
  }
  const pick = preferDir && state.apps.some((a) => a.dir === preferDir)
    ? preferDir : state.apps[0].dir;
  sel.value = pick;
  await selectApp(pick);
}

async function selectApp(dir) {
  state.dir = dir;
  state.dirty = false;
  $('#save').disabled = true;
  $('#savenote').textContent = '';
  $('#appurl').textContent = state.apps.find((a) => a.dir === dir)?.url || '';
  $('#log').textContent = '';
  try {
    state.spec = await api(`/api/beats?dir=${encodeURIComponent(dir)}`);
    renderBeats();
    await refreshStatus();
  } catch (err) {
    say(`✗ ${err.message}`);
  }
}

// ── Status + preview ────────────────────────────────────────────────────────
async function refreshStatus() {
  const s = await api(`/api/status?dir=${encodeURIComponent(state.dir)}`);
  const box = $('#status');
  box.innerHTML = '';
  // One wrapper per pair: a flat flex list would space "beats" from "15" as
  // widely as it spaces one metric from the next.
  const add = (k, v, cls) => {
    const pair = el('span', 'pair');
    pair.append(el('span', 'k', k));
    pair.append(el('span', cls || null, v));
    box.append(pair);
  };
  const t = s.timeline;
  if (t) {
    add('beats', String(t.beats));
    add('length', `${t.duration ?? '?'}s`);
    add('degapped', t.degapped ? 'yes' : 'no', t.degapped ? 'good' : 'warn');
    if (t.gaps) add('dead air', `${t.deadAir.toFixed(1)}s`, 'warn');
    add('failures', t.failures.length ? t.failures.join(', ') : 'none',
      t.failures.length ? 'bad' : 'good');
  } else {
    add('timeline', 'none yet — capture first', 'warn');
  }
  add('video', s.files.mp4 ? 'rendered' : 'not rendered', s.files.mp4 ? 'good' : 'warn');
  if (s.files.mp4) {
    // AV1 is the smallest cut and optional; saying it is absent is the only hint
    // that this ffmpeg has no libsvtav1.
    add('av1', s.files.av1 ? 'yes' : 'no', s.files.av1 ? 'good' : 'warn');
    if (!s.files.manifest) {
      add('⚠', 'no dist/manifest.json — re-run render', 'warn');
    }
  }
  renderNarration(s, add);
  renderStartup(s.startup);
  // The stale-cut trap render.sh refuses on, surfaced before you hit it.
  if (s.files.cut && t && !t.degapped) {
    add('⚠', 'a stale degapped cut is present — render will refuse', 'bad');
  }
  await renderPreview(s);
}

/**
 * Narration, when the profile uses it.
 *
 * Which voice spoke a video is not visible in the files — every engine ends up
 * as an AAC track — so this reads narrate's own report. Silent when narration
 * was never run, so profiles that do not use it gain no noise.
 *
 * The over-long line count is here rather than only in the narrate log because
 * that log scrolls away, and a line running past its beat is a defect you want
 * to still be told about when you come back to the tab.
 */
function renderNarration(s, add) {
  const n = s.narration;
  if (!n && !s.files.narration) return;
  add('voice', n ? `${n.provider}/${n.voice}` : 'audio present', 'good');
  if (n?.overruns?.length) {
    add('⚠ over-long', n.overruns.join(', '), 'warn');
  }
  // Named separately: the sidecars are what LinkedIn and Cloudflare want, and
  // they are written even when the audio track is not.
  const subs = [s.files.srt && 'srt', s.files.vtt && 'vtt'].filter(Boolean);
  add('subtitles', subs.length ? subs.join(' + ') : 'none', subs.length ? 'good' : 'warn');
}

/**
 * The app's own startup steps. herocap cannot bring someone else's application
 * up — that is per-app knowledge — so the profile declares it and the UI shows
 * it rather than pretending a Capture button is all you need.
 */
function renderStartup(steps) {
  const box = $('#startup');
  box.innerHTML = '';
  if (!steps || steps.length === 0) { box.hidden = true; return; }
  box.hidden = false;
  box.append(el('strong', null, 'Before capturing, bring the app up:'));
  const ol = el('ol');
  for (const st of steps) ol.append(el('li', null, st));
  box.append(ol);
}

/**
 * The rendered video. Which encodes exist is a render-time fact — AV1 needs
 * libsvtav1 — so the source list comes from dist/manifest.json rather than being
 * assumed here. Without a manifest (a dist from before they existed) it falls
 * back to the webm+mp4 pair and says so.
 */
async function renderPreview(s) {
  const box = $('#preview');
  box.innerHTML = '';
  if (!s.files.mp4 && !s.files.webm) {
    box.append(el('p', 'muted small', 'Nothing rendered yet. Run build.'));
    return;
  }
  const q = encodeURIComponent(state.dir);
  // Cache-bust, or a fresh render hides behind the previous one.
  const bust = Date.now();

  let sources = null;
  if (s.files.manifest) {
    try {
      const m = await api(`/dist/manifest.json?dir=${q}&v=${bust}`);
      if (!Array.isArray(m.sources) || m.sources.length === 0) {
        throw new Error('manifest lists no sources');
      }
      sources = m.sources.map((src) => ({
        url: `/dist/${src.src}?dir=${q}&v=${bust}`, type: src.type,
      }));
    } catch (err) {
      // Never silent: the preview still works off the known pair, but the reason
      // the manifest was ignored has to reach the log.
      say(`⚠ dist/manifest.json unusable, previewing the h264/vp9 pair — ${err.message}`);
    }
  }
  if (!sources) {
    sources = [];
    if (s.files.webm) sources.push({ url: `/dist/hero.webm?dir=${q}&v=${bust}`, type: 'video/webm' });
    if (s.files.mp4) sources.push({ url: `/dist/hero.mp4?dir=${q}&v=${bust}`, type: 'video/mp4' });
  }

  const v = document.createElement('video');
  v.controls = true;
  v.preload = 'metadata';
  for (const src of sources) v.append(source(src.url, src.type));
  // The caption track, when narrate wrote one. Appended before the element is
  // in the document so the browser picks it up, and left in the default
  // disabled mode — its text duplicates the burned-in cards, so showing it
  // unasked stacks two copies of every line. The native controls expose it.
  if (s.files.vtt) {
    const t = document.createElement('track');
    t.kind = 'captions';
    t.srclang = 'en';
    t.label = 'English';
    t.src = `/dist/hero.vtt?dir=${q}&v=${bust}`;
    v.append(t);
  }
  box.append(v);
}

function source(src, type) {
  const s = document.createElement('source');
  s.src = src;
  s.type = type;
  return s;
}

// ── Running a stage ─────────────────────────────────────────────────────────
// EventSource cannot POST, so the log is streamed by reading the response body.
function runStage(stage, btn) {
  if (state.running) return;
  if (state.dirty && ['capture', 'build', 'overlay'].includes(stage)) {
    say('⚠ unsaved beat changes — save first, or this runs the beats on disk');
  }
  state.running = true;
  btn.classList.add('running');
  say(`▸ ${stage}`);

  fetch('/api/run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ dir: state.dir, stage }),
  }).then(async (res) => {
    if (!res.ok) {
      throw new Error((await res.json().catch(() => ({}))).error || `${res.status}`);
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const frames = buf.split('\n\n');
      buf = frames.pop();
      for (const f of frames) handleFrame(f);
    }
  }).catch((err) => {
    say(`✗ ${err.message}`);
  }).finally(() => {
    state.running = false;
    btn.classList.remove('running');
    refreshStatus().catch((e) => say(`✗ ${e.message}`));
  });
}

function handleFrame(frame) {
  const ev = /event: (\w+)/.exec(frame);
  const dataLine = frame.split('\n').find((l) => l.startsWith('data: '));
  if (!ev || !dataLine) return;
  let data;
  try { data = JSON.parse(dataLine.slice(6)); } catch { return; }
  if (ev[1] === 'log') say(data);
  if (ev[1] === 'done') say(data.code === 0 ? '✓ done' : `✗ exited ${data.code}`);
}

// ── Wiring ──────────────────────────────────────────────────────────────────
$('#apps').onchange = (e) => selectApp(e.target.value);
for (const b of document.querySelectorAll('#stages button')) {
  b.onclick = () => runStage(b.dataset.stage, b);
}
wireSave();
wireConnect(loadApps);
window.addEventListener('beforeunload', (e) => {
  if (state.dirty) { e.preventDefault(); e.returnValue = ''; }
});

loadApps().catch((err) => say(`✗ ${err.message}`));
