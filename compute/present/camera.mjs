// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The camera half of `cofisample present`: what to record from, and where the
 * recording actually starts.
 *
 * Pure by design, like compute/present/presenter.mjs and compute/pipeline/subtitles.mjs. Device parsing
 * and the sync arithmetic are exactly the code that is wrong once in a way you
 * only discover on playback, and neither should need a camera to test.
 *
 * macOS only for now — avfoundation is the only capture backend wired up. The
 * device list, the argument shapes and the sync detection are all separable from
 * that, so a v4l2 or dshow variant is a second `recordArgs`, not a rewrite.
 */

/** How long the sync beep sounds. Long enough to detect, short enough to trim. */
export const BEEP_SECONDS = 0.12;

/** Seconds of camera warm-up before the countdown starts. */
export const WARMUP_SECONDS = 1.5;

/** Recording continues this long past the video, so a trailing word is not clipped. */
export const TAIL_SECONDS = 1.0;

/**
 * Parse `ffmpeg -f avfoundation -list_devices true -i ""`.
 *
 * The listing goes to stderr and is interleaved with the "Error opening input"
 * that always follows it — listing devices IS an error exit for ffmpeg, which is
 * why the caller must not treat a non-zero status as failure here.
 */
export function parseDevices(stderr) {
  const video = [];
  const audio = [];
  let bucket = null;
  for (const raw of String(stderr).split('\n')) {
    const line = raw.replace(/^\[[^\]]*\]\s*/, '');
    if (/AVFoundation video devices:/.test(line)) { bucket = video; continue; }
    if (/AVFoundation audio devices:/.test(line)) { bucket = audio; continue; }
    const m = /^\[(\d+)\]\s+(.*\S)\s*$/.exec(line);
    if (m && bucket) bucket.push({ index: Number(m[1]), name: m[2] });
  }
  return { video, audio };
}

/**
 * Choose a device by index, by name fragment, or by falling back to the first.
 *
 * Screen-capture devices are skipped when picking a default: avfoundation lists
 * "Capture screen 0" alongside the webcam, and recording the screen as if it
 * were the presenter would produce an infinite hall of mirrors of the video
 * being played back.
 */
export function pickDevice(devices, want, kind = 'video') {
  if (devices.length === 0) {
    throw new Error(
      `camera: no ${kind} capture devices found. On macOS, grant camera and\n` +
      '  microphone access to your terminal in System Settings → Privacy & Security.');
  }
  if (want != null && want !== '') {
    if (/^\d+$/.test(String(want))) {
      const byIndex = devices.find((d) => d.index === Number(want));
      if (!byIndex) {
        throw new Error(
          `camera: no ${kind} device [${want}]. Available:\n` +
          devices.map((d) => `    [${d.index}] ${d.name}`).join('\n'));
      }
      return byIndex;
    }
    const needle = String(want).toLowerCase();
    const byName = devices.find((d) => d.name.toLowerCase().includes(needle));
    if (!byName) {
      throw new Error(
        `camera: no ${kind} device matching "${want}". Available:\n` +
        devices.map((d) => `    [${d.index}] ${d.name}`).join('\n'));
    }
    return byName;
  }
  const real = kind === 'video'
    ? devices.filter((d) => !/capture screen/i.test(d.name))
    : devices;
  return real[0] || devices[0];
}

/**
 * The ffmpeg argv that records camera + microphone to one file.
 *
 * Encoded rather than kept raw: an uncompressed 1280x720 capture is ~1.5 GB a
 * minute, and the machine doing the encoding is the same one playing the video
 * back — veryfast keeps that from stealing frames from the playback the person
 * is narrating to.
 *
 * `-t` bounds the recording so a crashed browser cannot leave ffmpeg filling the
 * disk; the caller stops it early on the normal path.
 */
export function recordArgs(opts) {
  const {
    videoIndex, audioIndex, width = 1280, height = 720, fps = 30, seconds, outPath,
  } = opts;
  if (!outPath) throw new Error('camera: recordArgs needs an outPath');
  return [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'avfoundation',
    '-framerate', String(fps),
    '-video_size', `${width}x${height}`,
    // One input string, "video:audio" — avfoundation takes both in a single -i,
    // which is also what keeps their timestamps on one clock.
    '-i', `${videoIndex}:${audioIndex}`,
    ...(seconds ? ['-t', seconds.toFixed(3)] : []),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '1',
    outPath,
  ];
}

/**
 * Where silence ends, from `silencedetect`'s stderr.
 *
 * These are the candidate onsets: the first one after a stretch of quiet is the
 * sync beep, because nothing else is making noise while the countdown runs.
 */
export function parseSilenceEnds(stderr) {
  const out = [];
  for (const m of String(stderr).matchAll(/silence_end:\s*([0-9.]+)/g)) {
    const t = Number(m[1]);
    if (Number.isFinite(t)) out.push(t);
  }
  return out;
}

/**
 * Where the played-back video begins inside the raw recording.
 *
 * The problem this solves: avfoundation takes an unpredictable half-second or so
 * to actually start delivering frames after ffmpeg is spawned, so the wall-clock
 * moment playback began says nothing precise about where in the FILE that moment
 * landed. Guessing puts every caption a variable fraction of a second out.
 *
 * So the page sounds a beep at the instant it starts the video, the laptop mic
 * hears it, and the first onset after the quiet countdown is that beep — a
 * measurement rather than an estimate.
 *
 * The wall-clock estimate is kept as a sanity bound: an onset nowhere near it is
 * a cough, a chair, or a notification, not the beep.
 *
 * @param onsets    silence_end times from parseSilenceEnds
 * @param estimate  seconds into the recording where playback is believed to start
 * @param tolerance how far from the estimate an onset may be and still be the beep
 * @returns { at, source: 'beep'|'estimate', drift }
 */
export function syncOffset(onsets, estimate, tolerance = 1.5) {
  const near = onsets
    .filter((t) => Math.abs(t - estimate) <= tolerance)
    .sort((a, b) => Math.abs(a - estimate) - Math.abs(b - estimate));
  if (near.length === 0) {
    return { at: Math.max(0, estimate), source: 'estimate', drift: 0 };
  }
  return {
    at: Math.max(0, near[0]),
    source: 'beep',
    drift: Number((near[0] - estimate).toFixed(3)),
  };
}
