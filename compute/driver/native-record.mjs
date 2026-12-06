// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Filming a native window, and knowing when what you filmed happened.
 *
 * avfoundation hands over a whole retina display; this scales to point space and
 * crops to the window, so the output is the app and nothing else — the same
 * frame a browser recording would give.
 *
 * The hard part is not the capture, it is the clock. See `calibrate` in
 * native-aim.mjs: neither `Date.now() - spawnedAt` nor ffmpeg's `-progress`
 * out_time matches the picture, and both were measured wrong in opposite
 * directions on a real run. So the driver raises the app ON CAMERA and this
 * module finds the frame where macOS repainted the title bar, which is what
 * every beat time is then measured against.
 */

import { spawn, spawnSync } from 'node:child_process';

/** Where the traffic lights sit, in points from the window's top-left. */
const LIGHT = { x: 10, y: 10, w: 14, h: 14 };

/** An inactive title bar is grey; an active one is not. Measured: 216,216,216 vs 250,71,97. */
const GREY_SPREAD = 24;

/**
 * Start recording a screen rect.
 *
 * @param frame  { x, y, w, h } in points
 * @param opts   { display, fps, out, log }
 */
export function startRecording(frame, opts = {}) {
  const fps = opts.fps || 30;
  const display = opts.display ?? 1;
  // Even dimensions: yuv420p cannot encode an odd width, and ffmpeg's failure
  // for it is a wall of filter-graph text that names neither the cause nor the fix.
  const w = Math.floor(frame.w / 2) * 2;
  const h = Math.floor(frame.h / 2) * 2;

  const args = [
    '-hide_banner', '-v', 'error',
    '-f', 'avfoundation', '-capture_cursor', '1', '-framerate', String(fps),
    '-i', String(display),
    // Scale the retina buffer down to point space FIRST, so the crop can be
    // expressed in the same units the window server and the bridge both use.
    '-vf', `scale=${opts.screenWidth || 1728}:-2,crop=${w}:${h}:${frame.x}:${frame.y}`,
    '-pix_fmt', 'yuv420p', '-progress', 'pipe:1', '-y', opts.out,
  ];
  const ff = spawn('ffmpeg', args, { stdio: ['pipe', 'pipe', 'pipe'] });

  const state = { frames: 0, err: '' };
  let buf = '';
  ff.stdout.on('data', (d) => {
    buf += d.toString();
    for (const line of buf.split('\n')) {
      const [k, v] = line.split('=');
      if (k === 'frame') state.frames = Number(v);
    }
    buf = buf.slice(buf.lastIndexOf('\n') + 1);
  });
  ff.stderr.on('data', (d) => { state.err += d.toString(); });

  return {
    frames: () => state.frames,
    /** Resolves once frames are actually flowing — not once ffmpeg has started. */
    async ready(timeoutMs = 20000) {
      const began = Date.now();
      while (Date.now() - began < timeoutMs) {
        if (state.frames > 0) return (Date.now() - began) / 1000;
        if (ff.exitCode !== null) {
          throw new Error(`native: the recorder exited before filming anything — ${state.err.trim()}`);
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error(
        'native: avfoundation delivered no frames in 20s. Grant Screen Recording to '
        + 'this terminal in System Settings > Privacy & Security > Screen Recording');
    },
    stop: () => new Promise((resolve) => {
      ff.on('close', () => resolve(state.frames));
      // `q` on stdin is a clean finish that writes the moov atom; SIGINT is the
      // fallback, and killing outright leaves an unplayable file.
      try { ff.stdin.write('q'); } catch { /* already closing */ }
      setTimeout(() => ff.kill('SIGINT'), 2000);
    }),
  };
}

/**
 * Sample whether the window looks FRONTMOST, frame by frame.
 *
 * Reads one pixel of the close button. macOS paints it grey while the window is
 * inactive and red the moment it comes forward, so the transition is enormous
 * and needs no image processing beyond "is this grey".
 *
 * Chosen over cleverer markers (a flashed overlay, a scene-change filter)
 * because it is something the APP does, at a moment the driver chose, and it
 * costs one ffmpeg pass over an already-written file.
 */
export function sampleActivation(videoPath, fps = 30) {
  const r = spawnSync('ffmpeg', [
    '-v', 'error', '-i', videoPath,
    '-vf', `crop=${LIGHT.w}:${LIGHT.h}:${LIGHT.x}:${LIGHT.y},scale=1:1`,
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
  ], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });

  if (r.status !== 0) {
    throw new Error(`native: could not sample the recording — ${r.stderr?.toString().trim()}`);
  }
  const data = r.stdout;
  const samples = [];
  for (let i = 0; i + 2 < data.length; i += 3) {
    const [red, green, blue] = [data[i], data[i + 1], data[i + 2]];
    const grey = Math.abs(red - green) < GREY_SPREAD
      && Math.abs(green - blue) < GREY_SPREAD
      && Math.abs(red - blue) < GREY_SPREAD;
    samples.push({ t: (i / 3) / fps, active: !grey });
  }
  return samples;
}

/**
 * Hand the pipeline the file it is documented to expect.
 *
 * `work/base.webm` is the contract every later stage reads — degap.mjs,
 * server-status.mjs and render.sh all name it. The capture itself is h264,
 * because encoding VP9 live off a screen device risks dropping frames on a busy
 * machine, and a dropped frame in a hero video is a stutter nobody can explain.
 * Transcoding afterwards costs about 0.4s for a 13s clip, which is nothing
 * against re-shooting.
 */
export function toWebm(src, dest) {
  const r = spawnSync('ffmpeg', [
    '-v', 'error', '-i', src,
    '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8',
    '-b:v', '0', '-crf', '32', '-y', dest,
  ], { encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`native: could not convert the capture to ${dest} — ${r.stderr?.trim()}`);
  }
  return dest;
}

/**
 * The raise, found by CHANGE rather than by colour.
 *
 * `sampleActivation` reads one pixel where macOS paints a traffic light and
 * asks whether it is grey. That is precise, cheap and app-specific: it assumes
 * the lights sit at a known offset from the window's `CGWindowList` bounds.
 * Calculator's do not. Its sampled pixel went rgb(222,220,128) → rgb(27,32,26)
 * at the raise — an enormous, obvious transition that the grey test read as
 * "already frontmost", because the occluding window happened not to be grey.
 *
 * This asks the question the calibration actually needs — WHEN did the picture
 * change because we raised the window — without assuming anything about what
 * the window looks like. It samples a strip across the top of the frame rather
 * than one pixel, because a single pixel can legitimately match across two
 * different windows.
 *
 * Used only when the precise marker cannot answer. Two markers, tried in order,
 * because the first is exact where it applies and this one is general.
 */
export function sampleTransition(videoPath, fps = 30) {
  const r = spawnSync('ffmpeg', [
    '-v', 'error', '-i', videoPath,
    // The title-bar strip, averaged to one pixel. Full width so it cannot be
    // fooled by a control that happens to match at one coordinate.
    '-vf', 'crop=iw:24:0:0,scale=1:1',
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
  ], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });

  if (r.status !== 0) {
    throw new Error(`native: could not sample the recording — ${r.stderr?.toString().trim()}`);
  }
  const d = r.stdout;
  if (d.length < 3) return [];
  const first = [d[0], d[1], d[2]];
  const out = [];
  for (let i = 0; i + 2 < d.length; i += 3) {
    const delta = Math.abs(d[i] - first[0]) + Math.abs(d[i + 1] - first[1]) + Math.abs(d[i + 2] - first[2]);
    // 60 across three channels: far above sensor noise and antialiasing, far
    // below a window swap. Calculator's was 391.
    out.push({ t: (i / 3) / fps, active: delta > 60 });
  }
  return out;
}
