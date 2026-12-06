// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The page you narrate to: the finished cut, fullscreen, with a countdown.
 *
 * Deliberately no self-view. Watching your own face is the fastest way to lose
 * the thread of what you were saying, and framing is a thing to check once
 * before the take — which `cofisample present` now does for you, with a real frame
 * off the real camera — rather than during it.
 *
 * Everything this page draws is on the presenter's screen, not in the recording:
 * the camera is pointed at a person, so on-screen chrome costs nothing. That is
 * what makes a prompter and a key hint affordable here.
 *
 * The beep at t=0 is not a cue for the presenter — it is the sync signal. The
 * laptop mic hears it through the speakers, and compute/present/camera.mjs finds it in the
 * recording to learn exactly where the video started. See syncOffset() for why a
 * measurement is needed rather than a wall-clock guess.
 *
 * R restarts the take. Nothing is torn down when it does: ffmpeg keeps rolling
 * and the abandoned attempt stays in the raw file ahead of the good one, which
 * works because the trim hunts for the beep nearest the LAST start. A restart is
 * therefore a keystroke rather than a whole CLI round-trip, and a fluffed
 * opening line costs three seconds.
 */

/** Pure: the page's HTML, so the countdown/beep/restart wiring is inspectable in a test. */
export function presentHtml(videoUrl, opts = {}) {
  const countdown = Number(opts.countdown ?? 3);
  const beepMs = Math.round((opts.beepSeconds ?? 0.12) * 1000);
  const takes = Math.max(1, Number(opts.takes ?? 1));
  // Cue list for the prompter, as [{start, end, text}] on the video's clock.
  // Serialised rather than templated into markup, and every `<` escaped on the
  // way: JSON.stringify leaves "</script>" intact, so a caption containing one
  // would end this page's own script block and take the take with it. < is
  // the same string to a JSON parser and inert to an HTML one.
  const prompter = JSON.stringify(opts.prompter || []).replace(/</g, '\\u003c');

  return `<!doctype html>
<html><head><meta charset="utf-8"><title>cofisample present</title><style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { height: 100%; background: #000; overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, system-ui, sans-serif; }
  video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }

  /* Countdown plate. Covers the video so the first frame is not spoiled before
     the take begins — the presenter should meet it at the same moment a viewer
     would. */
  #gate { position: absolute; inset: 0; display: flex; flex-direction: column;
    align-items: center; justify-content: center; gap: 24px; background: #000;
    color: #e8eaed; text-align: center; transition: opacity .25s; }
  #gate.gone { opacity: 0; pointer-events: none; }
  #count { font-size: 140px; font-weight: 200; letter-spacing: -.04em;
    font-variant-numeric: tabular-nums; }
  #hint { font-size: 17px; color: #9aa0a6; max-width: 640px; line-height: 1.6; }
  /* The opening line, on the plate. Knowing the first words before the countdown
     ends is the difference between opening cleanly and opening with "um". */
  #opener { font-size: 20px; color: #e8eaed; max-width: 720px; line-height: 1.5; }
  #opener b { color: #9aa0a6; font-weight: 500; font-size: 13px;
    letter-spacing: .1em; text-transform: uppercase; display: block;
    margin-bottom: 8px; }
  kbd { background: #2a2d31; border: 1px solid #3c4043; border-radius: 4px;
    padding: 2px 7px; font-size: 14px; }

  /* Recording indicator: small, top-right, out of the way of the video but
     never absent — "was it actually recording?" is the question that ruins a
     take you have already given. */
  #rec { position: absolute; top: 22px; right: 26px; display: none;
    align-items: center; gap: 9px; font-size: 13px; letter-spacing: .1em;
    text-transform: uppercase; color: #f28b82; }
  #rec.on { display: flex; }
  #dot { width: 11px; height: 11px; border-radius: 50%; background: #f28b82;
    animation: pulse 1.4s ease-in-out infinite; }
  @keyframes pulse { 0%,100% { opacity: 1 } 50% { opacity: .25 } }

  #elapsed { position: absolute; bottom: 22px; right: 26px; font-size: 13px;
    color: #5f6368; font-variant-numeric: tabular-nums; }
  /* Bottom-left, opposite the clock: which keys work is the thing you need at
     the moment a take is going wrong, and hunting for it is how a bad take gets
     finished instead of restarted. */
  #keys { position: absolute; bottom: 22px; left: 26px; font-size: 13px;
    color: #5f6368; }
  #keys kbd { font-size: 12px; padding: 1px 5px; }
  #script { position: absolute; bottom: 0; left: 0; right: 0; padding: 26px 40px 34px;
    background: linear-gradient(transparent, rgba(0,0,0,.85) 40%);
    color: #e8eaed; font-size: 21px; line-height: 1.5; text-align: center;
    transition: opacity .2s; }
  #script:empty { opacity: 0; }
  /* The line after this one, dimmed. A prompter that shows only the current cue
     makes every transition a surprise. */
  #script small { display: block; margin-top: 10px; font-size: 15px; color: #80868b; }
</style></head><body>
  <video id="v" src="${videoUrl}" preload="auto" playsinline></video>
  <div id="rec"><span id="dot"></span><span>recording</span></div>
  <div id="elapsed"></div>
  <div id="keys"></div>
  <div id="script"></div>
  <div id="gate">
    <div id="count">${countdown}</div>
    <div id="opener" hidden></div>
    <div id="hint">
      The video plays once, fullscreen. Talk over it as you would to a colleague.<br>
      <kbd>R</kbd> starts the take over · <kbd>Esc</kbd> abandons it — nothing is
      written until a take finishes.
    </div>
  </div>
<script>
  const v = document.getElementById('v');
  const gate = document.getElementById('gate');
  const count = document.getElementById('count');
  const rec = document.getElementById('rec');
  const elapsed = document.getElementById('elapsed');
  const script = document.getElementById('script');
  const keys = document.getElementById('keys');
  const opener = document.getElementById('opener');

  const CUES = ${prompter};
  const TAKES = ${takes};
  let take = 0;          /* attempts started */
  let running = null;    /* the in-flight attempt, so a restart can cancel it */

  /* A short sine through WebAudio rather than an audio file: no asset to ship,
     no decode latency, and the moment it starts is the moment we schedule it. */
  function beep(ctx) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 1000;
    /* A hard start and stop would click, and a click smears the onset the
       detector is looking for. 8ms ramps keep it a clean edge. */
    const t0 = ctx.currentTime;
    const dur = ${beepMs} / 1000;
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(0.7, t0 + 0.008);
    gain.gain.setValueAtTime(0.7, t0 + dur - 0.008);
    gain.gain.linearRampToValueAtTime(0, t0 + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur);
  }

  function esc(s) {
    return String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  }

  /* The line to say now, and a preview of the next one. */
  function paintPrompter(t) {
    if (CUES.length === 0) return;
    const i = CUES.findIndex((c) => t >= c.start && t < c.end);
    if (i === -1) { script.innerHTML = ''; return; }
    const next = CUES[i + 1];
    script.innerHTML = esc(CUES[i].text)
      + (next ? '<small>' + esc(next.text) + '</small>' : '');
  }

  function paintKeys() {
    const left = TAKES - take;
    keys.innerHTML = (left > 0 ? '<kbd>R</kbd> restart (' + left + ' left) · ' : '')
      + '<kbd>Esc</kbd> abandon';
  }

  function showOpener() {
    if (CUES.length === 0) return;
    opener.hidden = false;
    opener.innerHTML = '<b>you open with</b>' + esc(CUES[0].text);
  }

  /* Back to the countdown plate, with the video rewound. ffmpeg is untouched —
     see the note at the top of this file for why that is safe. */
  function restart() {
    if (take >= TAKES) {
      /* Refuse where it can actually be seen, and where it will STAY seen. Not
         the prompter: that repaints every 100ms and would erase this within a
         tick, leaving a key that appears to do nothing. The key hint is the
         place the offer was made, so it is the place to withdraw it — and
         during the countdown the gate covers that, so the plate says it too. */
      const msg = 'no retries left — finish this take, or press Esc';
      keys.innerHTML = msg;
      if (!gate.classList.contains('gone')) {
        opener.hidden = false;
        opener.innerHTML = '<b>' + msg + '</b>';
      }
      return;
    }
    if (running) { running.cancelled = true; running = null; }
    v.pause();
    v.currentTime = 0;
    script.innerHTML = '';
    gate.classList.remove('gone');
    rec.classList.remove('on');
    window.cofisampleRestart(take + 1);
    run();
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') window.cofisampleAbort('escape');
    if (e.key === 'r' || e.key === 'R') { e.preventDefault(); restart(); }
  });

  async function run() {
    const attempt = { cancelled: false };
    running = attempt;
    take++;
    paintKeys();
    showOpener();

    const ctx = new AudioContext();
    if (ctx.state === 'suspended') await ctx.resume();

    let n = ${countdown};
    while (n > 0) {
      count.textContent = n;
      await new Promise((r) => setTimeout(r, 1000));
      /* A restart during the countdown starts its own attempt; this one must
         not go on to play the video underneath it. */
      if (attempt.cancelled) return;
      n--;
    }
    gate.classList.add('gone');
    opener.hidden = true;
    rec.classList.add('on');

    /* Beep and play in the same turn, so the onset in the recording marks the
       video's t=0 to within a frame. */
    beep(ctx);
    await v.play();
    if (attempt.cancelled) return;
    window.cofisampleStarted(Date.now());

    const tick = setInterval(() => {
      if (attempt.cancelled) { clearInterval(tick); return; }
      elapsed.textContent = v.currentTime.toFixed(1) + 's / ' + (v.duration || 0).toFixed(1) + 's';
      paintPrompter(v.currentTime);
    }, 100);
    v.addEventListener('ended', () => {
      if (attempt.cancelled) return;
      clearInterval(tick);
      rec.classList.remove('on');
      script.innerHTML = '';
      window.cofisampleEnded(Date.now());
    }, { once: true });
  }

  v.addEventListener('error', () => window.cofisampleAbort('the video could not be decoded'));
  if (v.readyState >= 2) run();
  else v.addEventListener('loadeddata', run, { once: true });
</script>
</body></html>`;
}
