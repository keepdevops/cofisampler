// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Scaffolding is only useful if what it writes actually runs. The cases here are
 * the ones that produced a broken first video: a beat aimed at a control the app
 * will not let anyone drive.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, existsSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { proposeBeats, scaffoldProfile, videoBlock, driverBlock, startupSteps } from './scaffold.mjs';

const btn = (text, extra = {}) => ({
  selector: `button.${text.split(' ')[0].toLowerCase()}`, text, tag: 'button', ...extra,
});

const base = { url: 'http://localhost:3000', ready: '#root', title: 'App' };

test('a disabled button is never the click beat', () => {
  const { beats, notes } = proposeBeats({
    ...base,
    buttons: [btn('Configure Agents', { disabled: true }), btn('Open Report')],
  }, 'App');
  const click = beats.find((b) => b.action === 'click');
  assert.equal(click.text ?? click.label, 'Open Report');
  assert.ok(!notes.some((n) => /no meaningful button/.test(n)));
});

test('all buttons disabled means no click beat, and it says so', () => {
  const { beats, notes } = proposeBeats({
    ...base,
    buttons: [btn('Configure Agents', { disabled: true })],
  }, 'App');
  assert.equal(beats.find((b) => b.action === 'click'), undefined);
  assert.ok(notes.some((n) => /disabled/.test(n)), notes.join('\n'));
});

test('disabled tabs and inputs are skipped for their beats', () => {
  const { beats } = proposeBeats({
    ...base,
    buttons: [],
    tabs: [{ selector: '.tab', text: 'Locked', tag: 'a', disabled: true },
      { selector: '.tab', text: 'Live', tag: 'a' }],
    inputs: [{ selector: '#q', text: null, tag: 'input', disabled: true },
      { selector: '#search', text: null, tag: 'input' }],
  }, 'App');
  assert.equal(beats.find((b) => b.action === 'tabTo').text, 'Live');
  assert.equal(beats.find((b) => b.action === 'type').selector, '#search');
});

test('init does not scaffold a click on a destructive button', () => {
  // This was the last path that picked its click by score alone, while tour,
  // the LLM navigator and the control planner all refused the same label. On a
  // screen whose best-scoring button was "Delete workspace", `init` wrote a beat
  // that deleted the workspace.
  const base = {
    ready: '#app', inputs: [], scrollables: [],
    landmarks: [{ selector: 'main', tag: 'main', text: 'Home' }],
  };
  const btn = (text, selector) => ({ text, selector, disabled: false });

  const only = proposeBeats({ ...base, buttons: [btn('Delete workspace', '#rm')] }, 'x');
  assert.equal(only.beats.some((b) => b.action === 'click'), false,
    'no click beat at all rather than a destructive one');

  const mixed = proposeBeats({
    ...base, buttons: [btn('Delete workspace', '#rm'), btn('Run report', '#go')],
  }, 'x');
  const click = mixed.beats.find((b) => b.action === 'click');
  assert.equal(click.selector, '#go', 'the survivable button is chosen');
});

test('Cancel is a clickable action, not dropped as chrome', () => {
  const { beats } = proposeBeats({
    ...base,
    buttons: [{ text: 'Cancel', selector: '#c', disabled: false }],
  }, 'x');
  assert.equal(beats.find((b) => b.action === 'click')?.selector, '#c');
});

test('a utility button loses to one that does something', () => {
  // `settings` and `toggle` were dropped from UTILITY when the list moved into
  // refusals.mjs, which quietly promoted a Settings button to headline action.
  const probe = {
    ready: '#app', inputs: [], scrollables: [],
    landmarks: [{ selector: 'main', tag: 'main', text: 'Home' }],
    buttons: [{ text: 'Settings', selector: '#s', disabled: false },
      { text: 'Run report', selector: '#go', disabled: false }],
  };
  const { beats } = proposeBeats(probe, 'x');
  assert.equal(beats.find((b) => b.action === 'click').selector, '#go');
});

/* ── What it writes has to be a file that loads ───────────────────────────── */

test('the profile it writes is valid JavaScript that carries the fingerprint', async () => {
  // scaffoldProfile GENERATES source, and nothing used to parse what it
  // generated — a template that emitted a stray quote would ship a profile
  // that fails at import time, long after the scaffold reported success.
  const dir = mkdtempSync(join(tmpdir(), 'cofisample-scaffold-'));
  scaffoldProfile({
    dir,
    name: 'launcher',
    probe: {
      ...base,
      title: 'Distillation Launcher',
      copy: { title: 'Distillation Launcher', nav: ['Configure & Launch', 'Data Prep', 'Help'] },
      buttons: [btn('Launch run')],
    },
  });
  const mod = await import(pathToFileURL(join(dir, 'profile.mjs')).href);
  assert.equal(mod.default.fingerprint.title, 'Distillation Launcher');
  assert.deepEqual(mod.default.fingerprint.nav, ['Configure & Launch', 'Data Prep', 'Help']);
  rmSync(dir, { recursive: true, force: true });
});

