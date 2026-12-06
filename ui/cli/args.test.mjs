// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The parser's job is to make an unhonoured flag impossible, so its rejections
 * are as load-bearing as its parsing — a regression here is how `capture --out`
 * once clobbered a finished take. Both halves are tested.
 *
 *   npm test        (node --test ui/cli/args.test.mjs)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs } from './args.mjs';
import { COMMANDS, RENDER_FORWARD, usage, commandHelp } from './flags.mjs';

/** parseArgs takes a full process.argv, so tests supply the two leading slots. */
const parse = (...argv) => parseArgs(['node', 'cli.mjs', ...argv]);
const boom = (...argv) => {
  try {
    parse(...argv);
  } catch (err) {
    return err.message;
  }
  throw new Error(`expected ${argv.join(' ')} to throw`);
};

test('parses the command, boolean flags and value flags', () => {
  const { command, flags } = parse('capture', '--profile', 'p', '--only', 'a,b', '--keep-open');
  assert.equal(command, 'capture');
  assert.deepEqual(flags, { profile: 'p', only: 'a,b', 'keep-open': true });
});

test('--flag=value splits on the first = only, so query strings survive', () => {
  const { flags } = parse('probe', '--url=http://localhost:3000/?a=b&c=d');
  assert.equal(flags.url, 'http://localhost:3000/?a=b&c=d');
});

test('a flag before the command still finds the command and validates', () => {
  const { command, flags } = parse('--profile', 'p', 'capture');
  assert.equal(command, 'capture');
  assert.equal(flags.profile, 'p');
  // and validation is really on, not skipped because the command was misread
  assert.match(boom('--profile', 'p', 'capture', '--dry-run'), /not a flag of "capture"/);
});

test('a value may start with a single dash, so negative offsets parse', () => {
  assert.equal(parse('render', '--offset', '-1.5').flags.offset, '-1.5');
});

test('an unknown flag names the command, the near miss and the real owner', () => {
  const msg = boom('capture', '--out', '/tmp');
  assert.match(msg, /--out is not a flag of "capture"/);
  // Every owner is listed, not just one — --out is a flag of both present and
  // login, and naming only the first would send someone to the wrong command.
  assert.match(msg, /belongs to: .*\blogin\b/);
  assert.match(msg, /capture accepts:/);
  assert.match(boom('capture', '--profil', 'p'), /Did you mean --profile\?/);
});

test('a value flag with nothing after it is an error, not undefined', () => {
  assert.match(boom('capture', '--profile'), /--profile needs a value/);
  assert.match(boom('capture', '--profile', '--keep-open'), /--profile needs a value/);
});

test('a boolean flag given a value is an error', () => {
  assert.match(boom('capture', '--keep-open=yes'), /--keep-open takes no value \(got "yes"\)/);
});

test('a numeric flag rejects non-numbers', () => {
  assert.match(boom('probe', '--url', 'http://x', '--settle', 'abc'), /--settle must be a number/);
  assert.equal(parse('probe', '--url', 'http://x', '--settle', '2.5').flags.settle, '2.5');
});

test('tour and script accept --llm-url and --llm-model', () => {
  const toured = parse(
    'tour', '--url', 'http://localhost:3000',
    '--llm-url', 'http://127.0.0.1:8092/v1',
    '--llm-model', '/Users/Shared/llama/models/large/Qwen2.5-14B-Instruct-Q4_K_M.gguf',
  );
  assert.equal(toured.flags['llm-url'], 'http://127.0.0.1:8092/v1');
  assert.equal(
    toured.flags['llm-model'],
    '/Users/Shared/llama/models/large/Qwen2.5-14B-Instruct-Q4_K_M.gguf',
  );
  const scripted = parse('script', '--llm-url', 'http://127.0.0.1:8092/v1', '--llm-model', 'qwen2.5');
  assert.equal(scripted.flags['llm-url'], 'http://127.0.0.1:8092/v1');
  assert.equal(scripted.flags['llm-model'], 'qwen2.5');
  assert.match(boom('capture', '--llm-url', 'http://127.0.0.1:8092/v1'), /not a flag of "capture"/);
});

