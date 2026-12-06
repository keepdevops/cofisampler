// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitAlternatives, words, significant, evidenceWords, scoreLine, explain, POINTS } from './rank.mjs';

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
  assert.equal(alone.score, 3); // grounded +2, effect +1 (ruling 1)
  assert.equal(glued.score, 1);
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

test('ENGLISH allows emoji variation selectors and combining accents', () => {
  const withEmoji = scoreLine('narration', 'Display ⚙️ History doing its job.', { words: 9, evidence: ev() });
  assert.ok(checks(withEmoji).includes('named'), 'emoji-text recognized as English');
  const withAccent = scoreLine('narration', 'Café menu opens.', { words: 9, evidence: ev() });
  assert.ok(checks(withAccent).includes('named'), 'accented text is English');
});

test('glyph only fires on pictographic/dingbat symbols, not punctuation or operators', () => {
  assert.ok(!checks(scoreLine('caption', 'Save & close', { evidence: ev() })).includes('glyph'), '&');
  assert.ok(!checks(scoreLine('caption', 'Agents + Tools', { evidence: ev() })).includes('glyph'), '+');
  assert.ok(!checks(scoreLine('caption', 'Issue #12 > fixed', { evidence: ev() })).includes('glyph'), '#>');
  assert.ok(!checks(scoreLine('caption', 'Agents: 2 → 3', { evidence: ev() })).includes('glyph'), '→');
  assert.ok(checks(scoreLine('caption', '✓ Swarm online ✕, agents, ● ● ●', { evidence: ev() })).includes('glyph'), 'pictographic');
  assert.ok(!checks(scoreLine('caption', '🚀 Launch Agent Swarm', { evidence: ev() })).includes('glyph'), 'leading emoji');
});

test('list: separator check applies to caption only; effect-item check applies to both', () => {
  assert.ok(!checks(scoreLine('narration', 'First, it runs, then it stops.', { words: 12, evidence: ev() })).includes('list'), 'narration no list on commas');
  assert.ok(checks(scoreLine('caption', 'First, it runs, then it stops.', { evidence: ev() })).includes('list'), 'caption has list on three items');
});

// Task 2: rankField and rankBeats
import { rankField, rankBeats } from './rank.mjs';

test('the best score wins; ties go existing → primary → alternatives', () => {
  // The effect is what makes the glued caption a list (−2); without it the two
  // would tie and the primary would keep it.
  const ctx = { evidence: ev('agent'), effect: { appeared: { items: ['Edit Agent', 'Lower these to reduce projected memory'] } } };
  const best = rankField('caption', [
    { source: 'existing', value: '✎ Edit — done.' },
    { source: 'primary', value: 'Edit Agent, Lower these to reduce' },
    { source: 'alternative', value: 'Edit Agent' },
  ], ctx);
  assert.equal(best.winner.value, 'Edit Agent');
  const tie = rankField('caption', [
    { source: 'existing', value: 'Plain one' },
    { source: 'primary', value: 'Plain two' },
  ], ctx);
  assert.equal(tie.winner.source, 'existing');
});

test('a refused candidate never wins while another exists', () => {
  const r = rankField('caption', [
    { source: 'existing', value: 'Wire it up.' },
    { source: 'primary', value: 'node@312,140 → Model' },
  ], { evidence: ev('model', 'node') });
  assert.equal(r.winner.source, 'existing');
});

test('absent or empty values are not candidates', () => {
  const r = rankField('caption', [{ source: 'existing', value: undefined }, { source: 'primary', value: '' }], { evidence: ev() });
  assert.equal(r.winner, null);
});

