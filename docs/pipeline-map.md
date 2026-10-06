# Pipeline map

How a running app becomes a narrated video, and the decisions inside it: which controls a tour visits, how the voice is chosen, and what each stage checks before it trusts the one before it. Drawn from `main-1` on x86_64 Linux.

The same diagrams, as one page: https://claude.ai/artifact/HJC7Ft2Q62H5o9Yayd4qFG
(private to its owner). The drawings below are `docs/diagrams/*.svg`.

## The flow: tour once, build every time

![A tour runs explore, plan, fit and write once to produce beats.json; every build runs capture, degap, overlay, narrate and render through work/, then stamps the run.](diagrams/pipeline-flow.svg)

**Stages hand off through files in `work/`, not function calls,** so each one can be rerun alone, and each checks that what it finds belongs to this run. Narrate refuses a stale cut. Render refuses an undegapped cut and a narration track more than 0.5s out from the video. Fit runs before write so each line is sized to its beat's final screen time. Every render is kept: `dist/hero.mp4` links to this run's `hero-‹stamp›.mp4`, and `archive/‹stamp›/` holds a copy. The highlighted boxes changed most recently: explore (every card in a grid), render (an encoder check that failed 30 of 30 times here, and a poster taken from the title card at full opacity) and the stamp step (a re-render no longer writes through the link into the previous run's files).

## The logic: what a tour visits

![The checks a control passes before the tour visits it, and the reason logged for each skip.](diagrams/tour-logic.svg)

**Refusals are judged when a control is collected, so a refused one never reaches the queue.** Every skip is printed in the tour log with the reason shown on the right, which is how you can tell a missing feature from a skipped one. The highlighted check is the one that hid CofiSwarm's other seven coordinator patterns. With every-card mode on, a tour of the real app reaches all eight.

## The logic: which voice speaks

![Each voice setting comes from the first of the run flags, .cofisample-voice and the profile; an unusable engine stops the run naming the fix.](diagrams/voice-logic.svg)

**Each key resolves on its own,** so a run that changes only the speed keeps the profile's engine and voice. A voice name from the profile is not passed to a different engine, because `af_heart` means nothing to `say`. The browser's voice list comes from the Kokoro voices file, which is now read in Node without Python. An engine that can't list its voices, such as ElevenLabs or a custom command, gets a text box instead. Kokoro runs on an NVIDIA GPU only with `ONNX_PROVIDER=CUDAExecutionProvider` (about 3.6× faster here), and narration stops naming the fix rather than quietly falling back to the CPU.

## What changed on main-1

- **connect** · The Connect dialog is three screens: URL, the capture with its hotspots, then setup.
- **explore** · `--explore-all-cards` visits every card in a picker grid, with a checkbox in Connect.
- **plan** · Only the step that picks from a dropdown is planned as a `selectOption`; the clicks before it stay clicks.
- **capture** · The browser opens blank and capture's own `page.goto` waits for `domcontentloaded`, not `networkidle`.
- **render** · Encoders are listed once and then searched, so `pipefail` no longer turns a found `libx264` into "missing". The poster is the middle of the first beat.
- **stamp** · Every writer drops a leftover link before writing, so earlier runs' stamped files stay intact.
- **voice** · Kokoro voices are listed without Python, Re-voice has a Words/min field, and Kokoro runs on the GPU with `ONNX_PROVIDER`.
- **llm** · Discovery also scans Ollama :11434, LM Studio :1234 and vLLM :8000. `up llama` serves :9001 and finds models through `COFISAMPLE_LLAMA_MODELS_DIR`.
- **tests** · A stuck test fails after 60s by name. Fixed: a security test that checked nothing, a preview test bound to a fixed port, and a helper leaked when its handshake failed.
