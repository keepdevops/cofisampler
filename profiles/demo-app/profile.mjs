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

  // Optional hooks:
  // async preflight({ url, log }) { /* throw to abort before recording */ },
  // async assertSelectors(page, log) { /* validate handles up front */ },
  // actions: { myAction: async (page, ctx) => { ... } },
};
