# Acknowledgements

cofisample is written by Bret Kuhne and is copyright © 2026 Coficube LLC,
released under the Apache License 2.0 (see `LICENSE` and `NOTICE`).

It stands on other people's work. **None of the projects below is bundled in
this repository.** Each is installed separately by whoever runs cofisample, and
cofisample reaches it either as an npm dependency or by spawning it as a
separate program. Their licenses govern their own code and files, not
cofisample's.

## npm dependencies

| Project | Used for | License |
|---|---|---|
| [Playwright](https://github.com/microsoft/playwright) (`playwright-core`) | driving Chromium for capture, probing and tours | Apache-2.0 |
| [TypeScript](https://github.com/microsoft/TypeScript) (dev only) | `npm run typecheck` | Apache-2.0 |
| [@types/node](https://github.com/DefinitelyTyped/DefinitelyTyped) (dev only) | type definitions | MIT |

## External programs cofisample runs

| Project | Used for | License |
|---|---|---|
| [FFmpeg](https://ffmpeg.org) / ffprobe | degap, overlay and render | LGPL-2.1+; **GPL** when built with libx264 |
| [x264](https://www.videolan.org/developers/x264.html) (via FFmpeg) | H.264 encoding | **GPL-2.0+** |
| [libvpx](https://chromium.googlesource.com/webm/libvpx) (via FFmpeg) | VP9 encoding | BSD-3-Clause |
| Chromium / Google Chrome | the browser that is filmed | BSD-3-Clause and others |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) (optional) | local transcription | MIT |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) `llama-server`, [Ollama](https://github.com/ollama/ollama) (optional) | local LLM for scripts and touring | MIT |
| macOS `say` (optional) | offline narration | Apple system software |

## Optional local voice (`tools/kokoro_tts.py`, see `requirements.txt`)

| Project | License |
|---|---|
| [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) model weights and voices | Apache-2.0 |
| [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx) | MIT |
| [ONNX Runtime](https://github.com/microsoft/onnxruntime) | MIT |
| [NumPy](https://numpy.org) | BSD-3-Clause |
| [python-soundfile](https://github.com/bastibe/python-soundfile) (bundles libsndfile, LGPL-2.1) | BSD-3-Clause |
| [phonemizer-fork](https://github.com/thewh1teagle/phonemizer-fork) | **GPL-3.0** |
| [espeak-ng](https://github.com/espeak-ng/espeak-ng) (via espeakng-loader) | **GPL-3.0** |

## Hosted services (optional, used only when you configure a key)

OpenAI (Whisper transcription and chat), Anthropic and any other
OpenAI-compatible endpoint. Their terms of service apply to what you send them.

## A note on the GPL components

x264, phonemizer and espeak-ng are GPL. cofisample does not include, link or
redistribute them; it runs them as separate processes, so cofisample's own Apache-2.0
license is unaffected. If you **redistribute** a bundle that includes them (a
Docker image, an installer, a prebuilt venv), the GPL's obligations apply to
that bundle, including offering the corresponding source.

Videos cofisample renders are your output, not a derivative of these tools. If
you narrate with a cloud voice, the provider's terms decide how you may use its
audio.
