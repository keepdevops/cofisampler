import { test } from 'node:test';
import assert from 'node:assert/strict';
import { write, toBudget } from './heuristic.mjs';
import { resolveWriter, WRITER_NAMES } from './index.mjs';
import { applyScript, CAPTION_HARD } from './apply.mjs';

const digest = {
  title: 'Projects · Ledgerly',
  brand: 'Ledgerly',
  description: 'Close your books without touching a spreadsheet.',
  headings: ['Projects', 'Recent activity'],
  emptyState: 'No invoices yet.',
  nav: ['Projects', 'Invoices'],
  placeholders: ['Search invoices…'],
  buttons: ['New invoice'],
  tabs: ['Drafts'],
};

const plan = [
  { id: '01-open', action: 'hold' },
  { id: '02-look', action: 'hover' },
  { id: '05-type', action: 'type' },
  { id: '06-scroll', action: 'scroll' },
  { id: '90-do', action: 'click', target: 'New invoice' },
  { id: '99-outro', action: 'hold' },
];

const byId = (lines) => Object.fromEntries(lines.map((l) => [l.id, l]));

test('writes a line for every beat the evidence supports', async () => {
  const { lines } = await write({ digest, plan, name: 'ledgerly' });
  assert.deepEqual(lines.map((l) => l.id), plan.map((b) => b.id));
});

test('the opening card names the product and speaks the pitch', async () => {
  const l = byId((await write({ digest, plan })).lines)['01-open'];
  assert.equal(l.caption, 'Ledgerly');
  assert.match(l.narration, /Close your books/);
});

test('the closing card is silent, so the video ends on the picture', async () => {
  const l = byId((await write({ digest, plan })).lines)['99-outro'];
  assert.equal(l.narration, false);
});

test('quotes the application instead of talking about "the part that matters"', async () => {
  const l = byId((await write({ digest, plan })).lines)['02-look'];
  assert.match(l.caption, /Projects/);
  assert.equal(/part that matters/.test(l.narration), false);
});

test("types the app's own placeholder rather than a greeting", async () => {
  const l = byId((await write({ digest, plan })).lines)['05-type'];
  assert.equal(l.typeText, 'invoices');
  assert.equal(/Hello from herocap/.test(l.typeText), false);
});

test('a declared title outranks a logo alt, which is often a legacy name', async () => {
  // Real case: a page whose <title> says Cofiswarm and whose logo is
  // coficube.png with a matching alt. The title is what the author declared.
  const { lines } = await write({
    digest: {
      title: 'Cofiswarm — Local Multi-Agent LLM Workbench',
      logoAlt: 'Coficube',
      headings: ['Choose Coordinator'],
      buttons: ['Run'],
    },
    plan: [{ id: '01-open', action: 'hold' }],
  });
  assert.equal(lines[0].caption, 'Cofiswarm');
});

test('a logo alt is still used when there is nothing better', async () => {
  const { lines } = await write({
    digest: { title: 'Dashboard', logoAlt: 'Ledgerly', buttons: ['Run'] },
    plan: [{ id: '01-open', action: 'hold' }],
  });
  assert.equal(lines[0].caption, 'Ledgerly');
});

test('declared brand metadata still outranks everything', async () => {
  const { lines } = await write({
    digest: { brand: 'Ledgerly', title: 'Cofiswarm — Workbench', logoAlt: 'Old Name' },
    plan: [{ id: '01-open', action: 'hold' }],
  });
  assert.equal(lines[0].caption, 'Ledgerly');
});

test('a product name is taken from the shortest half of a compound title', async () => {
  const { lines } = await write({
    digest: { title: 'Projects · Ledgerly', headings: ['Projects'], buttons: ['Go'] },
    plan: [{ id: '01-open', action: 'hold' }],
  });
  assert.equal(lines[0].caption, 'Ledgerly');
});

test('says nothing about a beat the evidence cannot support', async () => {
  const { lines } = await write({
    digest: { title: 'Bare', headings: ['Bare'], buttons: ['Go'] },
    plan: [{ id: '05-type', action: 'type' }],
  });
  assert.deepEqual(lines, []);
});

