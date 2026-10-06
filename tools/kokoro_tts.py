#!/usr/bin/env python3
"""
Batch text-to-speech through Kokoro-82M, for core/tts/local.mjs.

kokoro-onnx is a library with no command line, so something has to bridge it to
a subprocess. This is that bridge, and it is deliberately the smallest thing
that works: read a job list, write WAVs, report what happened as JSON.

It exists in BATCH form for one reason: Kokoro loads a ~300MB ONNX graph at
construction. Synthesising seven captions as seven processes would load that
graph seven times and dominate the runtime. One process, one load, N lines.

Not a cofisample dependency. cofisample never imports Python — it spawns whichever
interpreter COFISAMPLE_PYTHON names (default python3), so a virtualenv is a config
change rather than a code change.

Protocol
--------
stdin   {"model": "...onnx", "voices": "...bin", "voice": "af_heart",
         "speed": 1.0, "lang": "en-us",
         "jobs": [{"text": "Meet Ledgerly.", "out": "/abs/path.wav"}, ...]}
stdout  {"ok": true, "sampleRate": 24000, "provider": "CPUExecutionProvider",
         "results": [{"out": "...", "seconds": 0.78}, ...]}

ONNX_PROVIDER=CUDAExecutionProvider runs Kokoro on the GPU, and refuses if it
cannot (see main). Unset, it runs on the CPU.
        {"ok": false, "error": "...", "fix": "..."}   (also exit 1)

Every failure names the thing to run or download. A half-written batch is worse
than none, so a job that raises aborts the run rather than leaving the caller to
discover a missing file later.
"""

import json
import os
import sys


def fail(error, fix=""):
    """Report as JSON on stdout AND plainly on stderr, then exit non-zero."""
    json.dump({"ok": False, "error": error, "fix": fix}, sys.stdout)
    sys.stdout.write("\n")
    sys.stderr.write(f"kokoro_tts: {error}\n")
    if fix:
        sys.stderr.write(f"  {fix}\n")
    sys.exit(1)


def load_request():
    try:
        req = json.load(sys.stdin)
    except json.JSONDecodeError as err:
        fail(f"could not parse the job list on stdin — {err}")
    if not isinstance(req, dict) or not isinstance(req.get("jobs"), list):
        fail('the request must be an object with a "jobs" array')
    if not req["jobs"]:
        fail("the job list is empty — nothing to synthesise")
    return req


def main():
    req = load_request()

    model = req.get("model") or ""
    voices = req.get("voices") or ""
    for label, path in (("model", model), ("voices", voices)):
        if not path:
            fail(f"no {label} path given")
        if not os.path.isfile(path):
            fail(
                f"the Kokoro {label} file is missing: {path}",
                "Download kokoro-v1.0.onnx and voices-v1.0.bin from "
                "https://github.com/thewh1teagle/kokoro-onnx/releases, or point "
                "COFISAMPLE_KOKORO_MODEL / COFISAMPLE_KOKORO_VOICES at them.")

    # Imported after the file checks so a missing model reports the model rather
    # than an import error that sends you to the wrong problem.
    try:
        from kokoro_onnx import Kokoro
    except ImportError as err:
        fail(f"kokoro-onnx is not installed for {sys.executable} — {err}",
             "pip install kokoro-onnx soundfile   "
             "(or set COFISAMPLE_PYTHON to an interpreter that has them)")
    try:
        import numpy as np
        import soundfile as sf
    except ImportError as err:
        fail(f"soundfile is not installed for {sys.executable} — {err}",
             "pip install soundfile")

    # ONNX_PROVIDER is kokoro-onnx's own switch, and the only one that works:
    # its "is onnxruntime-gpu installed?" check asks find_spec for a hyphenated
    # name that is never a module, so installing the GPU wheel alone changes
    # nothing. The CUDA libraries from pip (nvidia-cudnn-cu13, ...) live inside
    # the venv where the loader never looks; preload_dlls() is onnxruntime's way
    # in. Without it, CUDA fails to start and onnxruntime quietly runs on CPU.
    wanted = os.environ.get("ONNX_PROVIDER", "")
    if wanted and wanted != "CPUExecutionProvider":
        import onnxruntime
        if hasattr(onnxruntime, "preload_dlls"):
            onnxruntime.preload_dlls()

    try:
        kokoro = Kokoro(model, voices)
    except Exception as err:                      # noqa: BLE001 — reported, not swallowed
        fail(f"could not load the Kokoro model — {err}")

    # Asked for a device and handed another: refused, not shrugged off. The
    # voice would be identical, but a build that asked for the GPU and quietly
    # took 30s per batch on the CPU is the failure nobody notices.
    providers = kokoro.sess.get_providers()
    if wanted and providers[0] != wanted:
        fail(f"ONNX_PROVIDER asked for {wanted}, but onnxruntime is running on "
             f"{providers[0]}",
             "Install onnxruntime-gpu with its CUDA/cuDNN wheels and remove the "
             "CPU onnxruntime package, or unset ONNX_PROVIDER to narrate on the CPU.")

    # kokoro-onnx 0.4.x always sends speed as int32 on the input_ids export
    # path. The v1.1 ONNX graphs expect float32 (and the reverse exists on
    # older graphs). Cast to whatever this session actually declared so a
    # working model is not rejected as a missing voice.
    speed_type = next(
        (i.type for i in kokoro.sess.get_inputs() if i.name == "speed"),
        "tensor(float)")
    speed_dtype = np.int32 if "int" in speed_type else np.float32
    _sess_run = kokoro.sess.run

    def _run(output_names, input_feed, **kwargs):
        feed = dict(input_feed)
        if "speed" in feed:
            feed["speed"] = np.asarray(feed["speed"], dtype=speed_dtype)
        return _sess_run(output_names, feed, **kwargs)

    kokoro.sess.run = _run

    voice = req.get("voice") or "af_heart"
    speed = float(req.get("speed") or 1.0)
    lang = req.get("lang") or "en-us"

    results = []
    sample_rate = None
    for i, job in enumerate(req["jobs"]):
        text = (job.get("text") or "").strip()
        out = job.get("out") or ""
        if not text or not out:
            fail(f'job {i} needs both "text" and "out"')
        try:
            samples, sample_rate = kokoro.create(
                text, voice=job.get("voice") or voice, speed=speed, lang=lang)
            sf.write(out, samples, sample_rate)
        except Exception as err:                  # noqa: BLE001
            # Abort rather than continue: a batch missing one clip would be
            # assembled into a video with a silent beat and no other signal.
            fail(f'job {i} ("{text[:40]}") failed — {err}',
                 f'If "{voice}" is not a Kokoro voice, try af_heart or af_bella.')
        results.append({"out": out, "seconds": round(len(samples) / sample_rate, 3)})

    json.dump({"ok": True, "sampleRate": sample_rate, "provider": providers[0],
               "results": results}, sys.stdout)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
