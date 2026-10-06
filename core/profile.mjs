/**
 * A profile is everything about ONE application that cofisample cannot know:
 * which URL, which DOM handles, which beats, how to tell the app is ready, and
 * where its design tokens live.
 *
 * The engine (capture/degap/overlay/render) knows none of that. Everything
 * app-shaped lives behind this contract.
 *
 * A profile is an ES module exporting a default object:
 *
 *   export default {
 *     name: 'my-app',                     // used in logs and by the player
 *     beats: './capture/beats.json',      // relative to the profile file
 *     kind: 'own-app',                    // or 'third-party': a public site we
 *                                         //   do not own. Recorded HERE rather
 *                                         //   than on the tour flag so it
 *                                         //   sticks to the site for every
 *                                         //   later build.
 *     actions: { ...customActions },      // merged OVER the built-ins
 *     themeTokens: '../src/styles/tokens.css',          // optional
 *     work: './work',                     // optional, defaults to <profile>/work
 *     dist: './dist',                     // optional
 *     startup: [                          // optional: how a HUMAN brings this
 *       'cd ~/app && npm run dev',        //   app up. cofisample cannot know this,
 *       'press Launch in the UI',         //   and it differs per app, so the UX
 *     ],                                  //   shows it instead of guessing.
 *     serve: {                            // optional: how COFISAMPLE brings it up
 *       command: 'python app.py',         //   argv, never a shell
 *       url: 'http://127.0.0.1:5050',     //   defaults to video.url
 *       cwd: '.', timeoutMs: 40000,       //   cwd is profile-relative
 *       reuse: true,                      //   already answering → attach
 *     },
 *     storageState: './auth.json',        // optional: session from `cofisample login`
 *     narration: {                        // optional; off unless enabled
 *       enabled: true,                    //   include narrate in `cofisample build`
 *       provider: 'say',                  //   'say' (offline) | 'cloud' | 'auto'
 *       voice: 'Samantha',                //   provider-specific voice
 *       rate: 170,                        //   words per minute (say only)
 *       maxTempo: 1.35,                   //   most a long line may be sped up
 *     },
 *     presenter: {                        // optional; off unless enabled
 *       enabled: true,                    //   composite a webcam clip in a corner
 *       source: './capture/me.mp4',       //   profile-relative path to the clip
 *       corner: 'bottom-right',           //   default corner; a beat may override
 *       size: 0.22,                       //   fraction of the frame's width
 *       margin: 32,                       //   px from the frame edge
 *       shape: 'rect',                    //   'rect' | 'circle'
 *       audio: 'none',                    //   'narration' makes it the voice track
 *     },
 *     ready: '.cf-patterns',              // optional: must be visible after load
 *     async assertSelectors(page, log) {},// optional: validate the DOM up front
 *     async preflight({ url, log }) {},   // optional; throw to abort the run
 *   }
 *
 * Validation is deliberately strict and loud: a profile typo should fail at
 * startup naming the field, not 40s into a recording as a missing selector.
 */

import { readFileSync, statSync } from 'node:fs';
import { normalizeServe } from './serve-app.mjs';
import { pathToFileURL } from 'node:url';
import { dirname, isAbsolute, resolve } from 'node:path';
import { normalizePresenter } from './presenter.mjs';

/** Resolve a profile-relative path against the profile's own directory. */
function fromProfile(dir, p) {
  return isAbsolute(p) ? p : resolve(dir, p);
}

/**
 * Load and validate a profile.
 *
 * @param profilePath path to the profile module, or to a directory containing
 *                    `profile.mjs`.
 * @returns { name, dir, beats, spec, actions, themeTokens, work, dist, preflight }
 */
/**
 * Load and validate a profile.
 *
 * @param profilePath path to the profile module, or to a directory containing
 *                    `profile.mjs`.
 * @returns { name, dir, beats, spec, actions, themeTokens, work, dist, preflight }
 */
