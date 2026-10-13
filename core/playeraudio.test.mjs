// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * player/audio.js runs in a browser, which means nothing else in this suite
 * would catch a regression in it. The two behaviours worth pinning down are the
 * ones a viewer would notice and nobody would think to check:
 *
 *   a control that does nothing — an unmute button over a silent video
 *   an autoplay that never starts — because the page unmuted itself
 *
 * Exercised against a DOM stub rather than a headless browser, so `npm test`
 * stays dependency-free. Lives in core/ because that is the directory the test
 * script globs.
 *
 *   npm test        (node --test core/playeraudio.test.mjs)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

const SOURCE = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'player', 'audio.js'), 'utf8');

/** The smallest DOM that player/audio.js actually touches. */
function stub() {
  const el = (tag = 'div') => ({
    tag,
    hidden: false,
    textContent: '',
    attrs: {},
    handlers: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k]; },
    addEventListener(ev, fn) { this.handlers[ev] = fn; },
    click() { this.handlers.click?.(); },
  });

  const video = {
    ...el('video'),
    muted: false,
    textTracks: [],
    children: [],
    appendChild(n) { this.children.push(n); if (n.tag === 'track') this.textTracks.push(n); },
  };

  const window = {};
  const document = { createElement: (tag) => ({ ...el(tag), mode: 'disabled' }) };
  runInNewContext(SOURCE, { window, document });

  const said = [];
  const muteBtn = el('button');
  const ccBtn = el('button');
  const api = window.cofisampleAudio.attach({
    video, muteBtn, ccBtn, say: (m, kind) => said.push([m, kind]),
  });
  return { window, video, muteBtn, ccBtn, said, api };
}

const WITH_AUDIO = { audio: true, captions: [{ src: 'hero.vtt', srclang: 'en', label: 'English' }] };

test('a silent video hides both controls rather than showing dead buttons', () => {
  const s = stub();
  s.api.apply({ audio: false, captions: [] });
  assert.equal(s.muteBtn.hidden, true);
  assert.equal(s.ccBtn.hidden, true);
});

test('captions without audio still get a CC button', () => {
  const s = stub();
  s.window.cofisampleAudio.appendTracks(s.video, WITH_AUDIO.captions);
  s.api.apply({ audio: false, captions: WITH_AUDIO.captions });
  assert.equal(s.muteBtn.hidden, true);
  assert.equal(s.ccBtn.hidden, false);
});

test('a video with audio starts AUDIBLE — the player never autoplays', () => {
  // Regression: this defaulted to muted, and narration nobody hears is
  // indistinguishable from narration that was never generated. Safe because
  // playback only ever starts from a user gesture (player.js play()), so the
  // autoplay policy that blocks unmuted starts does not apply here.
  const s = stub();
  s.video.muted = true;
  s.api.apply(WITH_AUDIO);
  assert.equal(s.video.muted, false);
  assert.equal(s.muteBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(s.muteBtn.textContent, '🔊');
});

test('a silent video stays muted, so the element matches the hidden control', () => {
  const s = stub();
  s.api.apply({ audio: false, captions: [] });
  assert.equal(s.video.muted, true);
});

test('the mute button toggles sound and reports it', () => {
  const s = stub();
  s.api.apply(WITH_AUDIO);
  assert.equal(s.video.muted, false);
  s.muteBtn.click();
  assert.equal(s.video.muted, true);
  assert.equal(s.muteBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(s.muteBtn.getAttribute('aria-label'), 'Unmute');
  assert.deepEqual(s.said.at(-1), ['muted', undefined]);
  s.muteBtn.click();
  assert.equal(s.video.muted, false);
  assert.deepEqual(s.said.at(-1), ['sound on', undefined]);
});

test('captions start off, since their text duplicates the burned-in cards', () => {
  const s = stub();
  s.window.cofisampleAudio.appendTracks(s.video, WITH_AUDIO.captions);
  s.api.apply(WITH_AUDIO);
  assert.equal(s.video.textTracks[0].mode, 'disabled');
  s.ccBtn.click();
  assert.equal(s.video.textTracks[0].mode, 'showing');
  assert.equal(s.ccBtn.getAttribute('aria-pressed'), 'true');
});

test('pressing CC with no track loaded says so instead of doing nothing', () => {
  const s = stub();
  s.api.apply({ audio: true, captions: [] });
  s.ccBtn.click();
  assert.deepEqual(s.said.at(-1), ['no caption track loaded', 'error']);
});

test('appendTracks builds a captions track per entry and skips malformed ones', () => {
  const s = stub();
  s.window.cofisampleAudio.appendTracks(s.video, [
    { src: 'hero.vtt', srclang: 'en', label: 'English' },
    { label: 'no src' },
    null,
  ]);
  assert.equal(s.video.textTracks.length, 1);
  const t = s.video.textTracks[0];
  assert.equal(t.kind, 'captions');
  assert.equal(t.src, 'hero.vtt');
  assert.equal(t.srclang, 'en');
});
