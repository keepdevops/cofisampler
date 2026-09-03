/**
 * cofisample profile: getbootstrap-com
 *
 * Scaffolded by `cofisample init` from a live probe of https://getbootstrap.com/docs/5.3/components/buttons/.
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
  name: 'getbootstrap-com',
  beats: './beats.json',

  // This is a site we do NOT own. cofisample presses only what provably changes
  // what you see — never a control that emails an agent, books a viewing or
  // creates an account. See VIEW_ONLY in core/refusals.mjs.
  //
  // On the profile rather than only on the --third-party flag, so it sticks:
  // a later `cofisample build --profile .` cannot quietly run under own-app
  // rules because someone forgot a flag.
  kind: 'third-party',

  // How a person brings this app up before a capture. cofisample films a LIVE UI,
  // so fill this in — doctor, the wizard and the web UI all show it.
  startup: [
    'start getbootstrap-com and wait for https://getbootstrap.com/docs/5.3/components/buttons/ to answer',
  ],

  // No design tokens given, so captions use cofisample's neutral palette.
  // Point this at your app's CSS custom properties to match your brand:
  // themeTokens: '../path/to/tokens.css',

  // Must be visible once the app has booted, or the run fails fast.
  ready: 'main',

  // What this application looked like when the profile was scaffolded. capture
  // compares it against whatever is answering the URL and refuses a DIFFERENT
  // app before it films one — two apps in one repository can easily share a
  // port, and every beat of the wrong one runs perfectly. Only wholesale
  // disagreement refuses: a renamed title or an added tab is fine. Delete this
  // to turn the check off.
  fingerprint: {
    "title": "Buttons · Bootstrap v5.3",
    "ready": "main",
    "nav": [
      "Bootstrap",
      "Docs",
      "Examples",
      "Icons",
      "Blog",
      "Introduction",
      "Download",
      "Contents"
    ]
  },

  // `cofisample build` speaks the captions and writes dist/hero.srt (LinkedIn
  // takes it on upload) and dist/hero.vtt (Cloudflare Stream, and the player's
  // own caption track). The burned-in cards still carry the message where video
  // autoplays muted, which is most feeds — the voice is the second track, not
  // a replacement for them.
  //
  // A caption is written to be read at a glance, so it is often too terse to
  // speak — give such a beat a "narration" string in beats.json to say
  // something fuller, or "narration": false to keep it silent.
  //
  // Voices, worst to best: 'say' is the free macOS one and needs nothing;
  // 'local' is Kokoro, free and close to commercial quality but wants
  // `pip install kokoro-onnx soundfile` plus ~300MB of models; 'cloud' is
  // OpenAI/ElevenLabs and needs an API key.
  //
  // Kokoro by default because a hero video is usually going somewhere public.
  // If it is not installed, `cofisample doctor` says so and refuses in a second
  // — it does not quietly fall back, because a run that silently used the free
  // voice ships a public video in the wrong one. Change it to 'say' for a
  // zero-install voice.
  //
  // Not 'auto': that takes the first AVAILABLE provider, so an exported API key
  // would silently decide the voice, and the same profile would render
  // differently on a different machine.
  //
  // No "voice" pinned on purpose. A voice id missing from the installed voices
  // file fails at NARRATE, after the capture — the expensive part. Each
  // provider's own default is always present.
  narration: {
    enabled: true,
    provider: 'local',
    // Chosen when this application was connected. `cofisample revoice --voice V
    // --save` replaces it after hearing one; deleting the line falls back to
    // this engine's own default.
    voice: 'af_heart',
  },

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
