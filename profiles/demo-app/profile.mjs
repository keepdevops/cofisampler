/**
 * cofisample profile: demo-app
 *
 * Scaffolded by `cofisample init` from a live probe of http://localhost:5170/.
 * Every beat uses a built-in action, so this runs as-is:
 *
 *   cofisample doctor --profile .
 *   cofisample build  --profile .
 *
 * To make it good, edit beats.json — captions, order and hold times live there.
 * For anything the built-ins cannot express (a login, a streamed response, a
 * drag gesture), add an `actions` object here; see cofisample/README.md.
 */

export default {
  name: 'demo-app',
  beats: './beats.json',

  // How a person brings this app up before a capture. cofisample films a LIVE UI,
  // so fill this in — doctor, the wizard and the web UI all show it.
  startup: [
    'python3 -m http.server 5170 --directory examples/demo-app',
    'wait for http://localhost:5170/ to answer',
  ],

  // No design tokens given, so captions use cofisample's neutral palette.
  // Point this at your app's CSS custom properties to match your brand:
  // themeTokens: '../path/to/tokens.css',

  // Must be visible once the app has booted, or the run fails fast.
  ready: '#root',

  // Spoken narration. `cofisample build` also speaks the captions and writes
  // dist/hero.srt + dist/hero.vtt. The burned-in caption cards are unchanged —
  // they carry the message where video autoplays muted.
  //
  // 'local' is Kokoro-82M: free, Apache-2.0, and clearly better than the macOS
  // 'say' voice on these lines. It is NOT zero-setup, unlike the rest of this
  // profile — it wants:
  //
  //     pip install kokoro-onnx soundfile
  //     kokoro-v1.0.onnx + voices-v1.0.bin in ~/.cofisample/models/
  //       https://github.com/thewh1teagle/kokoro-onnx/releases
  //     export COFISAMPLE_PYTHON=...   if those live in a venv or conda env
  //
  // `cofisample doctor` says which of those is missing. To render this profile
  // with no setup at all, drop to the built-in macOS voice:
  //     cofisample narrate --provider say
  narration: { enabled: true, provider: 'local', voice: 'af_heart', rate: 170 },

  // Optional hooks:
  // async preflight({ url, log }) { /* throw to abort before recording */ },
  // async assertSelectors(page, log) { /* validate handles up front */ },
  // actions: { myAction: async (page, ctx) => { ... } },
};
