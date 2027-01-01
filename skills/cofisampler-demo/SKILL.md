---
name: cofisampler-demo
description: >-
  Regenerate a project's narrated demo video with cofisampler after a UI change,
  or when asked to update the demo, hero video, README GIF, poster, or captions.
  Use after shipping web UI work that should appear in hero.mp4 / poster.jpg /
  hero.vtt (or wherever the project README points).
---

# Regenerate a cofisampler demo

Public install surface only — use commands and flags documented in this repo's
`README.md` / `docs/index.html`. Do not invent flags or narration claims.

Documented CLI family:

```text
cofisample doctor|build|render|serve --profile <dir> [--url <app url>]
```

## 1. Check install

```bash
command -v cofisample
```

If missing, install from the one-liner (macOS / Linux; Windows unsupported):

```bash
curl -fsSL https://keepdevops.github.io/cofisampler/install.sh | bash
```

Optional installer switches from the docs: `--with-kokoro`, `--skip-playwright`.
Needs Node.js >= 22, ffmpeg/ffprobe with libx264, and Playwright Chromium unless skipped.

## 2. App must be running

Start the project's web app the usual way. Note the reachable URL (for example
`http://127.0.0.1:7860`). Capture targets a running URL — do not invent one.

## 3. Doctor

```bash
cofisample doctor --profile <dir> --url <url>
```

Fix toolchain / profile / URL issues before building. Doctor should pass cleanly.

## 4. Build

```bash
cofisample build --profile <dir> --url <url>
```

This walks the beat profile against the app URL (capture + narrate). Stay within
what the product can do: web apps on macOS/Linux; Linux native via AT-SPI
(`--driver atspi`; `driver.session` auto|x11|private-wayland) only within
documented limits (GTK verified; Qt where accessibility is exposed; not
Tkinter/ImGui/pygame). On Wayland-only machines the app runs in a private
headless Wayland session cofisampler launches (needs sway + wf-recorder) —
recording your live GNOME/KDE desktop on Wayland isn't supported. Do not claim
camera/presenter flows on Linux.

If you only need to re-encode existing capture/narration assets, the docs also
expose `cofisample render --profile <dir>` and `cofisample serve --profile <dir>`
for local preview — do not invent extra flags.

## 5. Copy demo media into the project

From the profile's `dist/` output, copy into the project's media location
(`docs/media/` in this repo, or wherever the project README / site points):

- `hero.mp4`
- `poster.jpg`
- `hero.vtt`

Update README or site references only if paths changed. Prefer committing the
media the project already expects; do not invent alternate filenames.

## 6. Voice-only refresh (`revoice`)

When capture and script are still correct and you only need a different voice,
use `revoice` — change voice only, not the tour. Do not invent flags; pass only
options the installed CLI accepts for that command (ask `cofisample --help` /
subcommand help if unsure). Naming an unavailable voice is an error — no silent
fallback. Providers documented today: local Kokoro, OpenAI TTS, ElevenLabs, or
macOS `say` (with their env keys when required).

## Failure handling

| Failure | What to do |
|---|---|
| `cofisample` missing / doctor fails | Install or fix Node, ffmpeg, Playwright Chromium, optional Kokoro venv/models |
| App URL unreachable | Start the app; confirm `--url` |
| Build/capture errors | Keep the profile honest; fix selectors/beats; re-run doctor then build |
| Voice / TTS errors | Use an available voice; set `OPENAI_API_KEY` / `ELEVENLABS_API_KEY` only when using those providers — never commit secrets |
| Login-gated app | Human signs in via `cofisample login` (saves session); nothing types the password |
| Wrong platform ask | Refuse: no Windows installer; no Linux camera/presenter; no live GNOME/KDE Wayland desktop capture; Linux native only via AT-SPI (X11 or private headless Wayland) within documented toolkit limits |

Stop and report rather than inventing workarounds, flags, or product claims.

## What NOT to do

- Never commit secrets (API keys, session dumps you should not share, passwords).
- Do not invent narration claims or features beyond what the app shows.
- Do not invent CLI flags or undocumented drivers.
- Do not imply presenter/camera on Linux, Windows install, live GNOME/KDE Wayland desktop capture, or Linux native beyond AT-SPI (X11 or private headless Wayland) with the documented toolkit limits.
- Do not press through safety limits: the tool holds back log out / delete-class / pay-class labels; third-party mode is restrictive by default. Documented tighteners include `--refuse`, `--no-press`, and `--no-follow-buttons` — only when the CLI documents them for your invocation.
