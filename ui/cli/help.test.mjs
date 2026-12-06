// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * How-to topics are one list, read by `cofisample help <topic>` and GET /api/help.
 * A second copy in the wrapper or the web page is the copy that goes stale.
 *
 *   node --test ui/cli/help.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  TOPICS, topicIds, lookupTopic, formatTopic, topicsUsage, helpPayload,
} from './help.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, '..', '..', 'cli.mjs');

test('every topic has an id, a title, and body lines that name the fix', () => {
  assert.ok(TOPICS.length >= 4, 'help with one topic is a stub');
  const ids = [];
  for (const t of TOPICS) {
    assert.match(t.id, /^[a-z]+$/, `${t.id} should be a lowercase token`);
    assert.ok(t.title, `${t.id} has no title`);
    assert.ok(Array.isArray(t.lines) && t.lines.some((l) => l.trim()), `${t.id} has no body`);
    ids.push(t.id);
  }
  assert.equal(new Set(ids).size, ids.length, 'topic ids must be unique');
  assert.deepEqual(topicIds(), ids);
});

test('the path topic names the CLI flag, the UI field, and what a path cannot do', () => {
  const body = lookupTopic('path').lines.join('\n');
  assert.match(body, /--path/);
  assert.match(body, /path-only|--path-only/);
  assert.match(body, /Or walk an exact route/);
  assert.match(body, /selectOption/);
  assert.match(body, /Fix \/ Convert/);
});

test('the llm topic requires both fields and refuses treating an app port as a model', () => {
  const body = lookupTopic('llm').lines.join('\n');
  assert.match(body, /\/v1\/chat\/completions/);
  assert.match(body, /both/i);
  assert.match(body, /--llm-url/);
  assert.match(body, /matrix-safe/);
  assert.match(body, /\/v1\/models/);
  assert.match(body, /--llm-path/);
  assert.match(body, /Rank path graphs/);
  assert.match(body, /8086/);
  assert.match(body, /8088/);
  assert.doesNotMatch(body, /CofiSwarm/);
});

test('unlearn sheds the last video; pipeline names Check setup then Make video', () => {
  const body = lookupTopic('unlearn').lines.join('\n');
  assert.match(body, /work\/|dist\//);
  assert.match(body, /Walk the app again/);
  const pipe = lookupTopic('pipeline').lines.join('\n');
  assert.match(pipe, /Check setup/);
  assert.match(pipe, /Make video/);
});

test('press distinguishes a slash-tab from the work button', () => {
  const body = lookupTopic('press').lines.join('\n');
  assert.match(body, /Fix \/ Convert/);
  assert.match(body, /log out|delete|pay/i);
});

test('the beats topic warns that label is reused as click text', () => {
  const body = lookupTopic('beats').lines.join('\n');
  assert.match(body, /selectOption/);
  assert.match(body, /History/);
});

test('wait is for a finished result, not the first spinner', () => {
  const body = lookupTopic('wait').lines.join('\n');
  assert.match(body, /awaitResult/);
  assert.match(body, /timeout/);
  assert.match(body, /quiet/);
  assert.match(body, /connect/);
});

test('look is the director palette and refuses Walk plus off-box frames', () => {
  const body = lookupTopic('look').lines.join('\n');
  assert.match(body, /themeTokens/);
  assert.match(body, /highlight/);
  assert.match(body, /captionFade/);
  assert.match(body, /--target|fit/);
  assert.match(body, /Walk/);
  assert.match(body, /poster\.jpg/);
  assert.match(body, /applyScript/);
});

test('unknown topic names the ones that exist', () => {
  assert.throws(() => lookupTopic('telepathy'), /telepathy/);
  assert.throws(() => lookupTopic('telepathy'), new RegExp(topicIds().join(', ')));
});

test('lookup is case-insensitive so cofisample help PATH still works', () => {
  assert.equal(lookupTopic('PATH').id, 'path');
});

test('formatTopic is what the CLI prints', () => {
  const t = lookupTopic('path');
  const out = formatTopic(t);
  assert.match(out, /^cofisample help path — /);
  assert.match(out, /--path/);
});

test('topicsUsage lists every id for the overview', () => {
  const lines = [];
  topicsUsage((m) => lines.push(m));
  const text = lines.join('\n');
  assert.match(text, /cofisample help <topic>/);
  for (const id of topicIds()) assert.match(text, new RegExp(`\\b${id}\\b`));
});

test('helpPayload is the JSON GET /api/help returns', () => {
  const body = helpPayload();
  assert.deepEqual(body.topics.map((t) => t.id), topicIds());
});

test('cofisample help lists topics; cofisample help path prints one', () => {
  const overview = execFileSync(process.execPath, [cli, 'help'], { encoding: 'utf8' });
  assert.match(overview, /cofisample help <topic>/);
  for (const id of topicIds()) assert.match(overview, new RegExp(`\\b${id}\\b`));

  const path = execFileSync(process.execPath, [cli, 'help', 'path'], { encoding: 'utf8' });
  assert.match(path, /--path/);
  assert.doesNotMatch(path, /cofisample <command>/);
});

test('cofisample help telepathy names the topics rather than printing the overview', () => {
  let err;
  try {
    execFileSync(process.execPath, [cli, 'help', 'telepathy'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) { err = e; }
  assert.ok(err, 'unknown topic must exit non-zero');
  assert.match(err.stderr, /telepathy/);
  assert.match(err.stderr, new RegExp(topicIds()[0]));
});
