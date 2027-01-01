# cofisampler

Public install surface for **cofisampler** — turn a running web app into a narrated demo video.

Application source is private. This repository ships the installer, release downloads, and the product site on GitHub Pages (`/docs` on `main` after the repo rename to `keepdevops/cofisampler`).

## Self-demo

[![cofisampler self-demo](docs/media/cofisampler-self-poster.jpg)](https://keepdevops.github.io/cofisampler/)

This 52-second demo was made by cofisampler itself: scripted, narrated with the local Kokoro voice, and rendered in about 3 minutes.

- Watch on the site: [keepdevops.github.io/cofisampler](https://keepdevops.github.io/cofisampler/)
- Direct video: [`docs/media/cofisampler-self-hero.mp4`](docs/media/cofisampler-self-hero.mp4)
- Captions: [`docs/media/cofisampler-self-hero.vtt`](docs/media/cofisampler-self-hero.vtt)

## What it does

A modular, multi-stage pipeline:

1. **Capture** — Playwright headless Chromium walks a profile of beats against your app URL.
2. **Narrate** — local Kokoro TTS (`kokoro-onnx`, voices such as `af_heart`) or other providers.
3. **Render** — ffmpeg writes an `mp4`, `poster.jpg`, and VTT/SRT captions.

Commands: `cofisample doctor|build|render|serve --profile <dir> [--url <app url>]`.

## What it can and can't do

Only what the product actually does today — no implied platforms or drivers.

| Platform | Web apps | Native desktop | Camera / presenter |
|---|---|---|---|
| macOS | Yes | Yes (Accessibility “ax”, or Dear ImGui with the included bridge) | Yes (AVFoundation) |
| Linux | Yes | Yes — AT-SPI on X11 or private headless Wayland (GTK verified; Qt where the app exposes accessibility) | No |
| Windows | No — installer unsupported | No | No |

### Can

- Record a narrated demo of a running **web** app: headless Chromium (Playwright) from a beat profile, or a full-app tour to a length you pick; cuts dead air; renders `hero.mp4` / `hero.webm`, `poster.jpg`, and `hero.srt` / `.vtt`. Works on **macOS and Linux**. Any language with a web UI counts (Gradio, Streamlit, Flask, NiceGUI, and so on).
- Apps behind a login (`cofisample login` saves session state — a human signs in; nothing types the password), iframes, custom actions, and `--third-party` tours of a public site you do not own (analysis + beats under inverted press rules).
- Narration: local Kokoro (free/offline via `kokoro-onnx`; optional NVIDIA GPU on x86_64 Linux), OpenAI TTS (`gpt-4o-mini-tts`, `OPENAI_API_KEY`), ElevenLabs (`ELEVENLABS_API_KEY`), or macOS `say`. Naming an unavailable voice is an error — no silent fallback.
- Script writing through a pluggable LLM seam: local llama-server, Ollama, any OpenAI-compatible endpoint, OpenAI, or Anthropic.
- **macOS native** apps via Accessibility (`driver.bundleId`, or `driver.pid` / `COFISAMPLE_APP_PID`) when controls are exposed — needs Screen Recording + Accessibility and `swiftc`. Qt/PySide/PyQt usually work; Tkinter exposes few; Dear ImGui / pygame / games expose none unless you ship the Dear ImGui C++ bridge (`cofisample_bridge.cpp`).
- **Linux native** apps via AT-SPI (`--driver atspi`; `driver.session` auto|x11|private-wayland) — GTK verified; Qt where the app exposes accessibility; Tkinter and ImGui/pygame not supported yet. On X11, or on Wayland-only machines the app runs in a private headless Wayland session cofisampler launches (GTK verified; needs sway + wf-recorder). Recording your live GNOME/KDE desktop on Wayland isn't supported.
- Picture-in-picture presenter from the laptop camera, and using that take as narration (local whisper.cpp or OpenAI Whisper) — **macOS only**.

### Can't (today)

- Native desktop windows on Windows (no desktop driver). On Linux, Tkinter and ImGui/pygame are not supported yet; recording your live GNOME/KDE desktop on Wayland isn't supported (private headless Wayland session mode only).
- Windows as an install target.
- UIs with no accessibility surface (Dear ImGui without the bridge, pygame, canvas-drawn controls) on any OS.
- Camera / presenter recording on Linux.
- Inventing features or narration claims beyond what the app shows. Press safety is fixed: it will operate meaningful controls (Deploy, Run, Generate, …) and non-button controls (toggles, selects, graph ports), but it holds back log out / delete-class / pay-class labels; third-party mode refuses by default and only permits controls that provably change what you see. `--refuse`, `--no-press`, and `--no-follow-buttons` tighten that further. The LLM may widen what is noticed; it does not change what is willing to be pressed.

## Install

```bash
curl -fsSL https://keepdevops.github.io/cofisampler/install.sh | bash
```

Or from a clone:

```bash
./install.sh
./install.sh --with-kokoro
./install.sh --skip-playwright
./install.sh --dry-run
./install.sh --uninstall
```

The installer downloads the latest GitHub Release asset `cofisampler-<version>.tar.gz` plus `SHA256SUMS` from `keepdevops/cofisampler` (override with `COFISAMPLER_REPO`, tag `v<version>`), verifies the checksum (`sha256sum`, or `shasum -a 256` on macOS), unpacks the tarball’s single top-level dir into `~/.cofisampler/<version>` (`tar --strip-components=1`), points `~/.cofisampler/current` at that version, and symlinks `~/.local/bin/cofisample` to `~/.cofisampler/current/scripts/cofisample`.

After unpack it runs `npm install --omit=dev` in the install dir, then `npx playwright install chromium`. Pass `--skip-playwright` to skip Chromium.

With `--with-kokoro`, it creates `~/.cofisample/venv` from `python3.12` or `python3` >= 3.10, runs `pip install -r requirements.txt` from the install dir, and downloads Kokoro models into `~/.cofisample/models`.

## Requirements

- Node.js >= 22
- ffmpeg / ffprobe with libx264
- Python 3.12 or python3 >= 3.10 — only for local Kokoro (`~/.cofisample/venv`, models in `~/.cofisample/models`)
- Playwright Chromium (installed by the default installer unless `--skip-playwright`)

The installer checks these tools; it does not install system packages.

## Quick start

```bash
cofisample doctor
cofisample build --profile <dir> --url <app url>
cofisample render --profile <dir>
cofisample serve --profile <dir>
```

## Site

Product page: [https://keepdevops.github.io/cofisampler/](https://keepdevops.github.io/cofisampler/) (served from `/docs`).

Pricing: [https://keepdevops.github.io/cofisampler/pricing.html](https://keepdevops.github.io/cofisampler/pricing.html) — Free, Pro, and Team. Checkout for paid tiers opens at launch.

## Use it from your coding agent

After a UI change, coding agents (Claude Code, Cursor, Codex, and similar) can regenerate the demo video with the published skill — same honesty as [What it can and can't do](#what-it-can-and-cant-do): web demos on macOS/Linux; Linux native via AT-SPI (X11 or private headless Wayland) with the documented limits; no invented flags or narration claims.

Drop the skill into a project:

```bash
# copy the folder
cp -R skills/cofisampler-demo <your-project>/skills/cofisampler-demo

# or curl the raw file from main-1
mkdir -p <your-project>/skills/cofisampler-demo
curl -fsSL \
  https://raw.githubusercontent.com/keepdevops/cofisampler/main-1/skills/cofisampler-demo/SKILL.md \
  -o <your-project>/skills/cofisampler-demo/SKILL.md
```

This repo also ships agent entrypoints that point at the same steps:

- Claude Code: `.claude/commands/update-demo.md` → `/update-demo`
- Cursor: `.cursor/rules/update-demo.mdc`

## License

Proprietary. Copyright 2026 Bret Kuhne, Coficube LLC. All rights reserved. See [LICENSE](LICENSE).
