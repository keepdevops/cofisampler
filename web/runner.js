// @ts-check
/**
 * Running a pipeline stage from the browser, and streaming its log back.
 *
 * Split out of app.js so the present panel can start a stage too. EventSource
 * cannot POST — a stage needs a profile directory and, for the camera-facing
 * ones, a device — so the log is streamed by reading the response body rather
 * than by opening an event source.
 *
 * One stage at a time, globally: they all write into the same work/ directory,
 * and two of them running at once is a corrupted timeline rather than a race
 * anyone would notice while it happened.
 */

import { $, say, state, networkError, api } from './shared.js';
import { dirtyAction, needsTake } from './run-guard.js';

const after = [];

/** What the log says when a stage starts — the button labels, not the CLI verbs. */
const STAGE_SAY = {
  doctor: 'checking setup',
  capture: 'recording the app',
  degap: 'cutting silence',
  overlay: 'adding captions',
  narrate: 'speaking the lines',
  render: 'exporting the video',
  build: 'making the video',
  fit: 're-timing the cut',
  script: 'rewriting the captions',
  agent: 'walking the app',
  unlearn: 'forgetting what was learned',
  check: 'checking camera and mic',
  present: 'recording a take',
};

/** Register something to run when any stage finishes — app.js refreshes status. */
export function onAfterRun(fn) {
  after.push(fn);
}

/**
 * One SSE frame. Empty leftovers from the split are not frames; anything else
 * missing event/data or carrying unparseable JSON is a refusal — console.error
 * used to swallow those and the log pane looked idle.
 */
export function parseFrame(frame) {
  if (!String(frame).trim()) return null;
  const ev = /event: (\w+)/.exec(frame);
  const dataLine = frame.split('\n').find((l) => l.startsWith('data: '));
  if (!ev || !dataLine) {
    throw new Error(`runner: SSE frame missing event or data:\n${frame}`);
  }
  try {
    return { event: ev[1], data: JSON.parse(dataLine.slice(6)) };
  } catch (err) {
    throw new Error(`runner: unparseable SSE data — ${err.message}`);
  }
}

/** Why a stream that ended is not a finished stage. null when it is. */
export function closedWithoutDone(sawDone, leftover) {
  if (String(leftover || '').trim()) {
    return `truncated SSE: ${String(leftover).trim()}`;
  }
  if (!sawDone) {
    return 'the server closed the stream without finishing — the connection dropped';
  }
  return null;
}

function handleFrame(frame, onDone) {
  const parsed = parseFrame(frame);
  if (!parsed) return;
  if (parsed.event === 'log') say(parsed.data);
  if (parsed.event === 'done') {
    say(parsed.data.code === 0 ? '✓ done' : `✗ exited ${parsed.data.code}`);
    onDone();
  }
}

/**
 * Start a stage and stream its output into the log pane.
 *
 * @param stage  a key of the server's STAGES table
 * @param btn    the button that started it, marked while it runs
 * @param args   extra, server-validated arguments (camera/mic for present)
 * @returns a promise that settles when the stage exits — never rejects, because
 *          every failure has already been reported into the log, and a caller
 *          re-reporting it would print it twice.
 */
export function runStage(stage, btn, args) {
  if (!state.dir) {
    say('Connect an application first.');
    return Promise.resolve(false);
  }
  if (state.running) {
    say('A video is already being made — wait for it to finish.');
    return Promise.resolve(false);
  }

  const gate = async () => {
    const act = dirtyAction(stage, state.dirty);
    if (act === 'block') {
      say('Save your beat edits first — this would discard what is on screen.');
      return false;
    }
    if (act === 'save') {
      const { saveBeats } = await import('./beats.js');
      await saveBeats();
      say('saved beat edits');
    }
    if (needsTake(stage)) {
      const s = await api(`/api/status?dir=${encodeURIComponent(state.dir)}`);
      if (!s.files?.base) {
        say('Nothing recorded yet — press Make video (that records, then cuts silence).');
        return false;
      }
    }
    return true;
  };

  // Resolves whether the stage FINISHED, so a caller can chain on it. It used
  // to resolve undefined in every case — success, failure and a refused gate
  // alike — which is why the take fold-in could not exist: pressing Esc to
  // abandon a take was indistinguishable from finishing one, and re-rendering
  // after an abandoned take spends a minute producing the video that was
  // already there. See foldInTake in web/present-fold.js.
  return gate().then((ok) => {
    if (!ok) return false;
    state.running = true;
    if (btn) btn.classList.add('running');
    say(`▸ ${STAGE_SAY[stage] || stage}`);

    return fetch('/api/run', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dir: state.dir, stage, args }),
    }).then(async (res) => {
      if (!res.ok) {
        throw new Error((await res.json().catch(() => ({}))).error || `${res.status}`);
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      let sawDone = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const frames = buf.split('\n\n');
        buf = frames.pop();
        for (const f of frames) handleFrame(f, () => { sawDone = true; });
      }
      const drop = closedWithoutDone(sawDone, buf);
      if (drop) throw new Error(drop);
      return true;
    }).catch((err) => {
      const named = /Failed to fetch|Load failed|NetworkError/i.test(err.message)
        ? networkError('/api/run', err)
        : err;
      say(`✗ ${named.message}`);
      return false;
    }).finally(() => {
      state.running = false;
      if (btn) btn.classList.remove('running');
      for (const fn of after) {
        Promise.resolve(fn()).catch((e) => say(`✗ ${e.message}`));
      }
    });
  }).catch((err) => {
    say(`✗ ${err.message}`);
    return false;
  });
}

/** Wire every pipeline button — the two on the happy path and the ones in Advanced. */
export function wireStages() {
  for (const b of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-stage]'))) {
    b.onclick = () => runStage(b.dataset.stage, b);
  }
  return $('#stages');
}
