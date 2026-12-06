// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What a site amounts to, in prose, from the walk that happened anyway.
 *
 * Pure: explore output in, markdown out. The property worth testing is not the
 * wording but that nothing is invented and nothing useful is dropped — above
 * all the refusals, which on a site we do not own are the most interesting
 * section in the file.
 *
 *   node --test compute/explore/analysis.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analysisMarkdown } from './analysis.mjs';
import { DESCRIPTOR_KEYS } from './descriptor.mjs';

/**
 * A COMPLETE control descriptor.
 *
 * mayOperate refuses an incomplete one outright rather than reading a missing
 * field as "no" — the guard that exists because three collectors carried three
 * different field lists and the press policy silently inverted. Building
 * fixtures from DESCRIPTOR_KEYS rather than by hand means this test cannot be
 * the thing that drifts next.
 */
const ctl = (over = {}) => {
  const base = Object.fromEntries(DESCRIPTOR_KEYS.map((k) => [k, null]));
  return { ...base, tag: 'button', inForm: false, formInputTypes: [], ...over };
};

const screens = [{
  name: 'home',
  probe: {
    url: 'https://x/', title: 'Homes for sale',
    buttons: [
      ctl({ text: 'Search', selector: '#s', inForm: true, formInputTypes: ['search'] }),
      ctl({
        text: 'Contact agent', selector: '#c',
        inForm: true, formInputTypes: ['text', 'email'],
      }),
    ],
    tabs: [{ text: 'Buy' }, { text: 'Rent' }],
    inputs: [{ text: 'City, ZIP' }],
    selects: [{ text: 'Price', options: ['Any price', '$200,000+'] }],
    checkboxes: [{ text: '3+ beds' }],
    radios: [],
  },
}];

const opts = { name: 'x', url: 'https://x/', screens, skipped: [], policy: { kind: 'third-party' } };

test('the inventory lists every screen with its url and title', () => {
  const md = analysisMarkdown(opts);
  assert.match(md, /## Screens/);
  assert.match(md, /https:\/\/x\//);
  assert.match(md, /Homes for sale/);
});

test('the conversion surface names what was refused, and why', () => {
  // The whole reason this file is worth writing: third-party mode has to
  // identify every control that would reach a person in order NOT to press it,
  // and that set is a map of the site's conversion surface.
  const md = analysisMarkdown(opts);
  assert.match(md, /Contact agent/);
  assert.match(md, /email/i);
});

test('a control that was pressed is not listed as refused', () => {
  const md = analysisMarkdown(opts);
  const refusedSection = md.slice(md.indexOf('## Conversion surface'));
  assert.doesNotMatch(refusedSection, /\bSearch\b/);
});

test('the search vocabulary carries the options already harvested', () => {
  const md = analysisMarkdown(opts);
  assert.match(md, /\$200,000\+/);
  assert.match(md, /3\+ beds/);
});

test('the primary call to action is reported, never described as pressed', () => {
  const md = analysisMarkdown(opts);
  assert.match(md, /## Primary call to action/);
  // Reporting is the point: naming a CTA we refused as something we did would
  // be a false record of what the tour actually touched.
  assert.doesNotMatch(md, /pressed Contact agent/i);
});

test('own-app mode still produces a read, with nothing refused', () => {
  const md = analysisMarkdown({ ...opts, policy: { kind: 'own-app' } });
  assert.match(md, /## Screens/);
  assert.match(md, /— none —/);
});

test('a walk that found nothing still produces a valid document', () => {
  const md = analysisMarkdown({ name: 'x', url: 'https://x/', screens: [], skipped: [], policy: {} });
  assert.match(md, /^# /);
  // Every section renders "— none —" rather than vanishing: a reader must be
  // able to tell "nothing there" from "the section broke".
  assert.doesNotMatch(md, /undefined/);
  assert.doesNotMatch(md, /\[object Object\]/);
});

test('what the walk skipped is carried through verbatim', () => {
  const md = analysisMarkdown({ ...opts, skipped: ['Log out — would end the session'] });
  assert.match(md, /Log out — would end the session/);
});

test('a pipe in a title cannot break the table it sits in', () => {
  // Real titles carry them: "Homes for sale in Austin, TX | Fixture Listings"
  // split the row and shifted every column after it.
  const md = analysisMarkdown({
    ...opts,
    screens: [{ name: 'home', probe: { url: 'https://x/', title: 'A | B', buttons: [] } }],
  });
  const row = md.split('\n').find((l) => l.includes('A '));
  // Escaped, so the renderer draws one cell. Counting raw '|' would count the
  // escape too — the property is that the pipe is escaped, not that it is gone.
  assert.match(row, /A \\\| B/);
  assert.equal(row.replace(/\\\|/g, '').split('|').length, 5);
});

test('an input names itself from aria-label when it has no text', () => {
  // A search box's words live in aria-label far more often than in text, and
  // "(unlabelled)" tells a reader nothing about what the site searches by.
  const md = analysisMarkdown({
    ...opts,
    screens: [{ name: 'home', probe: { url: 'u', title: 't', buttons: [],
      inputs: [ctl({ text: null, ariaLabel: 'City, ZIP or address', tag: 'input' })] } }],
  });
  assert.match(md, /City, ZIP or address/);
});

test('pagination chevrons are not navigation areas', () => {
  const md = analysisMarkdown({
    ...opts,
    screens: [{ name: 'home', probe: { url: 'u', title: 't', buttons: [],
      tabs: [ctl({ text: 'Buy' }), ctl({ text: '\u203a' }), ctl({ text: '\u2039' })] } }],
  });
  const nav = md.slice(md.indexOf('## Navigation'), md.indexOf('## Primary'));
  assert.match(nav, /Buy/);
  assert.doesNotMatch(nav, /\u203a|\u2039/);
});

test('what was skipped is listed once, however often the walk met it', () => {
  const md = analysisMarkdown({
    ...opts,
    skipped: ['Rent — pressing it changed nothing', 'Rent — pressing it changed nothing'],
  });
  assert.equal((md.match(/Rent — pressing it changed nothing/g) || []).length, 1);
});

test('capabilities are listed with what they did', () => {
  const md = analysisMarkdown({ name: 'x', screens: [], capabilities: [
    { verb: 'launch', noun: 'swarm', variants: ['agent'], object: 'Agent Swarm', where: 'Graph', effect: { appeared: { headings: ['Run log'] } }, source: 'take' },
    { verb: 'open', noun: 'runs', variants: [], object: 'Runs', where: 'Home', effect: null, source: 'explore' },
    { verb: 'launch', noun: null, variants: [], object: '', where: 'Graph', effect: null, source: 'take' },
  ] });
  assert.match(md, /## Capabilities/);
  assert.match(md, /\| Graph \| launch swarm \(agent\) \| shows Run log \|/);
  assert.match(md, /\| Home \| open runs \| nothing visible changed \|/);
  assert.match(md, /\| Graph \| launch \| nothing visible changed \|/);
});

test('no capabilities is said out loud, not left blank', () => {
  assert.match(analysisMarkdown({ name: 'x', screens: [] }), /None recorded yet/);
});
