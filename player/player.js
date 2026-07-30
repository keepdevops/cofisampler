/* Hero-video player behaviour: play/pause, rewind, scrub, chapter jumps.
 *
 * Deliberately dependency-free and framework-free so the page opens straight
 * from disk (file://) or from any static host. Every failure path reports into
 * the #status line — a player that silently does nothing is the exact failure
 * mode this is written to avoid.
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

  // ── Chapters ───────────────────────────────────────────────────────────────
  // Written by overlay.mjs into dist/chapters.json. Over file:// a fetch of a
  // local JSON is blocked by CORS in most browsers, so the page ships an inline
  // fallback in <script id="fallback-chapters"> and says which one it used.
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

  async function loadChapters() {
    try {
      const res = await fetch('../dist/chapters.json', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!Array.isArray(data.chapters) || data.chapters.length === 0) {
        throw new Error('no chapters in file');
      }
      chapters = data.chapters;
      applyIdentity(data);
      say(`${chapters.length} chapters loaded from dist/chapters.json`);
    } catch (err) {
      const data = readFallback();
      chapters = Array.isArray(data.chapters) ? data.chapters : [];
      applyIdentity(data);
      // The inline fallback is empty by default, so say what to do about it
      // instead of reporting "0 chapters" and leaving the menu mysteriously bare.
      say(chapters.length
        ? `using built-in chapter list (${chapters.length}) — `
          + `dist/chapters.json unavailable: ${err.message}`
        : 'no chapter list — dist/chapters.json unavailable '
          + `(${err.message}). Open this page with \`herocap serve\`, or run `
          + '`herocap overlay` if the video has not been built yet.');
    }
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
    say(`cannot load the video (${src}). Run \`herocap render\` to produce `
        + 'dist/hero.mp4 and dist/hero.webm.', 'error');
    $('bigplay').hidden = true;
  });

  loadChapters();
  paint();
})();
