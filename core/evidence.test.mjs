import { test } from 'node:test';
import assert from 'node:assert/strict';
import { digestEvidence, evidenceIsUsable } from './evidence.mjs';

const probe = (over = {}) => ({
  url: 'http://localhost:3000',
  copy: {
    title: 'Projects · Ledgerly',
    brand: 'Ledgerly',
    description: 'Close your books without touching a spreadsheet.',
    h1: ['Projects'],
    h2: ['Recent activity'],
    h3: [],
    lede: null,
    emptyState: 'No invoices yet. Import one to get started.',
    nav: ['Projects', 'Invoices'],
    placeholders: ['Search invoices…'],
  },
  buttons: [
    { text: 'New invoice', selector: '#new', disabled: false },
    { text: 'Delete', selector: '#rm', disabled: true },
  ],
  tabs: [{ text: 'Drafts', selector: '[role="tab"]', disabled: false }],
  ...over,
});

test('digest folds the headings together in page order', () => {
  const d = digestEvidence(probe());
  assert.deepEqual(d.headings, ['Projects', 'Recent activity']);
});

test('digest carries the words, never the selectors', () => {
  const d = digestEvidence(probe());
  assert.deepEqual(d.buttons, ['New invoice']);
  assert.equal(JSON.stringify(d).includes('#new'), false);
});

test('a disabled control is not offered to a writer', () => {
  const d = digestEvidence(probe());
  assert.equal(d.buttons.includes('Delete'), false);
});

test('a control with no words falls back to its selector', () => {
  const d = digestEvidence(probe({
    buttons: [{ text: null, selector: 'button.publish', disabled: false }],
  }));
  assert.deepEqual(d.buttons, ['button.publish']);
});

test('empty fields are dropped, not sent as null', () => {
  const d = digestEvidence(probe({ copy: { title: 'Bare', h1: [], nav: [] } }));
  assert.equal('lede' in d, false);
  assert.equal('nav' in d, false);
  assert.equal(d.title, 'Bare');
});

test('digest survives a probe with no copy at all', () => {
  const d = digestEvidence({ url: 'http://x' });
  assert.equal(d.url, 'http://x');
  assert.equal('headings' in d, false);
});

test('a page that said plenty is usable', () => {
  assert.equal(evidenceIsUsable(digestEvidence(probe())).ok, true);
});

test('a page that rendered nothing is refused, with the fix named', () => {
  const out = evidenceIsUsable(digestEvidence({ url: 'http://x', copy: { title: 'Loading' } }));
  assert.equal(out.ok, false);
  assert.match(out.reason, /settle/);
});
