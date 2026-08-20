/**
 * cofisample profile: cofisample
 *
 * Scaffolded by `cofisample init` from a live probe of http://localhost:4180.
 * Every beat uses a built-in action, so this runs as-is:
 *
 *   cofisample doctor --profile .
 *   cofisample build  --profile .
 *
 * To make it good, edit beats.json — captions, order and hold times live there.
 * Or have cofisample write the dialogue for you from what the app says about
 * itself, as often as you like — it re-reads the live page each time:
 *
 *   cofisample script --profile . --dry-run     see what it would say
 *   cofisample script --profile .               write it (keeps a .bak)
 *
 * For anything the built-ins cannot express (a login, a streamed response, a
 * drag gesture), add an `actions` object here; see cofisample/README.md.
 */

export default {
  name: 'cofisample',
  beats: './beats.json',

  // How a person brings this app up before a capture. cofisample films a LIVE UI,
  // so fill this in — doctor, the wizard and the web UI all show it.
  // Two servers, and the second is not optional. The camera films the web UI on
  // :4180; the beats aim its probe and its doctor run at the bundled demo app on
  // :5170. Point a beat at :4180 instead and cofisample films itself filming
  // itself — the connect dialog would probe the very page being recorded.
  startup: [
    'python3 -m http.server 5170 --directory examples/demo-app',
    './scripts/cofisample up web   # detached; lands on http://localhost:4180',
    'wait for both to answer',
  ],

  // No themeTokens on purpose. Pointing this at ../../web/app.css looks right
  // and is not: overlay wants `--color-primary`, the UI declares `--primary`,
  // and overlay refuses a token file it cannot read rather than half-colouring
  // the cards. It would buy nothing anyway — app.css's palette is a deliberate
  // mirror of core/theme.mjs's fallback, so the built-in one is already this
  // product's colours.
  // themeTokens: '../../web/app.css',

  // Must be visible once the app has booted, or the run fails fast.
  ready: '#main',

  // Spoken narration, off by default — the burned-in caption cards already
  // carry the message where video autoplays muted, which is most feeds.
  // Turn this on and `cofisample build` also speaks the captions and writes
  // dist/hero.srt (LinkedIn takes it on upload) and dist/hero.vtt (Cloudflare
  // Stream, and the player's own caption track).
  //
  // A caption is written to be read at a glance, so it is often too terse to
  // speak — give such a beat a "narration" string in beats.json to say
  // something fuller, or "narration": false to keep it silent.
  //
  // Voices, worst to best: 'say' is the free macOS one and needs nothing;
  // 'local' is Kokoro, free and close to commercial quality but wants
  // `pip install kokoro-onnx soundfile` plus ~300MB of models; 'cloud' is
  // OpenAI/ElevenLabs and needs an API key. 'auto' picks the best available.
  // Kokoro, same as the demo profile. Every beat carries a fuller "narration"
  // string than its caption — the caption has 52 characters, the voice does not.
  // No Kokoro models installed? `cofisample narrate --provider say` still works.
  narration: { enabled: true, provider: 'local', voice: 'af_heart', rate: 170 },

  // A webcam clip composited into a corner. Each beat may set its own corner
  // with `"presenter": "top-left"`, or hide it with `"presenter": false` —
  // worth doing on a full-frame title beat.
  //
  // audio: 'narration' makes the recording the voice INSTEAD of a synthesised
  // one, and the caption sidecars are then transcribed from it rather than
  // written from the beat text (needs whisper.cpp, or an OPENAI_API_KEY).
  // presenter: { enabled: true, source: './capture/me.mp4',
  //              corner: 'bottom-right', size: 0.22, shape: 'circle',
  //              audio: 'none' },

  // Optional hooks:
  // async preflight({ url, log }) { /* throw to abort before recording */ },
  // async assertSelectors(page, log) { /* validate handles up front */ },
  // actions: { myAction: async (page, ctx) => { ... } },
};
