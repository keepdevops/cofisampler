// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The local provider's risky parts are the ones that never touch a model:
 * turning a command template into an argv array, and reporting why a setup is
 * unusable. Both are pure enough to test without Python, ONNX or 300MB of
 * weights.
 *
 * The tokenise-then-substitute order carries a security consequence and is
 * tested as such: caption text is arbitrary author input, and a template
 * expanded into a shell string would make a stray backtick executable.
 *
 *   npm test        (node --test core/tts/local.test.mjs)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { tokenize, expand, speedFor, untilde, unavailableReason, name, DEFAULT_VOICE }
  from './local.mjs';

test('the provider announces itself under the name --provider takes', () => {
  assert.equal(name, 'local');
  assert.equal(typeof DEFAULT_VOICE, 'string');
});

test('a template splits on whitespace', () => {
  assert.deepEqual(tokenize('piper -m model.onnx -f {out}'),
    ['piper', '-m', 'model.onnx', '-f', '{out}']);
});

test('quoted segments survive as single tokens, so paths with spaces work', () => {
  assert.deepEqual(tokenize('tts -m "/My Models/voice.onnx" -o {out}'),
    ['tts', '-m', '/My Models/voice.onnx', '-o', '{out}']);
  assert.deepEqual(tokenize("tts -m '/My Models/v.onnx'"),
    ['tts', '-m', '/My Models/v.onnx']);
});

test('an empty quoted argument is preserved rather than dropped', () => {
  assert.deepEqual(tokenize('tts --prefix "" -o {out}'), ['tts', '--prefix', '', '-o', '{out}']);
});

test('an unbalanced quote is an error, not a silently mangled argv', () => {
  assert.throws(() => tokenize('tts -m "/unclosed'), /unbalanced/);
});

test('an empty template is refused', () => {
  assert.throws(() => tokenize('   '), /empty/);
});

test('substitution happens AFTER splitting, so spoken text stays one argument', () => {
  const argv = expand(tokenize('tts -p {text} -o {out}'),
    { text: 'This is the part that matters.', out: '/tmp/a.wav' });
  assert.deepEqual(argv,
    ['tts', '-p', 'This is the part that matters.', '-o', '/tmp/a.wav']);
});

test('shell metacharacters in caption text stay inert data', () => {
  // Spawned as argv with no shell, so this is one argument, not a command.
  const nasty = '"; rm -rf ~; echo `whoami` $(id)';
  const argv = expand(tokenize('tts -p {text}'), { text: nasty });
  assert.equal(argv.length, 3);
  assert.equal(argv[2], nasty);
});

test('an unknown placeholder is left alone rather than becoming "undefined"', () => {
  assert.deepEqual(expand(tokenize('tts {nope} {out}'), { out: '/tmp/a.wav' }),
    ['tts', '{nope}', '/tmp/a.wav']);
});

test('several placeholders in one token expand together', () => {
  assert.deepEqual(expand(tokenize('tts --arg={voice}:{speed}'), { voice: 'af_heart', speed: '1.2' }),
    ['tts', '--arg=af_heart:1.2']);
});

test('rate in words-per-minute maps to a Kokoro speed multiplier', () => {
  assert.equal(speedFor(170), 1);          // the cofisample default is 1.0x
  assert.equal(speedFor(85), 0.5);
  assert.equal(speedFor(255), 1.5);
});

test('speed is bounded to what stays intelligible, and bad input is 1x', () => {
  assert.equal(speedFor(10000), 2);
  assert.equal(speedFor(1), 0.5);
  assert.equal(speedFor(undefined), 1);
  assert.equal(speedFor(-5), 1);
});

test('a leading ~/ expands, since no shell is involved to do it', () => {
  assert.equal(untilde('~/.cofisample/models/kokoro.onnx'),
    `${homedir()}/.cofisample/models/kokoro.onnx`);
});

test('~ is only expanded when it leads a path segment', () => {
  assert.equal(untilde('/opt/~/models'), '/opt/~/models');
  assert.equal(untilde('~backup/models'), '~backup/models');
  assert.equal(untilde(''), '');
});

test('a custom command that is not installed names the binary and the fix', () => {
  const why = unavailableReason({ command: 'definitely-not-installed-xyz -o {out}' });
  assert.match(why, /definitely-not-installed-xyz/);
  assert.match(why, /PATH/);
});

test('an unparseable template reports the template, not a missing binary', () => {
  assert.match(unavailableReason({ command: 'tts "unclosed' }), /unbalanced/);
});

test('the default Kokoro path names the missing piece, not a generic failure', () => {
  const why = unavailableReason({ model: '/nonexistent/kokoro.onnx', voices: '/nonexistent/v.bin' });
  assert.match(why, /kokoro-v1\.0\.onnx and voices-v1\.0\.bin/);
  assert.match(why, /github\.com\/thewh1teagle\/kokoro-onnx/);
});
