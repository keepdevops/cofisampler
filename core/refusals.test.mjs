import { test } from 'node:test';
import assert from 'node:assert/strict';

// VIEW_ONLY is imported and never asserted on directly on purpose: an ESM named
// import that does not exist is a link-time error, so naming it here is the
// cheapest possible test that the allowlist is exported under the name the rest
// of the plan (and core/analysis.mjs, later) will import it by.
import { mayOperate, normalisePolicy, VIEW_ONLY } from './refusals.mjs';

const THIRD = { kind: 'third-party' };

test('an array second argument is still just the refuse list', () => {
  assert.equal(mayOperate('Deploy', ['Deploy']).ok, false);
  assert.equal(mayOperate('Deploy', []).ok, true);
  assert.equal(mayOperate('Deploy').ok, true);
});

test('normalisePolicy accepts both shapes', () => {
  assert.deepEqual(normalisePolicy(['a']), { refuse: ['a'], kind: 'own-app' });
  assert.deepEqual(normalisePolicy({ refuse: ['a'], kind: 'third-party' }),
    { refuse: ['a'], kind: 'third-party' });
  assert.deepEqual(normalisePolicy(undefined), { refuse: [], kind: 'own-app' });
});

test('third-party refuses anything not provably view-changing', () => {
  // The exact control that made this mode necessary.
  const v = mayOperate('Contact agent', THIRD);
  assert.equal(v.ok, false);
  assert.match(v.reason, /not a view/i);
});

test('third-party allows the verbs that only change what you see', () => {
  for (const label of ['Search', 'Filter', 'Sort by price', 'Next page',
    'Show more', 'View photos', 'Compare', 'Map', 'Back']) {
    assert.equal(mayOperate(label, THIRD).ok, true, label);
  }
});

test('third-party refuses the verbs own-app mode hunts for', () => {
  for (const label of ['Submit', 'Send message', 'Apply now', 'Request a tour',
    'Create account', 'Sign up', 'Save search', 'Get pre-qualified']) {
    assert.equal(mayOperate(label, THIRD).ok, false, label);
  }
});

test('the three original refusals still apply in third-party mode', () => {
  // "Remove filter" reads view-only and is still refused: DESTROYS is anchored
  // and matches, and safety outranks the allowlist. A missed beat is the cheap
  // failure here.
  assert.equal(mayOperate('Remove filter', THIRD).ok, false);
  assert.equal(mayOperate('Log out', THIRD).ok, false);
  assert.equal(mayOperate('Buy now', THIRD).ok, false);
});

test('own-app mode is completely unchanged by the allowlist', () => {
  assert.equal(mayOperate('Contact agent', []).ok, true);
  assert.equal(mayOperate('Launch Agent Swarm', []).ok, true);
});

test('the allowlist matches bareLabel, like every other rule here', () => {
  // "🔍 Search" — an anchored /^search/ never matches a string starting with
  // an emoji, which is the bug bareLabel exists to prevent.
  assert.equal(mayOperate('🔍 Search', THIRD).ok, true);
});

test('a control object is ruled on by its text, in either mode', () => {
  // Task 3 gives mayOperate structural signals to read; this only fixes the
  // calling convention, so that the probe's own descriptor can be handed
  // straight in rather than every call site remembering to unwrap `.text`.
  assert.equal(mayOperate({ text: 'Search', selector: '#s' }, THIRD).ok, true);
  assert.equal(mayOperate({ text: 'Contact agent', selector: '#c' }, THIRD).ok, false);
  assert.equal(mayOperate({ text: 'Log out', selector: '#o' }, []).ok, false);
  // A control with no text at all must not read as an empty-label pass.
  assert.equal(mayOperate({ selector: '#x' }, THIRD).ok, false);
  assert.ok(VIEW_ONLY instanceof RegExp);
});
