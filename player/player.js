// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/* Hero-video player behaviour: play/pause, rewind, scrub, chapter jumps.
 *
 * Deliberately dependency-free and framework-free so the page opens straight
 * from disk (file://) or from any static host. Every failure path reports into
 * the #status line — a player that silently does nothing is the exact failure
 * mode this is written to avoid.
 *
 * Nothing app-specific lives here: what to play, what to call it and what colour
 * to use all come from dist/manifest.json, resolved by manifest.js.
 */

(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const video = $('v');
  const status = $('status');
  const REWIND = 5; // seconds, matches the button label

  /** Surface a message to the user AND the console — never fail silently. */
  function say(msg, kind = 'info') {
    status.textContent = msg;
    status.dataset.kind = kind;
    if (kind === 'error') console.error(`player: ${msg}`);
  }

  const fmt = (s) => {
    if (!Number.isFinite(s) || s < 0) return '0:00';
    const m = Math.floor(s / 60);
    return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  };

  // ── Media + chapters ───────────────────────────────────────────────────────
  // Everything per-application arrives in dist/manifest.json (see
  // core/manifest.mjs): the encodes that exist, the poster, the brand colours,
  // the chapters and the app's name. manifest.js resolves it — with fallbacks
  // for a dist that has none — and this file applies what it returns.
  let chapters = [];

  function readFallback() {
    const el = $('fallback-chapters');
    if (!el) return {};
    try {
      return JSON.parse(el.textContent) || {};
    } catch (err) {
      say(`inline chapter list is malformed: ${err.message}`, 'error');
      return {};
    }
  }

  /**
   * Name the application. The player ships with no app's name in it — the
   * heading placeholders stay untouched when a profile supplies nothing, rather
   * than showing whichever app happened to be built last.
   */
  function applyIdentity(data) {
    if (data.title) {
      $('title').textContent = data.title;
      document.title = `${data.title} — hero video`;
    }
    if (data.tagline) $('tagline').textContent = data.tagline;
  }

  /**
   * Point <video> at the encodes the manifest actually lists, in its order —
   * smallest-first, so a browser takes the best it understands and older engines
   * fall through. Replaces any previous list, so this is safe to call twice.
   */
  function applySources(sources, poster, captions) {
    video.querySelectorAll('source, track').forEach((n) => n.remove());
    for (const s of sources) {
      const node = document.createElement('source');
      node.src = s.src;
      node.type = s.type;
      video.appendChild(node);
    }
    // Tracks must be in the DOM before load() for the browser to pick them up.
    window.cofisampleAudio.appendTracks(video, captions);
    if (poster) video.poster = poster;
    video.load();
  }

  /**
   * Adopt the application's brand colours. Only the two accents: the page's own
   * neutrals stay cofisample's and keep adapting to light/dark, and every other
   * primary-family token is derived from --color-primary in player.css, so these
   * two values re-tint the whole chrome.
   */
  function applyTheme(theme) {
    if (!theme) return;
    for (const key of ['color-primary', 'color-accent']) {
      if (theme[key]) document.documentElement.style.setProperty(`--${key}`, theme[key]);
    }
  }

  /** Put the resolved content on the page. */
  async function loadMedia() {
    const c = await window.cofisampleViewer.resolveContent(readFallback);
    applySources(c.sources, c.poster, c.captions);
    applyIdentity(c);
    applyTheme(c.theme);
    audio.apply(c);
    chapters = c.chapters;
    // Which rung was used gets its own line, not say(): the loadedmetadata
    // message lands moments later and would erase it, leaving a viewer that
    // quietly shows the wrong sources with no way to tell.
    const origin = $('origin');
    origin.textContent = c.note;
    origin.dataset.kind = { manifest: 'info', legacy: 'warn', inline: 'error' }[c.kind];
    renderChapters();
    renderTicks();
  }

  function renderChapters() {
    const host = $('chapters');
    host.textContent = '';
    chapters.forEach((c, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.index = String(i);
      b.innerHTML = `<span>${fmt(c.start)}</span> &nbsp;${c.title}`;
      b.addEventListener('click', () => seek(c.start, true));
      host.appendChild(b);
    });
  }

  function renderTicks() {
    const track = $('track');
    track.querySelectorAll('.track__tick').forEach((n) => n.remove());
    const dur = video.duration;
    if (!Number.isFinite(dur) || dur <= 0) return;
    chapters.forEach((c) => {
      if (c.start <= 0) return;
      const tick = document.createElement('i');
      tick.className = 'track__tick';
      tick.style.left = `${(c.start / dur) * 100}%`;
      tick.title = c.title;
      track.appendChild(tick);
    });
  }

  function currentChapter(t) {
    let idx = -1;
    chapters.forEach((c, i) => { if (t >= c.start - 0.05) idx = i; });
    return idx;
  }

  // ── Transport ──────────────────────────────────────────────────────────────
  function seek(t, resume = false) {
    const dur = Number.isFinite(video.duration) ? video.duration : Infinity;
    video.currentTime = Math.max(0, Math.min(t, dur - 0.05));
    if (resume && video.paused) play();
    paint();
  }

  function play() {
    const p = video.play();
    // Autoplay/gesture policy rejects this promise — report it instead of
    // leaving a dead-looking play button.
    if (p && typeof p.catch === 'function') {
      p.catch((err) => say(`playback blocked by the browser: ${err.message}`, 'error'));
    }
  }

  function toggle() {
    if (video.paused || video.ended) play();
    else video.pause();
  }

  function paint() {
    const dur = Number.isFinite(video.duration) ? video.duration : 0;
    const t = video.currentTime;
    const pct = dur > 0 ? (t / dur) * 100 : 0;

    $('played').style.width = `${pct}%`;
    $('knob').style.left = `${pct}%`;
    $('time').textContent = `${fmt(t)} / ${fmt(dur)}`;

    let buffered = 0;
    for (let i = 0; i < video.buffered.length; i++) {
      if (video.buffered.start(i) <= t) buffered = Math.max(buffered, video.buffered.end(i));
    }
    $('buf').style.width = dur > 0 ? `${(buffered / dur) * 100}%` : '0%';

    const playing = !video.paused && !video.ended;
    $('play').textContent = playing ? '❙❙' : '▶';
    $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
    $('bigplay').hidden = playing;

    $('track').setAttribute('aria-valuenow', String(Math.floor(t)));
    $('track').setAttribute('aria-valuetext', `${fmt(t)} of ${fmt(dur)}`);

    const active = currentChapter(t);
    document.querySelectorAll('#chapters button').forEach((b) => {
      b.setAttribute('aria-current', String(Number(b.dataset.index) === active));
    });
  }

  // ── Scrub ──────────────────────────────────────────────────────────────────
  const track = $('track');
  let scrubbing = false;

  const timeAt = (clientX) => {
    const r = track.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    return ratio * (Number.isFinite(video.duration) ? video.duration : 0);
  };

  track.addEventListener('pointerdown', (e) => {
    scrubbing = true;
    track.setPointerCapture(e.pointerId);
    seek(timeAt(e.clientX));
  });
  track.addEventListener('pointermove', (e) => { if (scrubbing) seek(timeAt(e.clientX)); });
  track.addEventListener('pointerup', (e) => {
    scrubbing = false;
    if (track.hasPointerCapture(e.pointerId)) track.releasePointerCapture(e.pointerId);
  });
  track.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 10 : 1;
    if (e.key === 'ArrowRight') { seek(video.currentTime + step); e.preventDefault(); }
    if (e.key === 'ArrowLeft') { seek(video.currentTime - step); e.preventDefault(); }
  });

  // ── Buttons ────────────────────────────────────────────────────────────────
  $('play').addEventListener('click', toggle);
  $('bigplay').addEventListener('click', toggle);
  $('back').addEventListener('click', () => seek(video.currentTime - REWIND));
  $('fwd').addEventListener('click', () => seek(video.currentTime + REWIND));
  $('restart').addEventListener('click', () => seek(0, true));
  $('prev').addEventListener('click', () => {
    const i = currentChapter(video.currentTime);
    // Within the first 1.2s of a chapter, "previous" means the one before it.
    const target = (i > 0 && video.currentTime - chapters[i].start < 1.2) ? i - 1 : Math.max(0, i);
    if (chapters[target]) seek(chapters[target].start, true);
  });
  $('next').addEventListener('click', () => {
    const i = currentChapter(video.currentTime);
    if (chapters[i + 1]) seek(chapters[i + 1].start, true);
  });

  const audio = window.cofisampleAudio.attach({
    video, muteBtn: $('mute'), ccBtn: $('cc'), say,
  });

  const loopBtn = $('loop');
  loopBtn.addEventListener('click', () => {
    video.loop = !video.loop;
    loopBtn.setAttribute('aria-pressed', String(video.loop));
    say(video.loop ? 'looping on' : 'looping off');
  });

  $('full').addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await $('stage').requestFullscreen();
    } catch (err) {
      say(`fullscreen unavailable: ${err.message}`, 'error');
    }
  });

  // ── Keyboard ───────────────────────────────────────────────────────────────
  document.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement) return;
    const map = {
      ' ': toggle,
      k: toggle,
      ArrowLeft: () => seek(video.currentTime - REWIND),
      ArrowRight: () => seek(video.currentTime + REWIND),
      j: () => seek(video.currentTime - 10),
      l: () => seek(video.currentTime + 10),
      0: () => seek(0, true),
      Home: () => seek(0, true),
      f: () => $('full').click(),
      m: () => { if (!$('mute').hidden) $('mute').click(); },
      c: () => { if (!$('cc').hidden) $('cc').click(); },
    };
    const fn = map[e.key];
    if (fn) { e.preventDefault(); fn(); }
  });

  // ── Media events ───────────────────────────────────────────────────────────
  ['timeupdate', 'progress', 'play', 'pause', 'ended', 'seeked', 'durationchange']
    .forEach((ev) => video.addEventListener(ev, paint));

  video.addEventListener('loadedmetadata', () => {
    $('track').setAttribute('aria-valuemax', String(Math.floor(video.duration)));
    renderTicks();
    paint();
    say(`loaded ${fmt(video.duration)} of video`);
  });

  video.addEventListener('error', () => {
    const src = video.currentSrc || '(no source resolved)';
    const n = video.querySelectorAll('source').length;
    say(`cannot load the video (${src}) — none of the ${n} source(s) played. `
        + 'Run `cofisample render` to produce the encodes and dist/manifest.json.', 'error');
    $('bigplay').hidden = true;
  });

  if (!window.cofisampleViewer) {
    // manifest.js failed to load — without it there is no way to find the video,
    // so say so rather than sit on an empty <video> forever.
    say('player/manifest.js did not load — the page cannot find the video. '
        + 'Open this page with `cofisample serve`.', 'error');
  } else {
    loadMedia().catch((err) => say(`loading failed: ${err.message}`, 'error'));
  }
  paint();
})();