export async function loadProfile(profilePath) {
  const target = /\.mjs$|\.js$/.test(profilePath)
    ? resolve(profilePath)
    : resolve(profilePath, 'profile.mjs');

  let mod;
  try {
    // Query string busts the ESM cache. The web UI's long-lived process otherwise
    // keeps the first profile.mjs it loaded, so Advanced still said :7788 after
    // beats.json and the file on disk had moved to the live port.
    const href = `${pathToFileURL(target).href}?t=${statSync(target).mtimeMs}`;
    mod = await import(href);
  } catch (err) {
    throw new Error(
      `cofisample: could not load profile ${target} — ${err.message}\n` +
      '  A profile is an ES module with a default export; see cofisample/README.md.');
  }

  const p = mod.default;
  if (!p || typeof p !== 'object') {
    throw new Error(`cofisample: profile ${target} has no default export object`);
  }

  const dir = dirname(target);
  const missing = ['name', 'beats'].filter((k) => !p[k]);
  if (missing.length > 0) {
    throw new Error(
      `cofisample: profile ${target} is missing required field(s): ${missing.join(', ')}`);
  }
  if (p.actions !== undefined
      && (typeof p.actions !== 'object' || Array.isArray(p.actions))) {
    throw new Error(`cofisample: profile ${p.name}: "actions" must be an object of named functions`);
  }
  if (p.startup !== undefined
      && !(typeof p.startup === 'string' || Array.isArray(p.startup))) {
    throw new Error(
      `cofisample: profile ${p.name}: "startup" must be a string or an array of steps`);
  }
  // Whose application this is. It decides what cofisample will press, so a typo
  // must not read as "not third-party" — 'thirdparty' would then quietly tour
  // someone else's site under own-app rules and press its Contact button.
  if (p.kind !== undefined && p.kind !== 'own-app' && p.kind !== 'third-party') {
    throw new Error(
      `cofisample: profile ${p.name}: "kind" must be 'own-app' or 'third-party' `
      + `(got ${JSON.stringify(p.kind)}) — delete the field for an app you own`);
  }
  if (p.narration !== undefined
      && (typeof p.narration !== 'object' || p.narration === null || Array.isArray(p.narration))) {
    throw new Error(
      `cofisample: profile ${p.name}: "narration" must be an object ` +
      '({ enabled, provider, voice, rate, maxTempo })');
  }
  // The local provider spawns `command` as argv. A non-string here would reach
  // the tokenizer and fail there, naming the wrong file — catch it at load.
  for (const key of ['command', 'model', 'vocoder', 'voices']) {
    if (p.narration?.[key] !== undefined && typeof p.narration[key] !== 'string') {
      throw new Error(
        `cofisample: profile ${p.name}: "narration.${key}" must be a string`);
    }
  }
  // The writer's voice brief (core/script/cloud.mjs). Sent into every model
  // request, so it is held to a brief's size: a sentence or two of HOW to
  // sound. Longer is a second system prompt, and belongs in a custom writer.
  const style = p.narration?.style;
  if (style !== undefined && (typeof style !== 'string' || style.length > 400)) {
    throw new Error(
      `cofisample: profile ${p.name}: "narration.style" must be a string of at most 400 characters `
      + `(got ${typeof style === 'string' ? `${style.length} characters` : typeof style}) — `
      + 'a sentence or two on how the narration should sound, e.g. "dry, confident, for developers"');
  }
  if (p.presenter !== undefined
      && (typeof p.presenter !== 'object' || p.presenter === null || Array.isArray(p.presenter))) {
    throw new Error(
      `cofisample: profile ${p.name}: "presenter" must be an object ` +
      '({ enabled, source, corner, size, margin, shape, audio })');
  }
  for (const fn of ['preflight', 'assertSelectors']) {
    if (p[fn] !== undefined && typeof p[fn] !== 'function') {
      throw new Error(`cofisample: profile ${p.name}: "${fn}" must be a function`);
    }
  }

  const beatsPath = fromProfile(dir, p.beats);
  let spec;
  try {
    spec = JSON.parse(readFileSync(beatsPath, 'utf8'));
  } catch (err) {
    throw new Error(`cofisample: profile ${p.name}: cannot read beats ${beatsPath} — ${err.message}`);
  }
  // A URL is required only for a driver that opens one. A native app has no URL
  // at all — the ax driver finds its application by bundle id or pid, and imgui
  // by a bridge port — so demanding one here rejected a perfectly good profile
  // that a tour had just written, with a message about a page that was never
  // part of the picture.
  //
  // Keyed on the profile's own driver block rather than on a driver name, so a
  // fourth driver needs no edit here. Absent means the browser, which is the
  // default and does need a URL.
  if (!spec.video?.url && !spec.driver?.name) {
    throw new Error(`cofisample: ${beatsPath} has no video.url — the engine has no page to open`);
  }
  if (!Array.isArray(spec.beats) || spec.beats.length === 0) {
    throw new Error(`cofisample: ${beatsPath} defines no beats`);
  }
  const unnamed = spec.beats.filter((b) => !b.id || !b.action);
  if (unnamed.length > 0) {
    throw new Error(
      `cofisample: ${beatsPath} has ${unnamed.length} beat(s) missing "id" or "action"`);
  }

  return {
    name: p.name,
    dir,
    beatsPath,
    spec,
    actions: p.actions || {},
    // Defaulted, not required: every profile written before third-party mode
    // existed omits it, and an app you own is the overwhelming case.
    kind: p.kind || 'own-app',
    themeTokens: p.themeTokens ? fromProfile(dir, p.themeTokens) : null,
    work: fromProfile(dir, p.work || 'work'),
    dist: fromProfile(dir, p.dist || 'dist'),
    // Normalised to an array so every consumer renders it the same way.
    startup: alignStartup(p.startup ? [].concat(p.startup) : [], spec),
    // The executable half of `startup`: a command cofisample runs itself, so a
    // Flask or NiceGUI profile is one command instead of two terminals. cwd is
    // resolved here for the same reason storageState is — a relative path in a
    // profile means "beside the profile", never "beside wherever cofisample ran".
    serve: (() => {
      const cfg = normalizeServe(p.serve, spec);
      return cfg ? { ...cfg, cwd: cfg.cwd ? fromProfile(dir, cfg.cwd) : null } : null;
    })(),
    storageState: p.storageState ? fromProfile(dir, p.storageState) : null,
    // Off unless the profile opts in, so every existing profile keeps rendering
    // the silent cut it rendered before narration existed.
    narration: { enabled: false, ...(p.narration || {}) },
    // Same opt-in bargain as narration: off unless the profile says otherwise, so
    // every existing profile keeps compositing exactly the layers it did before.
    // The clip path is resolved here because overlay.mjs runs with a work
    // directory, not the profile's, and would otherwise resolve it against cwd.
    presenter: (() => {
      const cfg = normalizePresenter(p.presenter, p.name);
      return { ...cfg, source: cfg.source ? fromProfile(dir, cfg.source) : null };
    })(),
    ready: p.ready || null,
    // What the application looked like when this profile was scaffolded, so
    // capture can refuse a DIFFERENT app answering the same URL. Absent on every
    // profile written before this existed, and absent means no check — see
    // core/fingerprint.mjs.
    fingerprint: p.fingerprint || null,
    assertSelectors: p.assertSelectors || null,
    preflight: p.preflight || null,
  };
}