test('every caption it writes survives the merge limits', async () => {
  const wordy = {
    ...digest,
    headings: ['A heading considerably longer than any caption card could ever hold'],
    placeholders: ['Search across every invoice, project and contact you have ever recorded'],
  };
  const { lines } = await write({ digest: wordy, plan });
  for (const l of lines) {
    assert.ok(l.caption === undefined || l.caption.length <= CAPTION_HARD,
      `caption too long: ${l.caption}`);
  }
  const out = applyScript(plan.map((b) => ({ ...b })), { lines });
  assert.equal(out.notes.some((n) => n.includes('cannot be laid out')), false);
});

test('clipping falls on a word boundary', async () => {
  const { lines } = await write({
    digest: { ...digest, headings: ['Recent activity across every connected account'] },
    plan: [{ id: '02-look', action: 'hover' }],
  });
  assert.equal(/\w-$/.test(lines[0].caption), false);
  assert.equal(lines[0].caption.endsWith(' '), false);
});

test('the registry falls back to the offline writer with no engine configured', () => {
  const saved = {};
  for (const k of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'HEROCAP_LLM_URL', 'HEROCAP_LLM_MODEL']) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  try {
    assert.equal(resolveWriter('auto').name, 'heuristic');
    // The refusal must name every way to fix it, local engines included — a
    // message that only mentions API keys is useless to someone running Ollama.
    assert.throws(() => resolveWriter('cloud'), (err) => {
      assert.match(err.message, /no engine is configured/);
      assert.match(err.message, /HEROCAP_LLM_URL/);
      assert.match(err.message, /ANTHROPIC_API_KEY/);
      assert.match(err.message, /OPENAI_API_KEY/);
      return true;
    });
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v;
  }
});

test('an unknown writer names the ones that exist', () => {
  assert.throws(() => resolveWriter('gpt'), /One of: cloud, heuristic, auto/);
  assert.deepEqual(WRITER_NAMES, ['cloud', 'heuristic']);
});

test('each screen is described with its own words, not the first screen\'s', async () => {
  // The tour bug: one digest for the whole video captioned every scene with the
  // home page's heading. Chapters key the per-screen evidence.
  const { lines } = await write({
    digest: { title: 'Invoices', headings: ['Invoices'], description: 'Books, closed.' },
    digests: {
      Invoices: { headings: ['Invoices'], description: 'Books, closed.' },
      Projects: { headings: ['Projects'], description: 'Work, tracked.' },
    },
    plan: [
      { id: 'a', action: 'hover', chapter: 'Invoices' },
      { id: 'b', action: 'hover', chapter: 'Projects' },
    ],
  });
  const byId = Object.fromEntries(lines.map((l) => [l.id, l]));
  assert.equal(byId.a.caption, 'Invoices');
  assert.equal(byId.b.caption, 'Projects');
  assert.match(byId.b.narration, /Work, tracked/);
});

test('no spoken line is said twice, even reworded', async () => {
  const { lines } = await write({
    digest: { brand: 'Ledgerly', description: 'Close your books.', headings: ['Invoices'] },
    plan: [
      { id: '01-open', action: 'hold' },
      { id: '10-see', action: 'hover', chapter: 'Invoices' },
      { id: '99-outro', action: 'hold' },
    ],
  });
  const spoken = lines.map((l) => l.narration).filter((n) => typeof n === 'string');
  const norm = spoken.map((s) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim());
  for (const [i, a] of norm.entries()) {
    for (const [j, b] of norm.entries()) {
      if (i >= j) continue;
      assert.ok(!a.includes(b) && !b.includes(a), `"${spoken[i]}" echoes "${spoken[j]}"`);
    }
  }
});

test('a line is trimmed to whole sentences to fit its budget', async () => {
  assert.equal(toBudget('One two three. Four five six.', 4), 'One two three.');
  assert.equal(toBudget('Short line.', 50), 'Short line.');
  assert.match(toBudget('A single very long sentence with many words in it', 4), /…$/);
  assert.equal(toBudget('anything', 0), '');
});
