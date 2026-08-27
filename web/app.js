/**
 * cofisample web UI — top level: app selection, status, running stages, preview.
 *
 * Talks only to /api/*, so it drives any profile without knowing anything about
 * the application behind it.
 */

import { $, el, api, say, state } from './shared.js';
import { renderBeats, wireSave, wireInsert } from './beats.js';
import { wireConnect } from './connect.js';
import { renderPresent, wirePresent } from './present.js';
import { wireStages, onAfterRun, runStage } from './runner.js';
import { listedApps, resolvePick } from './apps-list.js';
import { bindLlmFields, llmPicks, fillLlmPicks } from './llm-fields.js';
import { chosenTarget, lengthLabel, walkSpawnArgs, recutConfirm } from './walk-args.js';
import { wireHelp } from './help.js';

// ── Apps ────────────────────────────────────────────────────────────────────
async function fetchApps() {
  state.apps = await api('/api/apps');
  // Fetched once: the offered lengths are a property of cofisample, not of an app.
  if (!state.presets) state.presets = await api('/api/presets');
}

/**
 * Rebuild the header picker and the connect-form name list from `state.apps`.
 *
 * Called after a connect so the new profile is a choice, and when the connect
 * dialog opens so an app registered from the CLI while this tab sat idle is
 * not missing. Does not load beats — the connect button must not wipe the log.
 */
function paintPicker() {
  const sel = $('#apps');
  sel.innerHTML = '';
  const apps = listedApps(state.apps);
  fillNameList(apps);
  if (apps.length === 0) {
    sel.append(el('option', null, 'no applications yet'));
    sel.disabled = true;
    return null;
  }
  sel.disabled = false;
  // A blank first option so the closed select does not look like an app is
  // already chosen. Native selects otherwise pick option 0 — which used to be
  // whichever name sorted first.
  const blank = el('option', null, 'pick an application');
  blank.value = '';
  sel.append(blank);
  for (const a of apps) {
    // Name only: the closed native select is 260px, and "demo-app · 0:36, 5
    // screens" truncated to an empty-looking box. Length lives on the re-cut
    // chips beside it.
    const o = el('option', null, a.name);
    o.value = a.dir;
    o.title = `${a.name}${appShape(a)}`;
    sel.append(o);
  }
  return sel;
}

function fillNameList(apps) {
  const list = $('#appnames');
  if (!list) return;
  list.innerHTML = '';
  for (const a of apps) {
    const o = document.createElement('option');
    o.value = a.name;
    list.append(o);
  }
}

async function rebuildPicker() {
  await fetchApps();
  const sel = paintPicker();
  if (!sel) {
    showStudio(false);
    return;
  }
  const pick = resolvePick(state.apps, state.dir);
  sel.value = pick || '';
  showStudio(!!pick);
}

async function loadApps(preferDir) {
  await fetchApps();
  const sel = paintPicker();
  if (!sel) {
    showStudio(false);
    return;
  }
  const pick = resolvePick(state.apps, preferDir);
  sel.value = pick || '';
  if (preferDir && !pick) say(`⚠ no connected application called "${preferDir}"`);
  await selectApp(pick);
}

function showStudio(on) {
  const welcome = $('#welcome');
  const main = $('#main');
  if (welcome) welcome.hidden = on;
  if (main) main.hidden = !on;
}

/** "  ·  1:15, 5 screens" — the shape of an app's video, for the picker. */
function appShape(a) {
  if (!a.exists || a.error) return '';
  const bits = [];
  if (a.length) bits.push(a.length);
  if (a.screens) bits.push(`${a.screens} screen${a.screens === 1 ? '' : 's'}`);
  return bits.length ? `  ·  ${bits.join(', ')}` : '';
}

/**
 * The one-click re-cuts, and the length Walk / Forget will overwrite at.
 *
 * Re-fitting needs no capture — it re-times beats.json — so offering it per app
 * is offering the thing you would otherwise run a command for. The chip they
 * last picked is selected even when it already matches the video, because Walk
 * and Forget use that pick instead of the last cut's measured length.
 */
