// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateBeats } from './beats-validate.mjs';
import {
  ACTIONS, COMMON, TIMELINE, fieldsFor, isProseKey, timelineFields,
} from './beats-schema.mjs';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');

/** A beat that passes, so each test can vary one thing. */
const ok = (over = {}) => ({ id: 'b1', action: 'hold', hold: 3, ...over });
const spec = (beats, over = {}) => ({ video: { url: 'http://x' }, beats, ...over });

const problems = (s, o) => validateBeats(s, o).problems;
const warnings = (s, o) => validateBeats(s, o).warnings;
const joined = (list) => list.join('\n');

/* ── the shipped profiles must keep passing ─────────────────────────────── */

test('every shipped profile validates with no problems', () => {
  const dir = join(ROOT, 'profiles');
  const names = readdirSync(dir);
  assert.ok(names.length >= 6, 'expected the shipped profiles to still be there');

  for (const name of names) {
    let raw;
    try {
      raw = readFileSync(join(dir, name, 'beats.json'), 'utf8');
    } catch { continue; }
    const parsed = JSON.parse(raw);
    const { problems: found } = validateBeats(parsed, {
      driver: parsed.driver?.name ? 'native' : 'browser',
    });
    assert.deepEqual(found, [], `profiles/${name}/beats.json:\n${joined(found)}`);
  }
});

/* ── structure ──────────────────────────────────────────────────────────── */

test('a beat with no id is a problem naming the index', () => {
  const found = problems(spec([{ action: 'hold' }]));
  assert.equal(found.length, 1);
  assert.match(found[0], /beats\[0\]/);
  assert.match(found[0], /id/);
});

test('a duplicate beat id is a problem', () => {
  const found = problems(spec([ok(), ok()]));
  assert.match(joined(found), /duplicate.*"b1"/i);
});

test('an unknown action is a problem that lists the known ones', () => {
  const found = problems(spec([ok({ action: 'clik' })]));
  assert.match(joined(found), /clik/);
  assert.match(joined(found), /hold/);
});

test('a custom profile action is not an unknown action', () => {
  const found = problems(spec([ok({ action: 'login' })]), { actions: ['login'] });
  assert.deepEqual(found, []);
});

test('a custom action has its fields left alone', () => {
  // resolveActions lets a profile override or add an action, and that action may
  // read any field it likes. Reporting those as unknown would punish the escape
  // hatch the whole profile system is built on.
  const found = warnings(spec([{ id: 'b1', action: 'login', secretHandshake: true }]),
    { actions: ['login'] });
  assert.deepEqual(found, []);
});

/* ── required fields, per action ────────────────────────────────────────── */

test('click without a selector is a problem', () => {
  assert.match(joined(problems(spec([ok({ action: 'click' })]))), /click.*selector/s);
});

test('goto without a url is a problem', () => {
  assert.match(joined(problems(spec([ok({ action: 'goto' })]))), /goto.*url/s);
});

test('type needs both selector and text', () => {
  const found = problems(spec([ok({ action: 'type', selector: '#a' })]));
  assert.match(joined(found), /text/);
});

test('connect needs from and to', () => {
  const found = problems(spec([ok({ action: 'connect', from: '#a' })]));
  assert.match(joined(found), /\bto\b/);
});

test('selectOption is satisfied by either option or text', () => {
  assert.deepEqual(problems(spec([ok({ action: 'selectOption', selector: '#s', option: 'A' })])), []);
  assert.deepEqual(problems(spec([ok({ action: 'selectOption', selector: '#s', text: 'A' })])), []);
  assert.match(joined(problems(spec([ok({ action: 'selectOption', selector: '#s' })]))), /option/);
});

/* ── types ──────────────────────────────────────────────────────────────── */

test('hold must be a number', () => {
  assert.match(joined(problems(spec([ok({ hold: '3' })]))), /hold.*number/s);
});

test('pinned must be a boolean', () => {
  assert.match(joined(problems(spec([ok({ pinned: 'yes' })]))), /pinned.*boolean/s);
});

test('a selector field must be a non-empty string', () => {
  assert.match(joined(problems(spec([ok({ action: 'click', selector: 42 })]))), /selector/);
});

/* ── the timeout unit collision ─────────────────────────────────────────── */

test('a timeout that looks like milliseconds is refused, naming the unit', () => {
  const found = problems(spec([ok({ action: 'waitFor', selector: '#a', timeout: 30000 })]));
  assert.equal(found.length, 1);
  assert.match(found[0], /seconds/);
  assert.match(found[0], /30000/);
});

test('a timeout in seconds is accepted, including a long native wait', () => {
  // profiles/aigui-deep beat 38b-await-forge waits 180s for a model to answer.
  assert.deepEqual(
    problems(spec([ok({ action: 'waitFor', selector: '#a', timeout: 180 })])), []);
});

/* ── needs / excludes referents ─────────────────────────────────────────── */

test('a dangling needs is a warning, not a problem', () => {
  const s = spec([ok({ id: 'a', needs: 'nope' })]);
  assert.deepEqual(problems(s), []);
  assert.match(joined(warnings(s)), /needs.*nope/s);
});

test('a needs that resolves is silent', () => {
  const s = spec([ok({ id: 'a' }), ok({ id: 'b', needs: 'a' })]);
  assert.deepEqual(warnings(s), []);
});

test('a beat that needs itself is a problem', () => {
  assert.match(joined(problems(spec([ok({ id: 'a', needs: 'a' })]))), /itself/);
});

test('a dangling excludes is a warning', () => {
  assert.match(joined(warnings(spec([ok({ id: 'a', excludes: 'gone' })]))), /excludes/);
});

/* ── unknown keys and prose keys ────────────────────────────────────────── */

