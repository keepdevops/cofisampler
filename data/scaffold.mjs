// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Turn a probe into a working profile.
 *
 * The output is deliberately runnable-but-plain: beats built only from built-in
 * actions, captions that say what is happening, and no custom JavaScript. You
 * get a real video immediately, then edit beats.json to make it good.
 *
 * Nothing here invents selectors. Every beat is anchored to something probe.mjs
 * actually saw on the page, and a kind of beat is simply skipped when the app has
 * nothing to hang it on.
 */

import { narrationSource, replaceNarrationSource } from './profile-edit.mjs';
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { shedCut } from '../compute/pipeline/shed.mjs';
import { fingerprint } from '../compute/pipeline/fingerprint.mjs';
import { scaffoldFor } from '../compute/driver/index.mjs';
import { sampleInput, willRepair } from '../compute/writing/type-sample.mjs';
import { isSpecific } from '../compute/explore/selector-rank.mjs';

const VIDEO = { width: 1600, height: 900, fps: 30, theme: 'dark' };

/**
 * The video's frame, taken from the thing that was actually probed.
 *
 * The 1600x900 default is a BROWSER viewport, and it was the only size a
 * profile could have until a native window turned up with its own. Filming a
 * 1400x868 app at 1600x900 either letterboxes the picture or crops controls out
 * of it, and neither is visible until render — by which point the capture has
 * already been paid for.
 */
/**
 * Which driver this profile was scaffolded against, when it is not the default.
 *
 * A profile whose beats are anchored to `imgui:NNN` and whose driver is not
 * recorded will be captured with the BROWSER, which films a blank page and
 * fails every beat one at a time with no hint that the wrong driver was picked.
 * `pid` is deliberately absent: it changes every time the app starts, so it
 * belongs to the run (COFISAMPLE_APP_PID), not to the profile.
 */
/**
 * How to bring this application up, in the words that apply to ITS kind.
 *
 * "start it and wait for the url" is useless for a native app: the bridge is
 * inert unless COFISAMPLE_BRIDGE_PORT is set, so an app started the normal way
 * answers nothing, and doctor then reports a dead port with no hint that an
 * environment variable was the whole problem. doctor, the wizard and the web UI
 * all print these lines, so this is where that hint has to live.
 */
export function startupSteps(driver = {}, name, url) {
  return scaffoldFor(driver.name).startupSteps(driver, name, url);
}

export function driverBlock(driver = {}) {
  if (!driver.name) return null;
  return scaffoldFor(driver.name).block(driver);
}

export function videoBlock(probe = {}, opts = {}) {
  const w = Number(probe?.viewport?.width);
  const h = Number(probe?.viewport?.height);
  return {
    ...VIDEO,
    ...(Number.isFinite(w) && Number.isFinite(h) ? { width: w, height: h } : {}),
    url: probe.url,
    title: opts.title || opts.name,
    tagline: opts.tagline || `${opts.title || opts.name} — a walkthrough`,
  };
}
const PACING = { settle: 0.45, captionFade: 0.35, typeDelay: 45 };

// Chrome and utility controls make a poor headline action for a hero video.
// Scoring only — a utility button is still pressed when it is the only one.
import { mayOperate, UTILITY, workBoost } from '../compute/plan/refusals.mjs';
import { operable } from '../compute/explore/descriptor.mjs';

/**
 * A beat referencing an element, or null when the probe found nothing usable.
 *
 * @param {object} opts
 * @param opts.matchByText  add a text filter to disambiguate. Right for buttons
 *   and tabs; wrong for inputs (their "text" is a value, which hasText will not
 *   match) and wrong for landmarks (whose innerText is the entire section).
 */
function elementBeat(el, beat, /** @type {{ matchByText?: boolean }} */ opts = {}) {
  const { matchByText = true } = opts;
  if (!el) return null;
  // An element the probe found inside an iframe is only reachable through it.
  const frame = el.frame ? { frame: el.frame } : {};
  if (el.selector) {
    const out = { ...beat, ...frame, selector: el.selector };
    // Only disambiguate by text when the selector cannot stand alone.
    if (matchByText && el.text && !isSpecific(el.selector)) out.text = el.text;
    return out;
  }
  // Nothing stable — fall back to the element's OWN tag, never a guessed one.
  if (el.tag) {
    const out = { ...beat, ...frame, selector: el.tag };
    if (matchByText && el.text) out.text = el.text;
    return out;
  }
  return null;
}

/**
 * Choose the button most worth filming: a real, worded action rather than an
 * icon or a theme switch. Returns null when nothing looks meaningful, so the
 * beat is skipped and reported instead of being scaffolded broken.
 */