async function renderLengths(app) {
  const box = $('#lengths');
  if (!box) return;
  box.innerHTML = '';
  if (!app?.exists || app.error) return;

  const chosen = state.wantTarget || app.preset || null;
  box.append(el('span', 'muted small', 'Re-cut to:'));
  for (const p of state.presets || []) {
    const isNow = app.preset === p.target;
    const isChosen = chosen === p.target;
    const b = el('button', isChosen ? 'chip chip-on' : 'chip', p.label);
    b.title = isNow
      ? `already about ${p.label} — Walk / Forget will recut at this length`
      : `re-time this video to ${p.label}`;
    b.onclick = () => pickLength(app, p);
    box.append(b);
  }
  if (app.renderedLength) {
    box.append(el('span', 'muted small', `rendered: ${app.renderedLength}`));
  }
}

function pickLength(app, p) {
  state.wantTarget = p.target;
  if (app.preset === p.target) {
    renderLengths(app);
    return;
  }
  refit(app.dir, p.target, p.label);
}

/**
 * Re-length one app, then reload so the picker shows the new shape.
 *
 * `fit` keeps a .bak of beats.json, which is the only reason this is safe to
 * put behind a single click.
 */
async function refit(dir, target, label) {
  // runStage, not a bare fetch: /api/run answers with an SSE stream, and it
  // already owns the running-lock, the button state and streaming the stage's
  // output into the log. A second implementation here would reimplement all
  // three and get the stream wrong.
  if (dir !== state.dir) await selectApp(dir);
  await runStage('fit', null, { target });
  await loadApps(dir);
  say(`Re-cut to ${label}. The previous beats.json is kept as beats.json.bak.`);
}