/**
 * Keep human startup steps pointed at the URL/port beats.json currently uses.
 *
 * Scaffold writes a literal port into profile.mjs. Editing video.url later
 * (or a recut that only rewrote beats) left Advanced and doctor telling you
 * to wait on :7788 while the live bridge was elsewhere.
 */
export function alignStartup(startup = [], spec = {}) {
  const steps = [].concat(startup || []);
  const url = spec.video?.url;
  if (!url) return steps;
  let port = spec.driver?.port;
  try {
    const parsed = new URL(url);
    if (port == null && parsed.port) port = Number(parsed.port);
  } catch {
    // Leave the written steps alone if video.url is not a URL.
    return steps;
  }
  return steps.map((st) => {
    let s = String(st);
    s = s.replace(/https?:\/\/[^\s]+\/widgets\b/g, url.replace(/\/$/, ''));
    if (port != null && Number.isFinite(Number(port))) {
      const p = Number(port);
      s = s.replace(/\bCOFISAMPLE_BRIDGE_PORT=\d+/g, `COFISAMPLE_BRIDGE_PORT=${p}`);
      s = s.replace(/\bHEROCAP_BRIDGE_PORT=\d+/g, `HEROCAP_BRIDGE_PORT=${p}`);
    }
    return s;
  });
}
