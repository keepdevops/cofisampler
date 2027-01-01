---
description: Regenerate the project demo video with cofisampler after a UI change
---

Follow the cofisampler demo skill end-to-end. Read and obey
`skills/cofisampler-demo/SKILL.md` (same steps as below). Use only documented
`cofisample` commands/flags from this repo's README / docs — do not invent flags
or narration claims.

1. Ensure install: `command -v cofisample`, or
   `curl -fsSL https://keepdevops.github.io/cofisampler/install.sh | bash`
2. Make sure the app is running; note its URL.
3. `cofisample doctor --profile <dir> --url <url>`
4. `cofisample build --profile <dir> --url <url>`
5. Copy `dist/hero.mp4`, `poster.jpg`, and `hero.vtt` into the project's
   `docs/media/` (or wherever its README points).
6. Use `revoice` only when changing voice (not the tour); do not invent flags.
7. On failure: fix toolchain / URL / profile; never commit secrets; never invent
   features or narration beyond what the app shows.