test('a required flag missing is reported by name', () => {
  assert.match(boom('fit', '--profile', '.'), /fit needs --target LEN/);
  // --help must still work on a command with required flags
  assert.equal(parse('fit', '--help').flags.help, true);
});

test('the app-connecting commands no longer require a --url, because a native window has none', () => {
  // Deliberately relaxed when the imgui driver landed: `--driver imgui` finds
  // its target through the bridge port. The requirement did not vanish, it
  // moved to where it is actually true — the command refuses a URL-less run for
  // the BROWSER driver, the only driver a URL means anything to.
  //
  // `tour` held out longer, on the reasoning that "touring walks links and
  // there is nothing to walk". That was only ever true by accident: an imgui
  // tour was still handed a URL, because the surface read the bridge port out
  // of it with `new URL(url).port`. The ax driver has no URL anywhere — it
  // finds its app by bundle id or pid — so the last reason to require one is
  // gone, and tour-command.mjs now makes the same browser-only refusal.
  assert.equal(parse('probe', '--driver', 'imgui').flags.driver, 'imgui');
  assert.equal(parse('init', '--driver', 'imgui', '--name', 'x').flags.name, 'x');
  assert.equal(parse('probe', '--url', 'http://x').flags.url, 'http://x');
  assert.equal(parse('tour', '--driver', 'ax', '--bundle-id', 'com.apple.calculator').flags['bundle-id'],
    'com.apple.calculator');
});

test('unknown single-dash options are rejected, but -h means --help', () => {
  assert.match(boom('capture', '-y'), /unknown option "-y"/);
  assert.match(boom('--'), /bare -- means nothing/);
  assert.equal(parse('-h').flags.help, true);
  assert.equal(parse('-h').command, undefined);
});

test('an unknown command skips flag validation, so main() complains once', () => {
  const { command, flags } = parse('nope', '--whatever', 'x');
  assert.equal(command, 'nope');
  assert.equal(flags.whatever, 'x');
});

test('build accepts the union of the pipeline stages', () => {
  const union = new Set([
    ...Object.keys(COMMANDS.capture.flags), ...Object.keys(COMMANDS.degap.flags),
    ...Object.keys(COMMANDS.overlay.flags), ...Object.keys(COMMANDS.narrate.flags),
    ...Object.keys(COMMANDS.render.flags),
  ]);
  assert.deepEqual(new Set(Object.keys(COMMANDS.build.flags)), union);
  const { flags } = parse('build', '--keep-open', '--dry-run', '--loop', '--no-av1');
  assert.deepEqual(flags, { 'keep-open': true, 'dry-run': true, loop: true, 'no-av1': true });
});

test('every flag render() forwards to render.sh is a declared render flag', () => {
  for (const { name } of RENDER_FORWARD) {
    assert.ok(COMMANDS.render.flags[name], `--${name} forwarded but not declared`);
  }
  assert.ok(RENDER_FORWARD.length > 0);
});

// revoice (a later task) depends on this flag existing AND on `forward: true`
// carrying it to render.sh unchanged. RENDER_FORWARD above is *derived from*
// this entry, so it stays green if the entry is deleted; this test fails
// deleted-declaration mutations the derived one cannot catch.
test('render declares --mp4-only as a forwarded boolean, so revoice cannot go silently unrendered', () => {
  const flag = COMMANDS.render.flags['mp4-only'];
  assert.ok(flag, '--mp4-only missing from COMMANDS.render.flags');
  assert.equal(flag.type, 'boolean');
  assert.equal(flag.forward, true);
});

test('help renders for the overview and for every command', () => {
  const lines = [];
  usage((m) => lines.push(m));
  assert.match(lines.join('\n'), /cofisample <command>/);
  for (const name of Object.keys(COMMANDS)) {
    const out = [];
    commandHelp(name, (m) => out.push(m));
    assert.match(out[0], new RegExp(`^cofisample ${name} — .`), `${name} has no summary`);
  }
});
