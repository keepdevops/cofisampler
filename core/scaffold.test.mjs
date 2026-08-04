/**
 * Scaffolding is only useful if what it writes actually runs. The cases here are
 * the ones that produced a broken first video: a beat aimed at a control the app
 * will not let anyone drive.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proposeBeats } from './scaffold.mjs';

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
