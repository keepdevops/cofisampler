import { test } from 'node:test';
import assert from 'node:assert/strict';

// VIEW_ONLY is imported and never asserted on directly on purpose: an ESM named
// import that does not exist is a link-time error, so naming it here is the
// cheapest possible test that the allowlist is exported under the name the rest
// of the plan (and core/analysis.mjs, later) will import it by.
import { mayOperate, normalisePolicy, VIEW_ONLY, isWorkSurface } from './refusals.mjs';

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
    'Show more', 'View photos', 'Compare', 'Browse all', 'Back']) {
    assert.equal(mayOperate(label, THIRD).ok, true, label);
  }
});

test('the allowlist carries no industry vocabulary — structure does that job', () => {
  // This file shipped for a day with map/photos/gallery/street view in it: a
  // listings site's nouns masquerading as a general rule. They granted nothing
  // on the next site and made cofisample look like it only knew real estate.
  // "View photos" still passes — on the verb `view`, which is generic.
  assert.equal(mayOperate('View photos', THIRD).ok, true);
  // The bare nouns do not, and must not. A Photos TAB is granted by
  // viewOnlyByStructure instead, which needs no vocabulary at all.
  for (const noun of ['Map', 'Photos', 'Gallery', 'Street View']) {
    assert.equal(mayOperate(noun, THIRD).ok, false, noun);
    assert.equal(mayOperate({ text: noun, role: 'tab' }, THIRD).ok, true, `${noun} as a tab`);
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

// Structure, from Task 3 on. `ctl()` builds the probe's descriptor shape with a
// deliberately unremarkable label, so every assertion below is about the fields
// rather than about the word.
const ctl = (over = {}) => ({ text: 'Go', tag: 'button', selector: '#g', ...over });

test('a same-origin link is view-only whatever it is called', () => {
  assert.equal(mayOperate(ctl({ text: 'Homes in Austin', tag: 'a', href: '/austin' }), THIRD).ok, true);
});

test('a mailto or tel link reaches a human, so it is refused', () => {
  assert.equal(mayOperate(ctl({ text: 'Homes', tag: 'a', href: 'mailto:x@y.com' }), THIRD).ok, false);
  assert.equal(mayOperate(ctl({ text: 'Homes', tag: 'a', href: 'tel:+15551234' }), THIRD).ok, false);
});

test('tabs and disclosures are view-only whatever they are called', () => {
  assert.equal(mayOperate(ctl({ text: 'Overview', role: 'tab' }), THIRD).ok, true);
  assert.equal(mayOperate(ctl({ text: 'Neighborhood', ariaExpanded: 'false' }), THIRD).ok, true);
  assert.equal(mayOperate(ctl({ text: 'Amenities', ariaControls: 'panel-3' }), THIRD).ok, true);
});

test('transmitting structure beats view-only wording — the override', () => {
  // A "Search" button inside a lead-capture form. The verb says press it; the
  // form says it will email someone. The form wins.
  const v = mayOperate(
    ctl({ text: 'Search', inForm: true, formInputTypes: ['text', 'email'] }), THIRD);
  assert.equal(v.ok, false);
  assert.match(v.reason, /transmit/i);
});

test('a search form of plain text inputs is fine', () => {
  assert.equal(mayOperate(
    ctl({ text: 'Search', inForm: true, formInputTypes: ['text', 'search'] }), THIRD).ok, true);
});

test('a submit button in a form with nothing to search is refused', () => {
  assert.equal(mayOperate(
    ctl({ text: 'Go', type: 'submit', inForm: true, formInputTypes: ['checkbox'] }), THIRD).ok, false);
});

test('structure is ignored entirely in own-app mode', () => {
  assert.equal(mayOperate(
    ctl({ text: 'Send', inForm: true, formInputTypes: ['email'] }), []).ok, true);
});

test('a control carrying none of the new fields still falls back to the verbs', () => {
  // Task 4 makes the probe supply them; until then — and for any driver that
  // never will — a bare descriptor must rule exactly as its label did before.
  assert.equal(mayOperate({ text: 'Search', selector: '#s' }, THIRD).ok, true);
  assert.equal(mayOperate({ text: 'Contact agent', selector: '#c' }, THIRD).ok, false);
});

test('pagination is view-only even when it has no text at all', () => {
  // The case the verb list can never catch: a listings site's next-page control
  // is routinely a bare chevron with an aria-label and nothing else.
  assert.equal(mayOperate(ctl({ text: '', rel: 'next', tag: 'a', href: '/p/2' }), THIRD).ok, true);
  // Isolates the rel branch: no href and not an <a>, so the same-origin link
  // rule cannot answer this one. Without it the assertion above passes on the
  // link rule alone and rel could be deleted with every test still green.
  assert.equal(mayOperate(ctl({ text: '', rel: 'next', tag: 'button' }), THIRD).ok, true);
  assert.equal(mayOperate(ctl({ text: '›', ariaLabel: 'Next page' }), THIRD).ok, true);
  assert.equal(mayOperate(ctl({ text: '‹', ariaLabel: 'Previous page' }), THIRD).ok, true);
  assert.equal(mayOperate(ctl({ text: '2', ariaLabel: 'Go to page 2' }), THIRD).ok, true);
});

test('an aria-label that is not pagination grants nothing', () => {
  assert.equal(mayOperate(ctl({ text: '', ariaLabel: 'Contact this agent' }), THIRD).ok, false);
});

// ── what counts as the screen where the product RUNS ───────────────────────

test('a start button beside a lead-capture field is not a work surface', () => {
  // "Start your search" next to an email box is a lead form wearing a work
  // surface's clothes. Filming it as the moment the product runs is the wrong
  // closing shot — and on a site we do not own, it is somebody's inbox.
  assert.equal(isWorkSurface({
    buttons: [{ text: 'Start your search' }],
    inputs: [{ text: 'Your email', type: 'email' }],
  }), false);
});

test('a start button beside a real query field still is one', () => {
  assert.equal(isWorkSurface({
    buttons: [{ text: 'Run' }],
    inputs: [{ text: 'Prompt', type: 'text' }],
  }), true);
});

test('an input with no type recorded is still a query field, as it always was', () => {
  // Every caller predates the `type` field. Absent must keep meaning "an
  // ordinary text box", or this quietly stops finding the work surface on
  // every app cofisample already tours.
  assert.equal(isWorkSurface({
    buttons: [{ text: 'Run' }], inputs: [{ text: 'Prompt' }],
  }), true);
});
