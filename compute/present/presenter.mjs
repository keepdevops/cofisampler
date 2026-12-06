// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The presenter layer: a webcam clip composited into a corner of the frame.
 *
 * Pure by design — every function here returns geometry or ffmpeg filter STRINGS
 * and touches no disk, no browser and no encoder. That is what makes the corner
 * arithmetic and the piecewise position expression testable without rendering a
 * video, the same bargain compute/pipeline/subtitles.mjs and compute/pipeline/audio.mjs already make.
 *
 * Unlike the caption layers, the presenter is ONE input for the whole runtime,
 * not one PNG per beat. It is always on, and it moves: each beat may name the
 * corner it should sit in, and the position switches at the beat boundary — under
 * the caption crossfade, so the jump reads as intentional rather than as a glitch.
 *
 * That "always on, sometimes moving" shape is why the position is an expression
 * rather than a stack of enable-gated layers. One overlay node with an `x`/`y`
 * that is a function of `t` costs a single composite; N gated copies of the same
 * scaled stream would cost N, and the gaps BETWEEN beats would still need a
 * separate always-on layer underneath to cover them.
 */

/** Round to 3dp — ffmpeg expressions get unwieldy with float noise. */
const t3 = (n) => Number(n.toFixed(3));

export const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

/** Defaults a profile's `presenter` block overrides. */
export const DEFAULTS = {
  enabled: false,
  source: null,
  corner: 'bottom-right',
  size: 0.22,        // fraction of the frame width
  margin: 32,        // px from the frame edge
  shape: 'rect',     // 'rect' | 'circle'
  audio: 'none',     // 'none' | 'narration'
};

/**
 * Where the PiP sits for one corner, clamped so it can never leave the frame.
 *
 * The clamp matters on small frames or a large `size`: an unclamped
 * `W - margin - pipW` goes negative and ffmpeg composites the pip half off the
 * left edge rather than erroring, which is the kind of thing you only notice on
 * playback.
 */
export function cornerRect(corner, pipW, pipH, W, H, margin) {
  if (!CORNERS.includes(corner)) {
    throw new Error(
      `presenter: unknown corner "${corner}" — use one of ${CORNERS.join(', ')}`);
  }
  const right = corner.endsWith('right');
  const bottom = corner.startsWith('bottom');
  return {
    x: Math.max(0, Math.min(W - pipW, right ? W - margin - pipW : margin)),
    y: Math.max(0, Math.min(H - pipH, bottom ? H - margin - pipH : margin)),
  };
}

/**
 * The PiP's pixel size for a frame, from `size` as a fraction of frame width.
 *
 * Height is derived by the scaler (`-2`, i.e. "keep aspect, round to even"), so
 * only the width is authoritative. The height returned here is the 16:9 estimate
 * the corner arithmetic needs; a 4:3 webcam sits a little higher than its clamp
 * suggests, which is harmless — the clamp only ever pushes the pip further INTO
 * the frame.
 */
export function pipSize(cfg, video) {
  const size = Number(cfg.size ?? DEFAULTS.size);
  if (!Number.isFinite(size) || size <= 0 || size > 1) {
    throw new Error(
      `presenter: "size" must be a fraction of frame width between 0 and 1, got ${cfg.size}`);
  }
  // Even width: yuv420p chroma subsampling refuses odd dimensions.
  const width = Math.max(2, Math.round((video.width * size) / 2) * 2);
  return { width, height: Math.round((width * 9) / 16 / 2) * 2 };
}

/**
 * The corner a beat wants, or null when the beat hides the presenter.
 *
 * `presenter: false` on a beat is how a full-frame title plate keeps the pip off
 * its brand mark. Anything else falls back to the profile default, which is what
 * makes the layer always-on without every beat having to say so.
 */
export function beatCorner(beat, fallback) {
  if (beat.presenter === false) return null;
  if (typeof beat.presenter === 'string') return beat.presenter;
  return fallback;
}

/**
 * The piecewise `x`/`y` overlay expressions.
 *
 * Built as nested `if(between(t,s,e), VALUE, …)` terminating in the default
 * corner, so the stretches BETWEEN beats — the leader, the settle time, anything
 * degap left behind — inherit the default rather than falling off to 0,0.
 *
 * Hidden beats contribute nothing here — enableExpr handles them, and where the
 * pip "is" while invisible does not matter.
 */
export function positionExpr(beats, video, cfg) {
  const margin = Number(cfg.margin ?? DEFAULTS.margin);
  const fallback = cfg.corner ?? DEFAULTS.corner;
  const { width: pipW, height: pipH } = pipSize(cfg, video);
  const home = cornerRect(fallback, pipW, pipH, video.width, video.height, margin);

  // Only beats that actually move the pip earn a term. Every window resolves
  // independently — the chain terminates in the default corner, so a beat that
  // sits there needs no term of its own and gets the same answer by falling
  // through. Without this a twenty-beat video all in one corner would compile a
  // twenty-deep if() that evaluates, per frame, to a constant.
  const moves = [];
  for (const b of beats) {
    const corner = beatCorner(b, fallback);
    if (corner == null) continue;
    const at = cornerRect(corner, pipW, pipH, video.width, video.height, margin);
    if (at.x === home.x && at.y === home.y) continue;
    // Coalesce consecutive beats sharing a corner into one interval, the same
    // way overlay.mjs coalesces consecutive beats sharing a chapter.
    const last = moves.at(-1);
    if (last && last.x === at.x && last.y === at.y && t3(b.start) <= last.end + 0.001) {
      last.end = t3(b.end);
      continue;
    }
    moves.push({ start: t3(b.start), end: t3(b.end), x: at.x, y: at.y });
  }

  const build = (axis) => moves.reduceRight(
    (rest, m) => `if(between(t,${m.start},${m.end}),${m[axis]},${rest})`,
    String(home[axis]));

  return { x: build('x'), y: build('y'), pipW, pipH, moves };
}