async function selectApp(dir) {
  state.dir = dir || null;
  state.dirty = false;
  $('#save').disabled = true;
  $('#savenote').textContent = '';
  $('#log').textContent = '';
  if (!dir) {
    state.spec = null;
    showStudio(false);
    $('#appurl').textContent = '';
    const lengths = $('#lengths');
    if (lengths) lengths.innerHTML = '';
    const list = $('#beatlist');
    if (list) list.innerHTML = '';
    const count = $('#beatcount');
    if (count) count.textContent = '';
    return;
  }
  showStudio(true);
  const app = state.apps.find((a) => a.dir === dir);
  $('#appurl').textContent = app?.url || '';
  await renderLengths(app);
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
    add('dead air', t.degapped ? 'cut' : 'still in the take', t.degapped ? 'good' : 'warn');
    if (t.gaps) add('about', `${t.deadAir.toFixed(1)}s`, 'warn');
    add('missed steps', t.failures.length ? t.failures.join(', ') : 'none',
      t.failures.length ? 'bad' : 'good');
  } else {
    add('recording', 'none yet — Make video', 'warn');
  }
  add('video', s.files.mp4 ? 'ready' : 'not yet', s.files.mp4 ? 'good' : 'warn');
  if (s.files.mp4) {
    add('compact copy', s.files.av1 ? 'yes' : 'no', s.files.av1 ? 'good' : 'warn');
    if (!s.files.manifest) {
      add('⚠', 'export is incomplete — Export again', 'warn');
    }
  }
  renderNarration(s, add);
  renderStartup(s.startup);
  renderPresent(s);
  // The stale-cut trap render.sh refuses on, surfaced before you hit it.
  if (s.files.cut && t && !t.degapped) {
    add('⚠', 'an old trimmed cut is in the way — Cut silence or record again', 'bad');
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
 * The app's own startup steps. cofisample cannot bring someone else's application
 * up — that is per-app knowledge — so the profile declares it and the UI shows
 * it rather than pretending a Capture button is all you need.
 */
function renderStartup(steps) {
  const box = $('#startup');
  box.innerHTML = '';
  if (!steps || steps.length === 0) { box.hidden = true; return; }
  box.hidden = false;
  box.append(el('strong', null, 'Before recording, bring the app up:'));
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
    box.append(el('p', 'muted small', 'Nothing to play yet. Make a video.'));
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

/**
 * The autonomous loop for the app that is open.
 *
 * Overwrites beats.json at the Re-cut chip they picked and sheds the last
 * video, so a walk with AI is not a re-time of the previous narrative.
 */
function currentApp() {
  return (state.apps || []).find((a) => a.dir === state.dir) || null;
}

function recutArgs() {
  const app = currentApp();
  const target = chosenTarget({
    wantTarget: state.wantTarget,
    preset: app?.preset,
    presets: state.presets,
  });
  return walkSpawnArgs({
    laps: Number($('#agentlaps').value) || 3,
    build: !!$('#agentbuild').checked,
    target,
    url: $('#llmurl')?.value,
    model: $('#llmmodel')?.value,
  });
}

function recutLabel() {
  const app = currentApp();
  return lengthLabel(chosenTarget({
    wantTarget: state.wantTarget,
    preset: app?.preset,
    presets: state.presets,
  }), state.presets);
}

function wireAgent() {
  const btn = $('#doagentrun');
  if (!btn) return;
  btn.onclick = () => {
    try {
      if (state.dirty) {
        say('Save your beat edits first — this would discard what is on screen.');
        return;
      }
      const ok = window.confirm(recutConfirm({ action: 'walk', label: recutLabel() }));
      if (!ok) return;
      runStage('agent', btn, recutArgs());
    } catch (err) {
      say(`✗ ${err.message}`);
    }
  };
}

function wireUnlearn() {
  const btn = $('#dounlearn');
  if (!btn) return;
  btn.onclick = async () => {
    try {
      if (state.dirty) {
        say('Save your beat edits first — this would discard what is on screen.');
        return;
      }
      const ok = window.confirm(recutConfirm({ action: 'forget', label: recutLabel() }));
      if (!ok) return;
      await runStage('unlearn', btn);
      await runStage('agent', btn, recutArgs());
    } catch (err) {
      say(`✗ ${err.message}`);
    }
  };
}

async function loadLlmServers() {
  const urlEls = [$('#tourllmurl'), $('#llmurl')];
  const modelEls = [$('#tourllmmodel'), $('#llmmodel')];
  try {
    const out = await api('/api/llm');
    if (out.error) throw new Error(out.error);
    const picks = llmPicks(out.servers);
    for (const host of [$('#llmpicks'), $('#tourllmpicks')]) {
      fillLlmPicks(host, picks, {
        urlEls, modelEls, storage: window.localStorage, missed: out.missed,
      });
    }
    if (picks.length) {
      for (const id of ['#llmopts', '#llmbox']) {
        const box = $(id);
        if (box) box.open = true;
      }
    }
  } catch (err) {
    say(`✗ LLM scan: ${err.message}`);
    for (const host of [$('#llmpicks'), $('#tourllmpicks')]) {
      fillLlmPicks(host, [], { urlEls, modelEls, storage: window.localStorage });
    }
  }
}

// ── Wiring ──────────────────────────────────────────────────────────────────
$('#apps').onchange = (e) => selectApp(e.target.value);
wireStages();
wireAgent();
wireUnlearn();
bindLlmFields(
  [$('#tourllmurl'), $('#llmurl')],
  [$('#tourllmmodel'), $('#llmmodel')],
  window.localStorage,
);
loadLlmServers();
onAfterRun(refreshStatus);
wirePresent();
wireSave();
wireInsert();
wireConnect(loadApps, { refreshList: rebuildPicker });
wireHelp();
const welcomeGo = $('#welcomeconnect');
if (welcomeGo) welcomeGo.onclick = () => $('#connect').click();
window.addEventListener('beforeunload', (e) => {
  if (state.dirty) { e.preventDefault(); e.returnValue = ''; }
});

// Blank unless `?app=` names one — a link (or a capture of this UI) has to
// land somewhere deterministic. Reloading must not reopen whoever was last.
loadApps(new URLSearchParams(location.search).get('app'))
  .catch((err) => say(`✗ ${err.message}`));
