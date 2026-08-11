/**
 * doctor's whole job is to cost a second instead of a take. The cases here are
 * the ones where passing quietly would be worse than failing: a voice that is
 * configured but cannot speak, and a profile that would have been fine.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { narrationCheck } from './doctor.mjs';

const profile = (narration) => ({ name: 'p', narration: { enabled: false, ...narration } });

test('a voice that is enabled but cannot speak is a problem, not a note', () => {
  // This is the whole point of aiming high. An unusable voice otherwise fails
  // partway through `build` — after the capture, which is the expensive part —
  // and the run looks like it worked right up until it does not.
  const out = narrationCheck(profile({
    enabled: true, provider: 'local', command: 'herocap-no-such-tts-binary {out}',
  }));
  assert.ok(out.problem, 'must fail doctor, not merely be reported');
  assert.match(out.line, /UNUSABLE/);
});

test('the reason names the fix, not just the fault', () => {
  // "not usable here" tells someone nothing they can act on. The binary or the
  // install command has to be in the message.
  const out = narrationCheck(profile({
    enabled: true, provider: 'local', command: 'herocap-no-such-tts-binary {out}',
  }));
  assert.match(out.problem, /herocap-no-such-tts-binary/);
  assert.doesNotMatch(out.line, /^tts:/, 'the registry prefix is noise to a reader');
});

test('an unknown provider name is a problem rather than a silent fallback', () => {
  // Falling back would ship a public video in a voice nobody chose.
  const out = narrationCheck(profile({ enabled: true, provider: 'kokoro' }));
  assert.ok(out.problem);
  assert.match(out.line, /UNUSABLE/);
});

test('narration switched off is reported and never a problem', () => {
  // Every profile written before narration existed. Silence is a valid video.
  const out = narrationCheck(profile({ enabled: false }));
  assert.equal(out.problem, undefined);
  assert.match(out.line, /off/);
});

test('a usable voice reports what it will actually say it with', () => {
  // `say` needs nothing, so this is the one engine that is safe to assert on
  // any machine — including CI, which has no models and no key.
  const out = narrationCheck(profile({ enabled: true, provider: 'say' }));
  assert.equal(out.problem, undefined);
  assert.match(out.line, /say\//, `expected an engine/voice line, got "${out.line}"`);
});