test('rankBeats chooses per field and notes only non-primary choices', () => {
  const before = [{ id: 'a', caption: '✎ Edit — done.', narration: 'One press of ✎ Edit…' }];
  const after = [{ id: 'a', caption: 'Edit Agent, Lower these to reduce', narration: 'Edit brings up Edit Agent.' }];
  const alts = new Map([['a', [{ caption: 'Edit Agent' }]]]);
  const effect = { appeared: { items: ['Edit Agent', 'Lower these to reduce projected memory'] } };
  const out = rankBeats(before, after, alts, () => ({ words: 9, evidence: ev('edit', 'agent'), effect }));
  assert.equal(out.beats[0].caption, 'Edit Agent');
  assert.equal(out.beats[0].narration, 'Edit brings up Edit Agent.');
  assert.equal(out.notes.length, 1);
  assert.match(out.notes[0], /^a caption: "Edit Agent" \(\+3: grounded \+2, effect \+1\) over "Edit Agent, Lower these to reduce" \(/);
});

test('a tie kept on the existing line says so', () => {
  const before = [{ id: 'b', narration: 'One press of Launch…' }];
  const after = [{ id: 'b', narration: 'Launch Agent Swarm brings…' }];
  const out = rankBeats(before, after, new Map(), () => ({ words: 9, evidence: ev('launch') }));
  assert.equal(out.beats[0].narration, 'One press of Launch…');
  assert.match(out.notes[0], /b narration: kept "One press of Launch…" .* — tie, existing wins$/);
});

test('rankBeats never adds a field the beat did not have and no candidate offers', () => {
  const out = rankBeats([{ id: 'c' }], [{ id: 'c', caption: 'X' }], new Map(), () => ({ evidence: ev() }));
  assert.deepEqual(out.beats[0], { id: 'c', caption: 'X' });
});

// Fix round 1: primary absent and refused handling
test('when the writer offers no primary caption, an alternative notes the decision', () => {
  const before = [{ id: 'a', caption: 'Old' }];
  const after = [{ id: 'a' }];
  const alts = new Map([['a', [{ caption: 'Edit Agent' }]]]);
  const out = rankBeats(before, after, alts, () => ({ evidence: ev('agent') }));
  assert.equal(out.beats[0].caption, 'Edit Agent');
  assert.equal(out.notes.length, 1);
  assert.match(out.notes[0], /^a caption: "Edit Agent" .* — the writer offered no primary$/);
});

test('when the writer offers no primary narration, existing wins silently', () => {
  const before = [{ id: 'b', caption: 'Keep me' }];
  const after = [{ id: 'b' }];
  const out = rankBeats(before, after, new Map(), () => ({ evidence: ev() }));
  assert.equal(out.beats[0].caption, 'Keep me');
  assert.equal(out.notes.length, 0);
});

test('when the primary is refused, existing keeps it and notes the refusal', () => {
  const before = [{ id: 'c', caption: 'Wire it up.' }];
  const after = [{ id: 'c', caption: 'node@312,140 → Model' }];
  const out = rankBeats(before, after, new Map(), () => ({ evidence: ev('model') }));
  assert.equal(out.beats[0].caption, 'Wire it up.');
  assert.equal(out.notes.length, 1);
  assert.match(out.notes[0], /^c caption: kept "Wire it up\." .* — primary refused$/);
  assert.ok(!out.notes[0].includes('tie'), 'does not mention tie when primary refused');
});

test('false narration: silent beats plain narration when both offer no budget', () => {
  const before = [{ id: 'd', narration: false }];
  const after = [{ id: 'd', narration: 'Plain words here.' }];
  const out = rankBeats(before, after, new Map(), () => ({ evidence: ev() }));
  // false scores 0, 'Plain words here.' has named +1 (no budget) = +1
  // Primary wins with no note
  assert.equal(out.beats[0].narration, 'Plain words here.');
  assert.equal(out.notes.length, 0);
});

test('false narration: existing ungrounded clipped line loses to silent primary', () => {
  const before = [{ id: 'e', narration: 'Something…' }];
  const after = [{ id: 'e', narration: false }];
  const out = rankBeats(before, after, new Map(), () => ({ evidence: ev() }));
  // existing: 'Something…' → clipped -3 = -3
  // primary: false → score 0
  // 0 > -3, primary wins, no note because primary wins
  assert.equal(out.beats[0].narration, false);
  assert.equal(out.notes.length, 0);
});

test('splitAlternatives strips the key and validates each candidate like a primary', () => {
  const beats = [{ id: 'a', action: 'click' }];
  const script = { lines: [{ id: 'a', caption: 'P', alternatives: [
    { caption: 'x'.repeat(90) },          // over the hard limit: refused
    { caption: 'Edit Agent', narration: 'Edit brings up Edit Agent.' },
    { typeText: 'nope' },                 // not a caption/narration: ignored
  ] }] };
  const out = splitAlternatives(script, beats, {});
  assert.deepEqual(out.script.lines[0], { id: 'a', caption: 'P' });
  assert.deepEqual(out.alternatives.get('a'), [{ caption: 'Edit Agent', narration: 'Edit brings up Edit Agent.' }]);
  assert.ok(out.notes.some((n) => /a: caption is 90 chars/.test(n)));
});

test('malformed alternatives are ignored with a note, the primary survives', () => {
  const out = splitAlternatives({ lines: [{ id: 'a', caption: 'P', alternatives: 'oops' }] }, [{ id: 'a' }], {});
  assert.equal(out.script.lines[0].caption, 'P');
  assert.equal(out.alternatives.size, 0);
  assert.ok(out.notes.some((n) => /a: alternatives ignored/.test(n)));
});

// Task 6 — live gate 2026-10-01
test('effect: a line stating what the press did outscores the button label', () => {
  const effect = { appeared: { headings: ['Edit Agent'], items: ['Lower these to reduce projected memory (KV cache).'] } };
  const ctx = { effect, evidence: evidenceWords({ effect, label: '✎ Edit' }) };
  assert.equal(scoreLine('caption', 'Edit Agent', ctx).score, 3);
  assert.equal(scoreLine('caption', '✎ Edit', ctx).score, 2);
  const glued = scoreLine('caption', 'Edit Agent, Lower these to reduce projected memory', ctx);
  assert.equal(glued.score, 1);
  assert.deepEqual(checks(glued), ['grounded', 'effect', 'list']);
  const won = rankField('caption', [
    { source: 'existing', value: '✎ Edit' },
    { source: 'primary', value: 'Edit Agent, Lower these to reduce projected memory' },
    { source: 'alternative', value: 'Edit Agent' },
  ], ctx);
  assert.equal(won.winner.value, 'Edit Agent');
});

test('effect: a state or count label counts as stating the effect', () => {
  const effect = { states: { 'Agent 1': 'Idle→Running' } };
  const ctx = { effect, evidence: ev() };
  assert.ok(checks(scoreLine('caption', 'Agent 1: Idle → Running', ctx)).includes('effect'));
  assert.ok(!checks(scoreLine('caption', 'Something else', ctx)).includes('effect'));
});

test('no note when the winner is the same text as the primary', () => {
  const ctxFor = () => ({ evidence: ev() });
  const same = rankBeats([{ id: 'a', caption: 'Same' }], [{ id: 'a', caption: 'Same' }], new Map(), ctxFor);
  assert.deepEqual(same.notes, []);
  const diff = rankBeats([{ id: 'a', caption: 'Other' }], [{ id: 'a', caption: 'Same' }], new Map(), ctxFor);
  assert.match(diff.notes[0], /— tie, existing wins$/);
});

test('effect items match whole words, not substrings', () => {
  const effect = { appeared: { buttons: ['AI', 'Run'] } };
  const out = scoreLine('caption', 'Email campaign is running', { effect, evidence: ev() });
  assert.ok(!checks(out).includes('effect'), explain(out));
  assert.ok(!checks(out).includes('list'), explain(out));
  const on = scoreLine('caption', 'Press Save to continue.', { effect: { appeared: { buttons: ['On', 'Off'] } }, evidence: ev() });
  assert.ok(!checks(on).includes('effect'), explain(on));
  const yes = scoreLine('caption', 'Press Run now', { effect, evidence: ev() });
  assert.ok(checks(yes).includes('effect'), explain(yes));
});

test('a state label still matches across the arrow spacing', () => {
  const effect = { states: { 'Agent 1': 'Idle→Running' } };
  assert.ok(checks(scoreLine('caption', 'Agent 1: Idle → Running', { effect, evidence: ev() })).includes('effect'));
  assert.ok(!checks(scoreLine('caption', 'Agent 12 is idle', { effect, evidence: ev() })).includes('effect'));
});

test('breadcrumb text with an # segment is not a selector', () => {
  assert.equal(scoreLine('caption', 'Channels > #general > Settings', { evidence: ev() }).refused, false);
  assert.equal(scoreLine('caption', '#root.main > div', { evidence: ev() }).refused, true);
});
