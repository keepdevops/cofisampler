// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickConsent, CMP_SELECTORS } from './consent.mjs';

const c = (text, over = {}) => ({ text, selector: `#${text.replace(/\W+/g, '')}`, inDialog: true, ...over });

test('reject is preferred to accept — we want the banner gone, not consent given', () => {
  const pick = pickConsent([c('Accept all'), c('Reject all')]);
  assert.equal(pick.label, 'Reject all');
});

test('necessary-only counts as a reject', () => {
  assert.equal(pickConsent([c('Accept all'), c('Only necessary')]).label, 'Only necessary');
});

test('accept is taken when nothing else will clear it', () => {
  assert.equal(pickConsent([c('Accept all cookies')]).label, 'Accept all cookies');
});

test('a control outside a dialog is not a consent banner', () => {
  assert.equal(pickConsent([c('Accept', { inDialog: false })]), null);
});

test('nothing on the page means nothing to dismiss', () => {
  assert.equal(pickConsent([]), null);
});

test('the known CMP handles are exact ids, not guesses', () => {
  assert.ok(CMP_SELECTORS.includes('#onetrust-accept-btn-handler'));
});

// --- guards the plan's regexes imply but do not spell out -------------------

test('no argument at all is survivable — a caller with nothing collected', () => {
  assert.equal(pickConsent(), null);
});

test('a control with no selector cannot be clicked, so it is not a candidate', () => {
  assert.equal(pickConsent([{ text: 'Accept all', selector: null, inDialog: true }]), null);
});

test('the match is anchored and word-bounded — "Accepted orders" is a destination', () => {
  // Nav links live inside fixed full-width headers, which is exactly what the
  // generic collector treats as a possible wall. Without \b, `^accept` swallows
  // "Accepted orders" and the first press of a third-party tour is a page change
  // nobody asked for.
  assert.equal(pickConsent([c('Accepted orders')]), null);
  assert.equal(pickConsent([c('Allowances')]), null);
});

test('"continue without accepting" is a reject, not the accept its first word suggests', () => {
  const pick = pickConsent([c('Accept'), c('Continue without accepting')]);
  assert.equal(pick.label, 'Continue without accepting');
  assert.equal(pick.why, 'declined tracking');
});

test('the pick carries the selector through — it is what gets clicked', () => {
  assert.equal(pickConsent([c('Reject all')]).selector, '#Rejectall');
});

test('accept says it accepted; the log must not claim tracking was declined', () => {
  assert.equal(pickConsent([c('I understand')]).why, 'accepted to clear the overlay');
});

test('a non-consent dialog is left alone', () => {
  assert.equal(pickConsent([c('Close'), c('Sign in'), c('Learn more')]), null);
});