test('an app name carrying a quote does not break the profile it writes', () => {
  // The title comes off someone else's page, so it is untrusted input to a
  // code generator. An apostrophe is the everyday case.
  const dir = mkdtempSync(join(tmpdir(), 'cofisample-scaffold-'));
  scaffoldProfile({
    dir,
    name: 'quoted',
    probe: {
      ...base,
      copy: { title: "Sam's 'Launcher'", nav: ['A `tick`', 'B "quote"', 'C ${x}'] },
      buttons: [btn('Launch run')],
    },
  });
  const src = readFileSync(join(dir, 'profile.mjs'), 'utf8');
  rmSync(dir, { recursive: true, force: true });
  // Parse it the way the loader will, without executing it.
  assert.doesNotThrow(() => new Function(src.replace(/^export default/m, 'return')),
    'generated profile.mjs must parse');
});

/* ── Narration ────────────────────────────────────────────────────────────── */

const scaffoldTo = (over = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'cofisample-scaffold-'));
  scaffoldProfile({
    dir,
    name: 'launcher',
    probe: { ...base, copy: { title: 'Launcher', nav: ['A', 'B', 'C'] }, buttons: [btn('Launch run')] },
    ...over,
  });
  return dir;
};

test('a scaffolded profile is narrated, not silent', () => {
  // "Scaffold any application and build a NARRATED video" was not true: the
  // narration block was written as a comment, so every profile cofisample
  // produced had no voice, no hero.srt and no hero.vtt.
  const dir = scaffoldTo();
  const src = readFileSync(join(dir, 'profile.mjs'), 'utf8');
  rmSync(dir, { recursive: true, force: true });
  assert.match(src, /^\s*narration:\s*\{/m, 'the block must be live, not commented out');
});

test('the scaffold names a voice engine rather than asking for the best one', () => {
  // 'auto' takes the first AVAILABLE provider, so an exported API key would
  // silently decide the voice of something being published — and the same
  // profile would render in a different voice on a different machine. Aiming
  // high has to mean naming what it aims at.
  const dir = scaffoldTo();
  const mod = readFileSync(join(dir, 'profile.mjs'), 'utf8');
  rmSync(dir, { recursive: true, force: true });
  assert.match(mod, /provider:\s*'local'/);
  assert.doesNotMatch(mod, /provider:\s*'auto'/);
});

test('the scaffold does not pin a voice id', () => {
  // A voice that is not in the installed voices file fails at NARRATE — after
  // the capture, which is the expensive part. The provider's own default is
  // always present, so not choosing is the safer choice. This is the trap
  // .claude/skills/run-cofisample/SKILL.md already records against the demo
  // profile's pinned Kokoro voice.
  const dir = scaffoldTo();
  const src = readFileSync(join(dir, 'profile.mjs'), 'utf8');
  rmSync(dir, { recursive: true, force: true });
  const block = src.slice(src.indexOf('narration:'), src.indexOf('narration:') + 400);
  assert.doesNotMatch(block, /^\s*voice:/m, `pinned a voice:\n${block}`);
});

test('the narrated profile still loads', async () => {
  const dir = scaffoldTo();
  const mod = await import(pathToFileURL(join(dir, 'profile.mjs')).href);
  rmSync(dir, { recursive: true, force: true });
  assert.equal(mod.default.narration.enabled, true);
  assert.equal(mod.default.narration.provider, 'local');
});

test('a scaffolded video is the size of the window that was probed', () => {
  // The default 1600x900 is a browser viewport. A native app's window is
  // whatever size it is, and filming it at the wrong size either letterboxes
  // the picture or crops controls out of it — neither visible until render.
  const spec = videoBlock({ url: 'imgui://x', viewport: { width: 1400, height: 868 } }, {});
  assert.equal(spec.width, 1400);
  assert.equal(spec.height, 868);
});

test('a probe with no viewport still gets a sensible video size', () => {
  const spec = videoBlock({ url: 'http://x' }, {});
  assert.equal(spec.width, 1600);
  assert.equal(spec.height, 900);
});

test('a profile scaffolded with a non-browser driver records which driver it was', () => {
  // Otherwise `capture` defaults to the browser and films a blank page where a
  // native app should be — and the beats' `imgui:NNN` selectors would fail one
  // by one with no hint that the wrong driver was ever chosen.
  const spec = driverBlock({ name: 'imgui', port: 7788 });
  assert.equal(spec.name, 'imgui');
  assert.equal(spec.port, 7788);
});

test('the browser driver writes no block, because it is the default', () => {
  // A `driver: {name: "cdp"}` in every profile ever scaffolded is noise that
  // then has to be explained.
  assert.equal(driverBlock({ name: 'cdp' }), null);
});

test('a native profile tells you the ONE thing that makes it filmable', () => {
  // "start aigui and wait for the url to answer" is useless for a native app:
  // the bridge is inert unless COFISAMPLE_BRIDGE_PORT is set, so an app started
  // the normal way answers nothing and doctor reports a dead port with no hint
  // that an env var was the whole problem.
  const steps = startupSteps({ name: 'imgui', port: 7788 }, 'aigui', 'http://127.0.0.1:7788/widgets');
  assert.match(steps.join('\n'), /COFISAMPLE_BRIDGE_PORT=7788/);
});

test('a browser profile keeps the step it always had', () => {
  const steps = startupSteps({ name: 'cdp' }, 'shop', 'http://localhost:3000');
  assert.deepEqual(steps, ['start shop and wait for http://localhost:3000 to answer']);
});

test('overwriting a profile sheds the last video so the preview is not the old cut', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cofisample-scaffold-shed-'));
  writeFileSync(join(dir, 'profile.mjs'), 'export default { name: "old" }\n');
  writeFileSync(join(dir, 'beats.json'), '{"beats":[{"id":"old"}]}');
  mkdirSync(join(dir, 'work'));
  writeFileSync(join(dir, 'work', 'base.webm'), 'old');
  mkdirSync(join(dir, 'dist'));
  writeFileSync(join(dir, 'dist', 'hero.mp4'), 'old');
  try {
    scaffoldProfile({
      dir,
      name: 'fresh',
      probe: { ...base, buttons: [btn('Run')] },
      force: true,
    });
    assert.equal(existsSync(join(dir, 'work')), false, 'work/ is the last capture');
    assert.equal(existsSync(join(dir, 'dist')), false, 'dist/ is the last render');
    assert.equal(existsSync(join(dir, 'beats.json')), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ── kind: whose site is this ──────────────────────────────────────────────── */

test('a third-party profile records its kind and leaves startup empty', () => {
  // The kind has to survive on disk. A --third-party tour that only set the
  // press policy for the length of that one command would leave a profile that
  // a later `cofisample build --profile .` runs under own-app rules, pressing
  // things on a site we do not own.
  const dir = scaffoldTo({ kind: 'third-party' });
  const src = readFileSync(join(dir, 'profile.mjs'), 'utf8');
  rmSync(dir, { recursive: true, force: true });
  assert.match(src, /kind: 'third-party'/);
  // Nothing to boot: it is someone else's site, already running.
  assert.match(src, /startup: \[\]/);
});

test('an own-app profile says nothing about kind and keeps its startup steps', () => {
  const dir = scaffoldTo();
  const src = readFileSync(join(dir, 'profile.mjs'), 'utf8');
  rmSync(dir, { recursive: true, force: true });
  assert.doesNotMatch(src, /^\s*kind:/m);
  assert.doesNotMatch(src, /startup: \[\]/);
});

test('a voice chosen at connect time is pinned into the narration block', () => {
  // The picker only offers ids /api/voices reported from THIS machine, so the
  // trap the test above guards — a pinned id that is missing at narrate time,
  // after the expensive capture — cannot be reached by choosing one here.
  // Not pinning it would mean the connect dialog's picker changed nothing.
  const dir = scaffoldTo({ narration: { provider: 'say', voice: 'Samantha' } });
  const src = readFileSync(join(dir, 'profile.mjs'), 'utf8');
  rmSync(dir, { recursive: true, force: true });
  const block = src.slice(src.indexOf('narration:'), src.indexOf('narration:') + 400);
  assert.match(block, /provider:\s*'say'/);
  assert.match(block, /voice:\s*'Samantha'/);
});

test('a provider chosen without a voice pins the provider only', () => {
  // Half a choice is a real answer: "Kokoro, but its own default voice".
  // Inventing a voice id to go with it is the failure this must not commit.
  const dir = scaffoldTo({ narration: { provider: 'say', voice: null } });
  const src = readFileSync(join(dir, 'profile.mjs'), 'utf8');
  rmSync(dir, { recursive: true, force: true });
  const block = src.slice(src.indexOf('narration:'), src.indexOf('narration:') + 400);
  assert.match(block, /provider:\s*'say'/);
  assert.doesNotMatch(block, /^\s*voice:/m, `pinned a voice nobody chose:\n${block}`);
});

test('a profile scaffolded with a chosen voice still loads', async () => {
  const dir = scaffoldTo({ narration: { provider: 'say', voice: 'Samantha' } });
  const mod = await import(pathToFileURL(join(dir, 'profile.mjs')).href);
  rmSync(dir, { recursive: true, force: true });
  assert.equal(mod.default.narration.provider, 'say');
  assert.equal(mod.default.narration.voice, 'Samantha');
});
