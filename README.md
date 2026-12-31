# cofisampler

Public install surface for **cofisampler** — turn a running web app into a narrated demo video.

Application source is private. This repository ships the installer, release downloads, and the product site on GitHub Pages (`/docs` on `main` after the repo rename to `keepdevops/cofisampler`).

## What it does

A modular, multi-stage pipeline:

1. **Capture** — Playwright headless Chromium walks a profile of beats against your app URL.
2. **Narrate** — local Kokoro TTS (`kokoro-onnx`, voices such as `af_heart`) or other providers.
3. **Render** — ffmpeg writes an `mp4`, `poster.jpg`, and VTT/SRT captions.

Commands: `cofisample doctor|build|render|serve --profile <dir> [--url <app url>]`.

## Install

```bash
curl -fsSL https://keepdevops.github.io/cofisampler/install.sh | bash
```

Or from a clone:

```bash
./install.sh
./install.sh --with-kokoro --with-playwright
./install.sh --dry-run
./install.sh --uninstall
```

The installer downloads the latest GitHub Release asset `cofisampler-<version>.tar.gz` plus `SHA256SUMS` from `keepdevops/cofisampler` (override with `COFISAMPLER_REPO`), verifies the checksum, unpacks to `~/.cofisampler/<version>`, and symlinks `cofisample` into `~/.local/bin`.

## Requirements

- Node.js
- ffmpeg / ffprobe
- Python 3.12 — only for local Kokoro (`~/.cofisample/venv`, models in `~/.cofisample/models`)
- Playwright Chromium (`npx playwright install chromium` or `--with-playwright`)

The installer checks for Node and ffmpeg; it does not install system packages.

## Quick start

```bash
cofisample doctor
cofisample build --profile <dir> --url <app url>
cofisample render --profile <dir>
cofisample serve --profile <dir>
```

## Site

Product page: [https://keepdevops.github.io/cofisampler/](https://keepdevops.github.io/cofisampler/) (served from `/docs`).

## License

Proprietary. Copyright 2026 Bret Kuhne, Coficube LLC. All rights reserved. See [LICENSE](LICENSE).