/**
 * When the presenter is visible: `1` unless some beat hides it.
 *
 * Expressed as "the sum of the hidden windows is less than 1" rather than a
 * chain of `not()`s — `between()` returns 0 or 1 and the windows never overlap,
 * so the sum is 0 or 1 and the comparison is exact, not a float tolerance.
 */
export function enableExpr(beats) {
  const hidden = beats
    .filter((b) => b.presenter === false)
    .map((b) => `between(t,${t3(b.start)},${t3(b.end)})`);
  return hidden.length === 0 ? '1' : `lt(${hidden.join('+')},1)`;
}

/**
 * A circular alpha mask, as a `geq` expression.
 *
 * Per-pixel and therefore not free, but at pip size it is a few hundred thousand
 * samples a frame. `shape: 'rect'` skips it entirely and is the default for
 * exactly that reason.
 */
function circleMask(pipW, pipH) {
  const r = Math.min(pipW, pipH) / 2;
  return `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':` +
         `a='if(lte(hypot(X-${t3(pipW / 2)},Y-${t3(pipH / 2)}),${t3(r)}),255,0)'`;
}

/**
 * The ffmpeg input arguments and filter nodes for the presenter layer.
 *
 * Appended AFTER every caption PNG on purpose, twice over:
 *
 *   - as an INPUT, so the PNG input indices stay 1..N. render.sh derives the
 *     narration input's index by counting `-i` in inputs.txt, so appending here
 *     shifts the audio index along with it and needs no change over there.
 *   - as a FILTER NODE, so the pip composites on top of the caption cards and can
 *     never be half-hidden by one.
 *
 * The clip is frozen on its last frame rather than looped: a webcam take that
 * runs short should hold the person still, not restart them mid-sentence. It is
 * hard-trimmed to the base duration so a take that runs LONG cannot extend the
 * video past the picture underneath it.
 *
 * @param opts { index, prev, next, cfg, video, beats, duration, source }
 * @returns { inputs, filters }
 */
export function presenterGraph(opts) {
  const { index, prev, next, cfg, video, beats, duration, source } = opts;
  if (!source) throw new Error('presenter: no source clip given');

  const pos = positionExpr(beats, video, cfg);
  const enable = enableExpr(beats);
  const shape = cfg.shape ?? DEFAULTS.shape;
  if (shape !== 'rect' && shape !== 'circle') {
    throw new Error(`presenter: "shape" must be "rect" or "circle", got ${shape}`);
  }

  const inputs = ['-i', source];

  const chain = [
    `scale=${pos.pipW}:-2`,
    'format=rgba',
    // stop_duration is the whole base runtime: tpad pads UP TO that much, so a
    // clip already long enough is untouched and a short one holds its last frame.
    `tpad=stop_mode=clone:stop_duration=${t3(duration)}`,
    ...(shape === 'circle' ? [circleMask(pos.pipW, pos.pipH)] : []),
    `trim=duration=${t3(duration)}`,
    'setpts=PTS-STARTPTS',
  ];

  const filters = [
    `[${index}:v]${chain.join(',')}[pip]`,
    `${prev}[pip]overlay=x='${pos.x}':y='${pos.y}':eval=frame` +
      `:enable='${enable}':eof_action=pass:shortest=0${next}`,
  ];

  return { inputs, filters, moves: pos.moves, pipW: pos.pipW, pipH: pos.pipH };
}

/**
 * Normalise and validate a profile's presenter block.
 *
 * Called by profile.mjs at load, so a typo fails at startup naming the field
 * rather than 40s into a render as an ffmpeg parse error nobody can read.
 */
export function normalizePresenter(cfg, profileName) {
  const p = { ...DEFAULTS, ...(cfg || {}) };
  const where = `cofisample: profile ${profileName}`;

  if (!CORNERS.includes(p.corner)) {
    throw new Error(
      `${where}: "presenter.corner" must be one of ${CORNERS.join(', ')} — got "${p.corner}"`);
  }
  if (p.shape !== 'rect' && p.shape !== 'circle') {
    throw new Error(`${where}: "presenter.shape" must be "rect" or "circle" — got "${p.shape}"`);
  }
  if (p.audio !== 'none' && p.audio !== 'narration') {
    throw new Error(
      `${where}: "presenter.audio" must be "none" or "narration" — got "${p.audio}"`);
  }
  if (!(Number.isFinite(Number(p.size)) && Number(p.size) > 0 && Number(p.size) <= 1)) {
    throw new Error(
      `${where}: "presenter.size" is a fraction of frame width between 0 and 1 — got ${p.size}`);
  }
  if (!(Number.isFinite(Number(p.margin)) && Number(p.margin) >= 0)) {
    throw new Error(`${where}: "presenter.margin" must be a non-negative number — got ${p.margin}`);
  }
  if (p.enabled && !p.source) {
    throw new Error(
      `${where}: "presenter.enabled" is true but no "presenter.source" clip was given`);
  }
  return { ...p, size: Number(p.size), margin: Number(p.margin) };
}