function pickButton(buttons = [], refuse = [], kind = 'own-app') {
  // A disabled button is not a candidate at any score: clicking it does not fail
  // fast, it burns the whole click timeout and leaves the beat's footage wrong.
  //
  // Neither is a refused one, and this was the last path in the codebase that
  // did not check. `init` picked its click by score alone, so a screen whose
  // best-scoring button was "Delete workspace" scaffolded a beat that deleted
  // the workspace — while `tour`, the LLM navigator and the control planner all
  // refused the same label. Filtered rather than penalised, for the reason in
  // plan.mjs: a refusal expressed as a score is one tweak from being outvoted.
  const scored = buttons
    .filter((b) => operable(b) && mayOperate(b, { refuse, kind }).ok)
    .map((b, i) => {
    const t = (b.text || '').trim();
    let score = -i * 0.1;                                  // gently prefer DOM order
    if (t.length >= 3) score += 3;                         // has actual words
    if (/\s/.test(t)) score += 2;                          // multi-word label
    if (!t) score -= 5;                                    // unlabelled
    if (t.length > 0 && t.length <= 2) score -= 4;         // icon glyph
    if (UTILITY.test(t) || UTILITY.test(b.selector || '')) score -= 6;
    // Same rule as plan.mjs, and literally the same function: two copies of
    // this scoring would eventually pick two different hero shots.
    score += workBoost(t);
    return { b, score };
  });
  scored.sort((x, y) => y.score - x.score);
  return scored.length > 0 && scored[0].score > 0 ? scored[0].b : null;
}

/**
 * Propose beats for whatever the probe found.
 * @returns `{ beats, notes }` — notes explain what was skipped and why.
 */
export function proposeBeats(probe, name) {
  // Order matters more than narrative here. The probe saw ONE state — the page
  // as it loads — so any beat that changes state (a click, a tab switch)
  // invalidates the handles later beats were built from. Observation beats
  // therefore come first and mutating ones last; reorder freely once you know
  // what your app actually does.
  const observe = [];
  const mutate = [];
  const notes = [];
  const ready = probe.ready || 'body';
  const beats = observe;   // beats.push(...) below appends to the observe group

  beats.push({
    id: '01-open',
    chapter: name,
    caption: probe.title ? probe.title : `${name}, live.`,
    action: 'hold',
    selector: ready,
    hold: 3,
    position: 'center',
  });

  const landmark = probe.landmarks?.[0];
  const hover = elementBeat(landmark, {
    id: '02-look',
    chapter: 'A look around',
    caption: 'This is the part that matters.',
    action: 'hover',
    hold: 3,
    position: 'bottom',
  }, { matchByText: false });
  if (hover) {
    hover.highlight = hover.selector;
    beats.push(hover);
  } else {
    notes.push('no landmark (header/main/section) found — skipped the hover beat');
  }

  const button = pickButton(probe.buttons);
  const click = elementBeat(button, {
    id: '03-do',
    chapter: 'Do something',
    caption: button?.text ? `One click: ${button.text}.` : 'One click does the work.',
    action: 'click',
    hold: 3,
    position: 'bottom',
  });
  if (click) {
    click.label = button.text || click.selector;
    click.id = '90-do';
    mutate.push(click);
  } else {
    notes.push(
      'no meaningful button found (disabled buttons, icons and theme/close '
      + 'toggles are skipped) — no click beat');
  }

  const tab = probe.tabs?.find(operable);
  if (tab?.text) {
    mutate.push({
      ...(tab.frame ? { frame: tab.frame } : {}),
      id: '80-tab',
      chapter: 'Elsewhere',
      caption: `There is more under ${tab.text}.`,
      action: 'tabTo',
      selector: tab.selector || '[role="tab"]',
      text: tab.text,
      hold: 3,
      position: 'bottom',
    });
  } else {
    notes.push('no tabs found — skipped the tabTo beat');
  }

  // Disabled/read-only inputs swallow a type beat the same way.
  const input = probe.inputs?.find(operable);
  const type = elementBeat(input, {
    id: '05-type',
    chapter: 'Ask it something',
    caption: 'Type, and it responds.',
    action: 'type',
    text: sampleInput(input, { repair: willRepair(probe.buttons) }),
    // Not submitting by default: pressing Enter on someone else's app could do
    // anything. Flip `submit` to true once you know what it triggers.
    submit: false,
    hold: 3,
    position: 'top',
  }, { matchByText: false });
  if (type) {
    beats.push(type);
  } else {
    notes.push('no text input found — skipped the type beat');
  }

  const scrollable = probe.scrollables?.[0];
  if (scrollable?.selector) {
    beats.push({
      ...(scrollable.frame ? { frame: scrollable.frame } : {}),
      id: '06-scroll',
      chapter: 'The whole picture',
      caption: 'Everything, end to end.',
      action: 'scroll',
      selector: scrollable.selector,
      scrollSeconds: 8,
      hold: 2,
      position: 'top',
    });
  } else {
    notes.push('nothing scrollable found — skipped the scroll beat');
  }

  const outro = {
    id: '99-outro',
    chapter: name,
    caption: `${name}.`,
    action: 'hold',
    selector: ready,
    hold: 3,
    position: 'center',
  };

  if (mutate.length > 0) {
    notes.push(
      `${mutate.length} state-changing beat(s) placed last (${mutate.map((b) => b.id).join(', ')}) `
      + 'so they cannot invalidate the others');
  }
  return { beats: [...observe, ...mutate, outro], notes };
}

