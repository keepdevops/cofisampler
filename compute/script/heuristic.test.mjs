// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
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

test('pitches with a tooltip the app wrote rather than an empty-state placeholder', async () => {
  // The real defect: an app with no description or lede opened on "Preview
  // appears here." — a placeholder from an empty pane — while its own buttons
  // carried the only sentences that said what it was for.
  const bare = {
    title: 'cofidiagrams — Coficube',
    emptyState: 'Preview appears here.',
    help: [
      { label: 'Fix', text: 'Repair the current diagram via the swarm' },
      { label: 'Clear', text: 'Clear the pasted code/text in the editor' },
    ],
  };
  const l = byId((await write({ digest: bare, plan })).lines)['01-open'];
  assert.match(l.narration, /Repair the current diagram/);
  assert.equal(/Preview appears here/.test(l.narration), false);
});

test('a real description still outranks any tooltip', async () => {
  const d = { ...digest, help: [{ label: 'New invoice', text: 'Start a new invoice from a template' }] };
  const l = byId((await write({ digest: d, plan })).lines)['01-open'];
  assert.match(l.narration, /Close your books/);
});

test('a one-word tooltip is not a pitch', async () => {
  // "Copy" describing a Copy button says nothing; the placeholder is no worse.
  const bare = {
    title: 'Thing',
    emptyState: 'Nothing here yet.',
    help: [{ label: 'Copy', text: 'Copy to clipboard' }],
  };
  const l = byId((await write({ digest: bare, plan })).lines)['01-open'];
  assert.match(l.narration, /Nothing here yet/);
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
  assert.equal(/Hello from cofisample/.test(l.typeText), false);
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
  for (const k of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'COFISAMPLE_LLM_URL', 'COFISAMPLE_LLM_MODEL']) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  try {
    assert.equal(resolveWriter('auto').name, 'heuristic');
    // The refusal must name every way to fix it, local engines included — a
    // message that only mentions API keys is useless to someone running Ollama.
    assert.throws(() => resolveWriter('cloud'), (err) => {
      assert.match(err.message, /no engine is configured/);
      assert.match(err.message, /COFISAMPLE_LLM_URL/);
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

/* ── quoting what the app says about its own controls ─────────────────────── */

const helpful = {
  ...digest,
  help: [
    { label: 'New invoice', text: 'Starts a draft invoice from your last one.' },
    { label: 'Search invoices…', text: 'Searches every invoice you have issued, paid or not.' },
  ],
  sections: [
    { heading: 'Recent activity', text: 'Every change anyone on the team made this week.' },
  ],
};

test('a press says what the control does, not that a button was pressed', async () => {
  // The whole point of the help harvest. "New invoice — one click, and it is
  // done" said nothing about New invoice and was narrated identically on every
  // press in the video.
  const l = byId((await write({ digest: helpful, plan })).lines)['90-do'];
  assert.match(l.narration, /Starts a draft invoice/);
  assert.doesNotMatch(l.narration, /one click/);
});

test('a control with no help still gets a line', async () => {
  const l = byId((await write({ digest, plan })).lines)['90-do'];
  assert.match(l.narration, /New invoice/);
});

test('several presses with no help do not narrate one sentence twice', async () => {
  // A tour presses everything it can, and one fallback template repeated five
  // times is the single thing that makes a generated script sound generated.
  const presses = [
    { id: '90-do', action: 'click', target: 'Deploy' },
    { id: '91-do', action: 'click', target: 'Run' },
    { id: '92-do', action: 'click', target: 'Publish' },
  ];
  const { lines } = await write({ digest, plan: presses });
  const shapes = lines.map((l) => l.narration.replace(/Deploy|Run|Publish/g, 'X'));
  assert.equal(new Set(shapes).size, shapes.length, `templates repeated: ${shapes.join(' | ')}`);
});

test('a connect beat names the two nodes, not "wire it up"', async () => {
  const l = byId((await write({
    digest,
    plan: [{ id: '20-connect', action: 'connect', from: 'Coordinator', to: 'Researcher' }],
  })).lines)['20-connect'];
  assert.equal(l.caption, 'Coordinator → Researcher');
  assert.match(l.narration, /Coordinator/);
  assert.match(l.narration, /Researcher/);
  assert.doesNotMatch(l.narration, /wire it up/i);
});

test('a model pick names the field and the value', async () => {
  const l = byId((await write({
    digest,
    plan: [{ id: '15-model', action: 'selectOption', target: 'Agent model', option: 'Qwen 2.5' }],
  })).lines)['15-model'];
  assert.equal(l.caption, 'Agent model: Qwen 2.5');
  assert.match(l.narration, /Qwen 2\.5/);
});

test('the same tour written twice produces the same lines', async () => {
  // The varied fallbacks are chosen by beat index, never at random: this
  // writer's value is that its output is reproducible and checkable by eye.
  const once = await write({ digest, plan });
  const twice = await write({ digest, plan });
  assert.deepEqual(once.lines, twice.lines);
});

test('a scroll and a hover prefer the section blurb over the positional line', async () => {
  const lines = byId((await write({
    digest: helpful,
    plan: [
      { id: '02-look', action: 'hover' },
      { id: '06-scroll', action: 'scroll' },
    ],
  })).lines);
  assert.match(lines['06-scroll'].narration, /Every change anyone on the team made/);
  assert.doesNotMatch(lines['06-scroll'].narration, /end to end/);
});

test('a field quotes its own hint instead of instructing the viewer', async () => {
  const l = byId((await write({ digest: helpful, plan })).lines)['05-type'];
  assert.match(l.narration, /Searches every invoice/);
  assert.equal(l.typeText, 'invoices');
});

test('help is matched past an icon or an arrow on the label', async () => {
  // The planner records the label as the DOM read it. "🚀 Deploy", "Deploy →"
  // and "Deploy" are one control, and an equality check finds none of them.
  const d = { ...digest, help: [{ label: '🚀 Deploy →', text: 'Ships the current build.' }] };
  const l = byId((await write({
    digest: d, plan: [{ id: '90-do', action: 'click', target: 'Deploy' }],
  })).lines)['90-do'];
  assert.match(l.narration, /Ships the current build/);
});

test("the help page's prose opens the video when the page itself is thin", async () => {
  const thin = { title: 'Console', headings: ['Console'], buttons: ['Run'] };
  const l = byId((await write({
    digest: thin,
    plan,
    appHelp: 'Kestrel runs scheduled jobs across your fleet and tells you when one fails.',
  })).lines)['01-open'];
  assert.match(l.narration, /scheduled jobs/);
});

test('help is never borrowed from a control with a different label', async () => {
  // "Deploy again" contains "Deploy". A real tour of a page with both buttons
  // narrated Deploy's tooltip over a press of Deploy again — a fluent, confident
  // sentence about a different control, which nothing downstream can catch.
  const d = {
    ...digest,
    help: [{ label: 'Deploy', text: 'Pushes this workspace live to production.' }],
  };
  const l = byId((await write({
    digest: d, plan: [{ id: '90-do', action: 'click', target: 'Deploy again' }],
  })).lines)['90-do'];
  assert.doesNotMatch(l.narration, /Pushes this workspace live/);
  assert.match(l.narration, /Deploy again/, 'and it falls back rather than going silent');
});

test('a wire between unnamed nodes writes no selector and no coordinates', async () => {
  const { beatPlan } = await import('./apply.mjs');
  const plan = beatPlan([{
    id: '40-wire', action: 'connect', chapter: 'Graph',
    from: 'div.cf-node__handle.source:nth-of-type(2)', to: '[data-handleid="in-3"]',
    fromLabel: 'div.cf-node__handle.source:nth-of-type(2)', toLabel: 'node@540,140',
  }]);
  const out = await write({ digest: { title: 'CofiSwarm', headings: ['Graph'] }, plan });
  assert.doesNotMatch(JSON.stringify(out.lines), /nth-of-type|data-handleid|node@/);
});

test('a line dropped because an earlier script used it is reported, not silent', async () => {
  const logs = [];
  const plan = [{ id: 'go', action: 'click', target: 'Launch', effect: { appeared: { headings: ['Run log'] } } }];
  await write({ digest: { title: 'Cofi', headings: ['Home'] }, plan,
    avoid: ['Launch brings up Run log.'], log: (m) => logs.push(m) });
  assert.ok(logs.some((m) => /go: narration repeats a line already used — dropped/.test(m)), logs.join('\n'));
});

test('a beat with an effect offers its items and its label line as alternatives', async () => {
  const plan = [{ id: 'go', action: 'click', target: 'Run report', words: 12,
    effect: { appeared: { items: ['Report generated for 40 invoices.', 'Export'] } } }];
  const out = await write({ digest: { title: 'Ledgerly', headings: ['Home'] }, plan });
  const line = out.lines[0];
  assert.match(line.caption, /Report generated for 40 invoices/);
  const caps = line.alternatives.map((a) => a.caption);
  assert.ok(caps.includes('Report generated for 40 invoices.'));
  assert.ok(caps.includes('Export'));
  assert.ok(line.alternatives.some((a) => /Run report/.test(a.caption || a.narration || '')), 'the label line is kept');
  for (const a of line.alternatives) {
    if (typeof a.narration === 'string') assert.ok(a.narration.split(/\s+/).length <= 12, a.narration);
  }
});

test('a beat without an effect has no alternatives', async () => {
  const out = await write({ digest: { title: 'Ledgerly', headings: ['Home'] }, plan: [{ id: 'go', action: 'click', target: 'Run report', words: 40 }] });
  assert.equal(out.lines[0].alternatives, undefined);
});

// Live gate 2026-10-01: short beats clipped every sentence to "…", so a clipped line won.
test('a clipped primary on a click beat gets a short alternative: the target', async () => {
  const out = await write({ digest: { title: 'Cofi', headings: ['Home'] }, plan: [{ id: 'go', action: 'click', target: 'Orchestrator', words: 3 }] });
  assert.match(out.lines[0].narration, /…$/);
  assert.deepEqual(out.lines[0].alternatives, [{ narration: 'Orchestrator.' }]);
});

test('a clipped primary on an effect beat gets the first appeared item as an alternative', async () => {
  const plan = [{ id: 'go', action: 'click', target: 'Run report', words: 5,
    effect: { appeared: { items: ['Report generated for 40 invoices.', 'Export'] } } }];
  const out = await write({ digest: { title: 'Ledgerly', headings: ['Home'] }, plan });
  assert.match(out.lines[0].narration, /…$/);
  assert.ok(out.lines[0].alternatives.some((a) => a.narration === 'Report generated for 40 invoices.'));
});