test('an unknown key is a warning that guesses the intended field', () => {
  const found = warnings(spec([ok({ hilight: '#a' })]));
  assert.equal(found.length, 1);
  assert.match(found[0], /hilight/);
  assert.match(found[0], /highlight/);
});

test('$comment and _why-* keys are documented prose, never reported', () => {
  const s = spec([ok({ $comment: 'x', _why: 'y', '_why-order': 'z' })]);
  assert.deepEqual(warnings(s), []);
  assert.ok(isProseKey('_why-unverified'));
  assert.ok(isProseKey('$comment'));
  assert.ok(!isProseKey('weight'));
});

/* ── fields only one driver reads ───────────────────────────────────────── */

test('verify on a browser beat is a warning saying nothing reads it', () => {
  const found = warnings(spec([ok({ action: 'click', selector: '#a', verify: false })]),
    { driver: 'browser' });
  assert.match(joined(found), /verify/);
  assert.match(joined(found), /native/);
});

test('verify on a native beat is silent', () => {
  assert.deepEqual(
    warnings(spec([ok({ action: 'click', selector: '#a', verify: false })]), { driver: 'native' }),
    []);
});

test('an unknown driver kind checks nothing driver-specific', () => {
  assert.deepEqual(
    warnings(spec([ok({ action: 'click', selector: '#a', focusFirst: true })]), { driver: null }),
    []);
});

/* ── the schema itself ──────────────────────────────────────────────────── */

test('every action cofisample ships has a schema entry', async () => {
  const { builtinActions } = await import('../compute/actions/builtin.mjs');
  for (const name of Object.keys(builtinActions)) {
    assert.ok(ACTIONS[name], `action "${name}" has no entry in beats-schema.mjs`);
  }
});

test('fieldsFor merges the common fields into the action fields', () => {
  const f = fieldsFor('goto');
  assert.ok(f.url, 'goto declares url');
  assert.ok(f.caption, 'and inherits the common fields');
  assert.equal(f.caption, COMMON.caption);
});

test('an action may only redeclare a common field to tighten it', () => {
  // Overriding is how an action says "selector is required for ME". What must
  // never drift is the TYPE: two descriptions of one field is exactly the
  // duplication this table exists to remove.
  for (const [name, fields] of Object.entries(ACTIONS)) {
    for (const [key, spec_] of Object.entries(fields)) {
      if (!COMMON[key]) continue;
      assert.equal(spec_.type, COMMON[key].type,
        `action "${name}" redeclares "${key}" with a different type`);
      assert.ok(spec_.required,
        `action "${name}" redeclares "${key}" without tightening it`);
    }
  }
});

/* ── the one timeline field list ────────────────────────────────────────── */

test('timelineFields copies the always-fields', () => {
  const f = timelineFields({ id: 'x', chapter: 'C', caption: 'Hi', action: 'hold' });
  assert.equal(f.id, 'x');
  assert.equal(f.chapter, 'C');
  assert.equal(f.caption, 'Hi');
});

test('position falls back to bottom', () => {
  assert.equal(timelineFields({ id: 'x' }).position, 'bottom');
  assert.equal(timelineFields({ id: 'x', position: 'center' }).position, 'center');
});

test('narration and presenter are copied only when set', () => {
  // Absent means "fall back to the caption" / "use the profile default", which
  // is a different value from false. An unconditional copy would write
  // `undefined` and lose that difference — the bug this list is tested for.
  assert.ok(!('narration' in timelineFields({ id: 'x' })));
  assert.ok(!('presenter' in timelineFields({ id: 'x' })));
  assert.equal(timelineFields({ id: 'x', narration: false }).narration, false);
  assert.equal(timelineFields({ id: 'x', presenter: false }).presenter, false);
});

test('every timeline field is a field the schema declares', () => {
  // A field copied to the timeline that no beat may carry is a field no profile
  // can ever set — the copy list and the schema have to describe one thing.
  for (const key of Object.keys(TIMELINE)) {
    assert.ok(COMMON[key], `TIMELINE names "${key}", which COMMON does not declare`);
  }
});

test('an authored field outside the list does not reach the timeline', () => {
  // The seam this exists for: no later stage reads beats.json, so a field that
  // is not copied here does not exist as far as overlay, narrate or the player
  // are concerned. `narration` was added to beats.json and not to the list once,
  // and was a documented feature with no effect.
  const f = timelineFields({ id: 'x', selector: '#a', weight: 50, hold: 3 });
  assert.deepEqual(Object.keys(f).sort(), ['caption', 'chapter', 'id', 'position']);
});

test('an unknown video key is a warning, not a silent no-op', () => {
  const found = warnings(spec([ok()], { video: { url: 'http://x', wdith: 1600 } }));
  assert.match(joined(found), /video.*"wdith"/);
  assert.match(joined(found), /width/);
});

test('pacing.captionFade in milliseconds is refused', () => {
  assert.match(
    joined(problems(spec([ok()], { pacing: { captionFade: 35000 } }))),
    /SECONDS/,
  );
});

test('a beat may name the voice that speaks it', () => {
  // Without this the schema rejects the field and every cast profile is
  // "unknown field: voice" at doctor time.
  const { problems: found } = validateBeats({
    video: { url: 'http://x' },
    beats: [{ id: '30-ask', action: 'hold', caption: 'Can it read my Postgres?', voice: 'customer' }],
  });
  assert.deepEqual(found, []);
});

test('voice reaches the timeline, or narrate can never see it', () => {
  // data/beats-schema.mjs's own comment: narration was added to beats.json
  // and not to this list, and silently did nothing — "a documented feature
  // with no effect". Absent must stay different from a role name, so
  // when-set, not always.
  assert.equal(TIMELINE.voice, 'when-set');
});