/**
 * The fingerprint, rendered into the generated profile.mjs.
 *
 * Indented to sit inside the object literal, because a profile is read by
 * people as often as by the loader and a wall of one-line JSON is not.
 */
function fingerprintSource(print) {
  return JSON.stringify(print, null, 2).split('\n').join('\n  ');
}

function profileSource(name, url, ready, themeTokens, print, driver = {}, kind = 'own-app',
  narration = {}) {
  const third = kind === 'third-party';
  // Nothing to boot: it is someone else's site and it is already running.
  // Emitted as an empty literal rather than omitted, so the file still shows
  // the field and doctor's "bring this app up first" block stays silent.
  const startup = third ? '' : startupSteps(driver, name, url).map((step) => `    '${step.replace(/'/g, "\\'")}',`).join('\n');
  const startupBlock = third
    ? '  // Someone else runs this one, so there is nothing for you to start.\n  startup: [],'
    : `  // How a person brings this app up before a capture. cofisample films a LIVE UI,
  // so fill this in — doctor, the wizard and the web UI all show it.
  startup: [
${startup}
  ],`;
  const kindBlock = third
    ? `
  // This is a site we do NOT own. cofisample presses only what provably changes
  // what you see — never a control that emails an agent, books a viewing or
  // creates an account. See VIEW_ONLY in compute/plan/refusals.mjs.
  //
  // On the profile rather than only on the --third-party flag, so it sticks:
  // a later \`cofisample build --profile .\` cannot quietly run under own-app
  // rules because someone forgot a flag.
  kind: 'third-party',
`
    : '';
  // A site you do not control is redesigned without telling you, so a renamed
  // nav item must not stop a re-film. Advisory here, fatal for an app you own.
  const printNote = third
    ? `  // What this site looked like when the profile was scaffolded. For a site we
  // do not own this is a WARNING, not a refusal — someone else redesigns it on
  // their schedule, and a renamed tab is not a reason to refuse to film.
  fingerprint: ${fingerprintSource(print)},`
    : `  // What this application looked like when the profile was scaffolded. capture
  // compares it against whatever is answering the URL and refuses a DIFFERENT
  // app before it films one — two apps in one repository can easily share a
  // port, and every beat of the wrong one runs perfectly. Only wholesale
  // disagreement refuses: a renamed title or an added tab is fine. Delete this
  // to turn the check off.
  fingerprint: ${fingerprintSource(print)},`;
  const theme = themeTokens
    ? `\n  // Captions are coloured from your app's own design tokens.\n  themeTokens: '${themeTokens}',`
    : `\n  // No design tokens given, so captions use cofisample's neutral palette.\n  // Point this at your app's CSS custom properties to match your brand:\n  // themeTokens: '../path/to/tokens.css',`;

  return `/**
 * cofisample profile: ${name}
 *
 * Scaffolded by \`cofisample init\` from a live probe of ${url}.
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
 * drag gesture), add an \`actions\` object here; see cofisample/README.md.
 */

export default {
  name: '${name}',
  beats: './beats.json',
${kindBlock}
${startupBlock}
${theme}

  // Must be visible once the app has booted, or the run fails fast.
  ready: '${ready}',

${printNote}

  // \`cofisample build\` speaks the captions and writes dist/hero.srt (LinkedIn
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
  // \`pip install kokoro-onnx soundfile\` plus ~300MB of models; 'cloud' is
  // OpenAI/ElevenLabs and needs an API key.
  //
  // Kokoro by default because a hero video is usually going somewhere public.
  // If it is not installed, \`cofisample doctor\` says so and refuses in a second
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
    provider: '${narration.provider || 'local'}',${narration.voice ? `
    // Chosen when this application was connected. \`cofisample revoice --voice V
    // --save\` replaces it after hearing one; deleting the line falls back to
    // this engine's own default.
    voice: '${narration.voice}',` : ''}
  },

  // A webcam clip composited into a corner. Each beat may set its own corner
  // with \`"presenter": "top-left"\`, or hide it with \`"presenter": false\` —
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
`;
}

