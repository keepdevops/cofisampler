/**
 * The page you narrate to: the finished cut, fullscreen, with a countdown.
 *
 * Deliberately no self-view. Watching your own face is the fastest way to lose
 * the thread of what you were saying, and framing is a thing to check once
 * before the take, not during it.
 *
 * The beep at t=0 is not a cue for the presenter — it is the sync signal. The
 * laptop mic hears it through the speakers, and core/camera.mjs finds it in the
 * recording to learn exactly where the video started. See syncOffset() for why a
 * measurement is needed rather than a wall-clock guess.
 */

/** Pure: the page's HTML, so the countdown/beep wiring is inspectable in a test. */
export function presentHtml(videoUrl, opts = {}) {
  const countdown = Number(opts.countdown ?? 3);
  const beepMs = Math.round((opts.beepSeconds ?? 0.12) * 1000);
  const script = opts.script || null;

  return `<!doctype html>
<html><head><meta charset="utf-8"><title>herocap present</title><style>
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
  #script { position: absolute; bottom: 0; left: 0; right: 0; padding: 26px 40px 34px;
    background: linear-gradient(transparent, rgba(0,0,0,.85) 40%);
    color: #e8eaed; font-size: 21px; line-height: 1.5; text-align: center; }
</style></head><body>
  <video id="v" src="${videoUrl}" preload="auto" playsinline></video>
  <div id="rec"><span id="dot"></span><span>recording</span></div>
  <div id="elapsed"></div>
  ${script ? `<div id="script">${script}</div>` : ''}
  <div id="gate">
    <div id="count">${countdown}</div>
    <div id="hint">
      The video plays once, fullscreen. Talk over it as you would to a colleague.<br>
      Press <kbd>Esc</kbd> to abandon the take — nothing is written until it finishes.
    </div>
  </div>
<script>
  const v = document.getElementById('v');
  const gate = document.getElementById('gate');
  const count = document.getElementById('count');
  const rec = document.getElementById('rec');
  const elapsed = document.getElementById('elapsed');

  /* A short sine through WebAudio rather than an audio file: no asset to ship,
     no decode latency, and the moment it starts is the moment we schedule it. */
  function beep(ctx) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 1000;
    // A hard start and stop would click, and a click smears the onset the
    // detector is looking for. 8ms ramps keep it a clean edge.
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

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') window.herocapAbort('escape');
  });

  async function run() {
    const ctx = new AudioContext();
    if (ctx.state === 'suspended') await ctx.resume();

    let n = ${countdown};
    while (n > 0) {
      count.textContent = n;
      await new Promise((r) => setTimeout(r, 1000));
      n--;
    }
    gate.classList.add('gone');
    rec.classList.add('on');

    /* Beep and play in the same turn, so the onset in the recording marks the
       video's t=0 to within a frame. */
    beep(ctx);
    await v.play();
    window.herocapStarted(Date.now());

    const tick = setInterval(() => {
      elapsed.textContent = v.currentTime.toFixed(1) + 's / ' + (v.duration || 0).toFixed(1) + 's';
    }, 100);
    v.addEventListener('ended', () => {
      clearInterval(tick);
      rec.classList.remove('on');
      window.herocapEnded(Date.now());
    });
  }

  v.addEventListener('error', () => window.herocapAbort('the video could not be decoded'));
  if (v.readyState >= 2) run();
  else v.addEventListener('loadeddata', run, { once: true });
</script>
</body></html>`;
}
