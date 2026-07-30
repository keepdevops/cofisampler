/**
 * herocap profile: demo-app
 *
 * Scaffolded by `herocap init` from a live probe of http://localhost:5170/.
 * Every beat uses a built-in action, so this runs as-is:
 *
 *   herocap doctor --profile .
 *   herocap build  --profile .
 *
 * To make it good, edit beats.json — captions, order and hold times live there.
 * For anything the built-ins cannot express (a login, a streamed response, a
 * drag gesture), add an `actions` object here; see herocap/README.md.
 */

export default {
  name: 'demo-app',
  beats: './beats.json',

  // How a person brings this app up before a capture. herocap films a LIVE UI,
  // so fill this in — doctor, the wizard and the web UI all show it.
  startup: [
    'python3 -m http.server 5170 --directory examples/demo-app',
    'wait for http://localhost:5170/ to answer',
  ],

  // No design tokens given, so captions use herocap's neutral palette.
  // Point this at your app's CSS custom properties to match your brand:
  // themeTokens: '../path/to/tokens.css',

  // Must be visible once the app has booted, or the run fails fast.
  ready: '#root',

  // Spoken narration. `herocap build` also speaks the captions and writes
  // dist/hero.srt + dist/hero.vtt. The burned-in caption cards are unchanged —
  // they carry the message where video autoplays muted.
  //
  // 'say' is the offline macOS voice: free, no key, good enough to draft with.
  // For a public cut, set OPENAI_API_KEY or ELEVENLABS_API_KEY and use 'cloud'.
  narration: { enabled: true, provider: 'say', voice: 'Samantha', rate: 170 },

  // Optional hooks:
  // async preflight({ url, log }) { /* throw to abort before recording */ },
  // async assertSelectors(page, log) { /* validate handles up front */ },
  // actions: { myAction: async (page, ctx) => { ... } },
};