/**
 * Write a profile directory.
 *
 * @param {object} opts  `{ dir, name, probe, themeTokens, force, log, proposal, title, kind }`
 *   kind      'own-app' (default) or 'third-party'. Written INTO the profile,
 *             not just used here: a --third-party tour that only set the press
 *             policy for its own run would leave a profile that the next
 *             `cofisample build --profile .` runs under own-app rules.
 *   narration { provider, voice } chosen when the application was connected.
 *             Either may be null: "Kokoro, its own default voice" is a real
 *             answer, and inventing a voice id to go with a provider is the
 *             failure this must not commit — a pinned id that is missing fails
 *             at NARRATE, after the capture.
 *   proposal  an already-built { beats, notes }, so a caller that has run the
 *             dialogue writer over the proposed beats can scaffold the written
 *             version instead of the plain one. Omitted, the beats are proposed
 *             here exactly as before.
 * @returns `{ dir, files, notes }`
 * @throws if the target already holds a profile and force is not set — silently
 *         overwriting someone's edited beats would be unforgivable.
 */
export function scaffoldProfile(opts) {
  const { dir, name, probe, themeTokens = null, force = false } = opts;
  const log = opts.log || (() => {});
  if (!dir) throw new Error('scaffold: no target directory');
  if (!name) throw new Error('scaffold: no profile name');

  const profilePath = join(dir, 'profile.mjs');
  const beatsPath = join(dir, 'beats.json');
  const clash = [profilePath, beatsPath].filter((p) => existsSync(p));
  if (clash.length > 0 && !force) {
    throw new Error(
      `scaffold: ${clash.join(' and ')} already exist(s). ` +
      'Pass --force to overwrite, or choose another --dir.');
  }
  // The last capture and render belong to the beats we are about to replace.
  // Leaving them is how the preview player keeps showing the old video after
  // a walk that wrote a new script.
  if (force && clash.length > 0) shedCut(dir, log);

  const ready = probe.ready || 'body';
  const { beats, notes } = opts.proposal || proposeBeats(probe, name);

  // How the video SOUNDS is the person's, not the tour's. A --force re-tour
  // used to write the stock narration block over a hand-written one, and a
  // `style` brief had to be pasted back after every tour. Carried verbatim
  // (data/profile-edit.mjs:narrationSource) unless the caller chose a voice
  // just now — Connect's picker is a fresh decision. The replaced file is kept
  // as profile.mjs.bak either way, so nothing a person wrote is only in memory.
  const choseNow = opts.narration && Object.keys(opts.narration).length > 0;
  let kept = null;
  if (force && existsSync(profilePath)) {
    const old = readFileSync(profilePath, 'utf8');
    writeFileSync(`${profilePath}.bak`, old);
    if (!choseNow && /\bnarration\s*:/.test(old)) {
      kept = narrationSource(old);
      log(kept
        ? '\u2713 kept the narration block from the profile it replaced'
        : '  \u26a0 could not read the narration block in the profile it replaced — '
          + 'wrote the stock one; your settings are in profile.mjs.bak');
    }
  }

  mkdirSync(dir, { recursive: true });
  const generated = profileSource(name, probe.url, ready, themeTokens, fingerprint(probe), opts.driver || {},
    opts.kind || 'own-app', opts.narration || {});
  writeFileSync(profilePath, (kept && replaceNarrationSource(generated, kept)) || generated);
  writeFileSync(beatsPath, `${JSON.stringify({
    $comment: `Scaffolded by cofisample init from ${probe.url}. Edit captions and timings here.`,
    // title/tagline are what the preview player calls this app. Seeded from the
    // profile name so a fresh profile previews under its own name; edit freely.
    // The product's name, not the profile directory's. `name` is a slug someone
    // typed at the command line ("cofi-flow"); putting it on the title card
    // puts an internal identifier in the picture. Falls back to the slug only
    // when nothing better was observed.
    video: videoBlock(probe, { ...opts, name }),
    ...(driverBlock(opts.driver || {}) ? { driver: driverBlock(opts.driver) } : {}),
    // The tour's chosen hold ceiling, so a later `fit` stretches to the same
    // pace (compute/plan/fit.mjs:holdCeiling). The rest is the measured default.
    pacing: opts.pacing?.maxHold !== undefined ? { ...PACING, maxHold: opts.pacing.maxHold } : PACING,
    beats,
  }, null, 2)}\n`);

  log(`✓ wrote ${profilePath}`);
  log(`✓ wrote ${beatsPath} — ${beats.length} beats`);
  for (const n of notes) log(`  · ${n}`);

  return { dir, files: [profilePath, beatsPath], notes, beats };
}
