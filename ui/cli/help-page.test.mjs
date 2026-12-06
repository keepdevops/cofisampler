// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Finding and reading the application's own help.
 *
 * `readHelp` drives a page and is exercised by the run-cofisample skill rather than
 * here; what is tested here is every decision made WITHOUT a browser — which
 * link counts as help, and what prose is worth keeping from it.
 *
 *   node --test ui/cli/help-page.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { findHelpLink, isHelpLink, helpProse } from './help-page.mjs';

const link = (text, over = {}) => ({
  kind: 'goto', text, href: 'http://localhost:3000/docs', selector: 'a#d', ...over,
});

test('the usual names for documentation are recognised', () => {
  for (const name of ['Help', 'Docs', 'Documentation', 'Getting started', 'Guides',
    'Support', 'About', 'Tutorial', 'Help Center']) {
    assert.equal(isHelpLink(link(name)), true, `${name} should be help`);
  }
});

test('a leading icon does not hide the link', () => {
  // bareLabel, not the raw text: /^docs/ never matches "📖 Docs", and an icon is
  // the normal way this link is written. The same gap once let the most
  // consequential control on a screen through compute/plan/refusals.mjs.
  assert.equal(isHelpLink(link('📖 Docs')), true);
  assert.equal(isHelpLink(link('  Help  ')), true);
});

test('a word that merely appears in a longer phrase is not help', () => {
  // Anchored, for the reason every pattern in refusals.mjs is anchored:
  // unanchored, the tour spends its one help visit on a billing page.
  assert.equal(isHelpLink(link('Get help with billing')), false);
  // Anchoring costs a real link now and then — "Style guide for contributors" is
  // documentation and is not matched. That is the right side to err on: an
  // unanchored pattern spends the one help visit on a billing page, and reading
  // nothing is recoverable where quoting the wrong page is not.
  assert.equal(isHelpLink(link('Style guide for contributors')), false);
  assert.equal(isHelpLink(link('Read about our pricing')), false);
  assert.equal(isHelpLink(link('Invoices')), false);
});

test('a link that is not a page is refused', () => {
  // mailto: opens a mail client, which is not prose and is not recoverable.
  assert.equal(isHelpLink(link('Support', { href: 'mailto:help@example.com' })), false);
  assert.equal(isHelpLink(link('Help', { href: 'javascript:void(0)' })), false);
  assert.equal(isHelpLink(link('')), false);
});

test('off-site documentation is still documentation', () => {
  // Docs usually live on another host. Refusing those would leave the common
  // case unread.
  assert.equal(isHelpLink(link('Docs', { href: 'https://docs.example.com' })), true);
});

test('the first help link among the targets wins', () => {
  const found = findHelpLink({
    nav: [link('Projects', { href: '/p' }), link('Docs'), link('Support')],
  });
  assert.equal(found.text, 'Docs');
});

test('an app with no help link returns nothing rather than guessing', () => {
  // Nothing invents a page. A tour that navigated somewhere hopeful and read a
  // dashboard would put another product's words in this video.
  assert.equal(findHelpLink({ nav: [link('Projects', { href: '/p' })] }), null);
  assert.equal(findHelpLink({}), null);
});

test('prose is kept and furniture is not', () => {
  const text = helpProse({
    description: 'Kestrel runs scheduled jobs across your fleet.',
    lede: 'Point it at a repository and it takes over from there.',
    h1: ['Kestrel documentation'],
    sections: [{ heading: 'Schedules', text: 'Cron, or an event from your own systems.' }],
    // Deliberately present and deliberately unused: this page's controls are
    // documentation furniture, and nothing in the video will press them.
    nav: ['On this page', 'Was this helpful?'],
    placeholders: ['Search the docs…'],
  });
  assert.match(text, /scheduled jobs/);
  assert.match(text, /Schedules: Cron/);
  assert.doesNotMatch(text, /Was this helpful/);
  assert.doesNotMatch(text, /Search the docs/);
});

test('a sentence is not said twice', () => {
  // A docs page very often has the same line as its meta description and its
  // lede, and the writers are given this as one block of prose.
  const text = helpProse({
    description: 'Kestrel runs scheduled jobs.',
    lede: 'kestrel runs scheduled jobs.',
    sections: [],
  });
  assert.equal(text, 'Kestrel runs scheduled jobs.');
});

test('a page with nothing to say returns null, not an empty string', () => {
  // null is what explore reports as "no help read"; '' would look like prose
  // and put an empty HELP block in the prompt.
  assert.equal(helpProse({}), null);
  assert.equal(helpProse({ description: 'Docs', lede: 'Hi' }), null, 'too short to be prose');
});
