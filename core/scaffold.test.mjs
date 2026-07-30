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
