import { test } from 'node:test';
import assert from 'node:assert/strict';
import { words, significant, evidenceWords, scoreLine, explain, POINTS } from './rank.mjs';

const ev = (...xs) => new Set(xs);
const checks = (r) => r.breakdown.map((b) => b.check);

test('words segment text without spaces', () => {
  assert.deepEqual(words('Edit Agent'), ['Edit', 'Agent']);
  assert.deepEqual(words('報告已生成'), ['報告', '已', '生成']);
});

test('significant: 4+ chars, or 2+ in a script without spaces', () => {
  assert.equal(significant('the'), false);
  assert.equal(significant('Agent'), true);
  assert.equal(significant('報告'), true);
  assert.equal(significant('已'), false);
});

test('evidence gathers the screen, the effect and the label', () => {
  const e = evidenceWords({
    digest: { headings: ['Configure Agents'], help: [{ label: 'Edit', text: 'Change the model' }] },
    effect: { appeared: { items: ['Edit Agent'] } },
    label: '🚀 Launch Agent Swarm',
  });
  for (const w of ['configure', 'agents', 'agent', 'change', 'model', 'launch', 'swarm']) assert.ok(e.has(w), w);
  assert.ok(!e.has('the'));
});

test('grounded: shares a significant word with the evidence', () => {
  assert.ok(checks(scoreLine('caption', 'Edit Agent', { evidence: ev('agent') })).includes('grounded'));
  assert.ok(!checks(scoreLine('caption', 'Wire it up.', { evidence: ev('agent') })).includes('grounded'));
  assert.ok(checks(scoreLine('caption', '報告已生成', { evidence: ev('報告') })).includes('grounded'));
  assert.ok(!checks(scoreLine('caption', '報告已生成', { evidence: ev('已') })).includes('grounded'));
});

test('the live title-plus-help caption scores 0, the title alone +2', () => {
  const effect = { appeared: { items: ['Edit Agent', 'Lower these to reduce projected memory (KV cache) when Launch is blocked for OOM risk.'] } };
  const evidence = evidenceWords({ effect });
  const glued = scoreLine('caption', 'Edit Agent, Lower these to reduce projected memory', { effect, evidence });
  const alone = scoreLine('caption', 'Edit Agent', { effect, evidence });
  assert.equal(alone.score, 2);
  assert.equal(glued.score, 0);
  assert.ok(checks(glued).includes('list'), 'list counts an item by its first three words');
});

test('list: three parts on any separator', () => {
  for (const t of ['A thing, B thing, C thing', 'A、B、C', 'A，B，C', 'one; two; three']) {
    assert.ok(checks(scoreLine('caption', t, { evidence: ev() })).includes('list'), t);
  }
  assert.ok(!checks(scoreLine('caption', 'Agents: 2 → 3', { evidence: ev() })).includes('list'));
});

test('glyph noise after the first token; arrows and a leading icon are fine', () => {
  assert.ok(checks(scoreLine('caption', '✓ Swarm online ✕, agents, ● ● ●', { evidence: ev() })).includes('glyph'));
  assert.ok(!checks(scoreLine('caption', '🚀 Launch Agent Swarm', { evidence: ev() })).includes('glyph'));
  assert.ok(!checks(scoreLine('caption', 'Agents: 2 → 3', { evidence: ev() })).includes('glyph'));
});

test('clipped, named, fits and over judge narration against the budget', () => {
  const clipped = scoreLine('narration', '🚀 Launch Agent Swarm brings…', { words: 9, evidence: ev() });
  assert.ok(checks(clipped).includes('clipped'));
  assert.ok(!checks(clipped).includes('fits'));
  const subjectless = scoreLine('narration', 'It brings up Swarm online.', { words: 9, evidence: ev() });
  assert.ok(!checks(subjectless).includes('named'));
  const named = scoreLine('narration', 'Launch brings up Swarm online.', { words: 9, evidence: ev() });
  assert.ok(checks(named).includes('named') && checks(named).includes('fits'));
  const over = scoreLine('narration', 'one two three four five six seven eight nine ten.', { words: 9, evidence: ev() });
  assert.ok(checks(over).includes('over'));
});

test('named and stock leave a non-English line unscored', () => {
  const r = scoreLine('narration', 'エージェントを編集します。', { words: 9, evidence: ev() });
  assert.ok(!checks(r).includes('named') && !checks(r).includes('stock'));
});

test('long captions lose a point', () => {
  assert.ok(checks(scoreLine('caption', 'x'.repeat(53), { evidence: ev() })).includes('long'));
});

test('stock: the writer\'s own templates and memory stems', () => {
  assert.ok(checks(scoreLine('caption', '✎ Edit — done.', { evidence: ev() })).includes('stock'));
  assert.ok(checks(scoreLine('narration', 'That is History doing its job.', { evidence: ev() })).includes('stock'));
  assert.ok(checks(scoreLine('caption', 'Unleash your workflow', { evidence: ev(), stockBan: ['unleash'] })).includes('stock'));
  assert.ok(!checks(scoreLine('caption', 'Edit Agent', { evidence: ev() })).includes('stock'));
});

test('selectors and positional node names are refused; filenames are not', () => {
  for (const t of ['node@312,140 → Model', 'div.cf-node__handle.source:nth-of-type(2) →', '[data-handleid="in-3"]', '#root.main > div']) {
    assert.equal(scoreLine('caption', t, { evidence: ev() }).refused, true, t);
  }
  for (const t of ['Report.pdf ready', 'v1.2 shipped', 'e.g. a model']) {
    assert.equal(scoreLine('caption', t, { evidence: ev() }).refused, false, t);
  }
});

test('false (deliberately silent) scores 0 with no checks', () => {
  assert.deepEqual(scoreLine('narration', false, { words: 9, evidence: ev('x') }), { score: 0, refused: false, breakdown: [] });
});

test('explain prints the arithmetic', () => {
  assert.equal(explain({ score: 0, breakdown: [{ check: 'grounded', points: 2 }, { check: 'list', points: -2 }] }), '0: grounded +2, list −2');
  assert.equal(explain({ score: 2, breakdown: [{ check: 'grounded', points: 2 }] }), '+2: grounded +2');
  assert.equal(POINTS.clipped, -3);
});
