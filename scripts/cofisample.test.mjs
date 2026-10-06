/**
 * The shell wrapper must not carry its own list of commands.
 *
 * scripts/cofisample is package.json's `bin` — for most people it IS cofisample. It
 * used to dispatch from a hand-written `case`, and that list drifted from
 * core/flags.mjs: `narrate`, `script`, `fit` and `present` all existed in the
 * CLI and were answered with "Unknown: fit" here. `narrate` was the worst of
 * them, because hc_help ADVERTISED it — the wrapper's own help told you to run
 * a command the wrapper refused, and `hc_narrate` sat in cofisample-core.sh as
 * unreachable code.
 *
 * Two properties keep that from coming back:
 *   - every command core/flags.mjs knows is reachable through the wrapper
 *   - every command core/flags.mjs knows is named in the wrapper's help
 *
 * The second is the one with teeth. A `*)` fallback makes reachability true by
 * construction, but a command nobody can discover may as well not exist.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { COMMAND_NAMES } from '../core/flags.mjs';
import { topicIds } from '../core/help.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const wrapper = join(here, 'cofisample');

/** The labels of every `case` arm in the wrapper, e.g. `capture|record)`. */
function caseLabels(src) {
  const labels = new Set();
  for (const m of src.matchAll(/^\s{2}([a-z|_-]+)\)/gm)) {
    for (const alt of m[1].split('|')) labels.add(alt);
  }
  return labels;
}

test('the wrapper dispatches every command core/flags.mjs knows', () => {
  const src = readFileSync(wrapper, 'utf8');
  const labels = caseLabels(src);
  // A wildcard arm handing the command to the CLI covers everything at once,
  // which is the point: the fix is to stop keeping a list, not to keep a
  // longer one.
  const passesThrough = /^\s{2}\*\)\s*hc_cli/m.test(src);
  const missing = COMMAND_NAMES.filter((c) => !labels.has(c));
  assert.ok(
    passesThrough || missing.length === 0,
    `these commands are unreachable through scripts/cofisample: ${missing.join(', ')}\n` +
    '  either give each one a case arm, or add a `*) hc_cli "$cmd" "$@"` fallback',
  );
});

test('the wrapper help names every command core/flags.mjs knows', () => {
  const help = execFileSync(wrapper, ['help'], { encoding: 'utf8' });
  const missing = COMMAND_NAMES.filter((c) => !new RegExp(`(^|\\s)${c}(\\s|$|\\b)`, 'm').test(help));
  assert.deepEqual(
    missing, [],
    `./scripts/cofisample help does not mention: ${missing.join(', ')}`,
  );
});

test('the wrapper help names every how-to topic', () => {
  const help = execFileSync(wrapper, ['help'], { encoding: 'utf8' });
  const missing = topicIds().filter((id) => !new RegExp(`(^|\\s)${id}(\\s|$|\\b)`, 'm').test(help));
  assert.deepEqual(
    missing, [],
    `./scripts/cofisample help does not mention topics: ${missing.join(', ')}`,
  );
});

test('wrapper help documents up llama for llama.cpp', () => {
  // The name hc_up accepts, and the port it binds: the help said "up llm" on
  // :8085, and "up llm" fails with unknown server.
  const help = execFileSync(wrapper, ['help'], { encoding: 'utf8' });
  assert.match(help, /up \[web\|serve\|llama\]/);
  assert.match(help, /:9001/);
  assert.doesNotMatch(help, /up llm|:8085/);
  assert.match(help, /llama-server/);
});

test('cofisample help path prints the route how-to, not the command list', () => {
  const out = execFileSync(wrapper, ['help', 'path'], { encoding: 'utf8' });
  assert.match(out, /--path/);
  assert.match(out, /selectOption/);
  assert.doesNotMatch(out, /Usage: \.\/scripts\/cofisample/);
});
