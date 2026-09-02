/**
 * cli.mjs is the only place that wires command names to handlers. A dropped
 * import is a ReferenceError the first time someone actually runs that command
 * — `cofisample agent --help` still works, so help and the wrapper tests stay green.
 *
 *   node --test core/cli.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { COMMANDS } from './flags.mjs';

const src = readFileSync(new URL('../cli.mjs', import.meta.url), 'utf8');
const cli = new URL('../cli.mjs', import.meta.url).pathname;
const profileNew = new URL('../profiles/new', import.meta.url).pathname;

test('every function cli.mjs awaits is imported or declared in the file', () => {
  const known = new Set();
  for (const m of src.matchAll(/^import \{([^}]+)\} from /gm)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop();
      if (name) known.add(name);
    }
  }
  for (const m of src.matchAll(/^(?:async )?function ([A-Za-z]+)/gm)) known.add(m[1]);
  const missing = [];
  for (const m of src.matchAll(/\bawait ([A-Za-z]+)\(/g)) {
    const name = m[1];
    if (name === 'import') continue;
    if (!known.has(name)) missing.push(name);
  }
  assert.deepEqual(missing, [], `cli.mjs awaits these without importing them: ${missing.join(', ')}`);
});

test('unlearn sheds the last video so Forget does not leave the old cut on screen', () => {
  assert.match(src, /shedCut/);
  const unlearn = src.slice(src.indexOf("command === 'unlearn'"), src.indexOf("command === 'script'"));
  assert.match(unlearn, /shedCut/);
  assert.match(unlearn, /forget\(/);
});

test('revoice is a pipeline command and takes the voice flags', () => {
  const c = COMMANDS.revoice;
  assert.equal(c.group, 'pipeline');
  for (const f of ['profile', 'provider', 'voice', 'rate', 'save', 'all']) {
    assert.ok(c.flags[f], `revoice should take --${f}`);
  }
});

test('revoice does not offer capture flags — it never re-shoots', () => {
  assert.equal(COMMANDS.revoice.flags.only, undefined);
  assert.equal(COMMANDS.revoice.flags['keep-open'], undefined);
});

test('revoice refuses an empty work/ before narrating, naming cofisample build', () => {
  const work = mkdtempSync(join(tmpdir(), 'cofisample-revoice-empty-'));
  let err;
  try {
    execFileSync(process.execPath, [cli, 'revoice', '--profile', profileNew, '--work', work], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) { err = e; }
  assert.ok(err, 'an empty work/ must exit non-zero');
  assert.match(err.stderr, /cofisample build/);
  // Never got as far as narrating: no narration.m4a, and nothing else was
  // written into the temp dir either — the refusal fires before any stage runs.
  assert.deepEqual(readdirSync(work), [], 'revoice must not write into an empty work/ it just refused');
});
