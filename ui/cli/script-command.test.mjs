// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { composeScript, chapterScreens, flowOf, saveBeats } from './script-command.mjs';
import { rememberDialogue } from '../../compute/writing/dialogue-memory.mjs';

const probe = {
  url: 'http://localhost:3000/',
  copy: {
    title: 'Home · Cofi',
    brand: 'Cofi',
    description: 'Run a swarm of agents from one place.',
    h1: ['Home'],
    nav: ['Home', 'Orchestrator'],
  },
  buttons: [{ text: 'Launch' }],
};

const beats = [
  { id: '01-open', action: 'hold', chapter: 'Home' },
  { id: '10-home', action: 'hover' },
  { id: '20-orch', action: 'hover', chapter: 'Orchestrator' },
  { id: '30-run', action: 'click', label: 'Launch' },
  { id: '99-outro', action: 'hold' },
];

/**
 * A writer stub. Records what it was asked for, so the ORDER and CONTENT of the
 * two passes can be asserted without a key or a network call.
 */
function stubWriter(reply) {
  const calls = [];
  return {
    calls,
    writer: {
      name: 'stub',
      available: () => true,
      unavailableReason: () => 'stub',
      write: async (opts) => { calls.push(opts); return reply(opts, calls.length); },
    },
  };
}

const long = (n) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');

test('a beat with no chapter inherits the screen it is on', () => {
  assert.deepEqual(chapterScreens(beats).map((b) => b.chapter),
    ['Home', 'Home', 'Orchestrator', 'Orchestrator', 'Orchestrator']);
});

test('a beat that names its own chapter keeps it', () => {
  const out = chapterScreens([{ id: 'a', chapter: 'Home' }, { id: 'b', chapter: 'Billing' }]);
  assert.equal(out[1].chapter, 'Billing');
});

test('the flow is the screens in order, each named once', () => {
  assert.deepEqual(flowOf(chapterScreens(beats)), ['Home', 'Orchestrator']);
});

test('the writer is handed the flow and every beat chaptered', async () => {
  const { writer, calls } = stubWriter(() => ({ lines: [] }));
  const out = await composeScript({ probe, beats, writer, name: 'Cofi' });
  assert.deepEqual(out.flow, ['Home', 'Orchestrator']);
  assert.deepEqual(calls[0].flow, ['Home', 'Orchestrator']);
  assert.equal(calls[0].plan.every((b) => b.chapter), true);
});

test('dialogue memory pack is passed to the writer when profileName is set', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cofisample-script-mem-'));
  try {
    rememberDialogue('cofi-mem', [
      { text: 'Everything lives under Projects', kind: 'narration' },
    ], { dir });
    const { writer, calls } = stubWriter(() => ({ lines: [] }));
    await composeScript({
      probe, beats, writer, name: 'Cofi', profileName: 'cofi-mem', learnedDir: dir,
    });
    assert.ok(calls[0].avoid.some((t) => /projects/i.test(t)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the chapter default lands on the beats even with no LLM', async () => {
  const { writer } = stubWriter(() => ({ lines: [{ id: '10-home', caption: 'Home base' }] }));
  const out = await composeScript({ probe, beats, writer });
  assert.equal(out.beats.find((b) => b.id === '30-run').chapter, 'Orchestrator');
});

test('a line over its budget is re-asked once, and only that line', async () => {
  const { writer, calls } = stubWriter((opts, n) => ({
    lines: n === 1
      ? [{ id: '10-home', narration: long(40) }, { id: '20-orch', narration: 'Short enough.' }]
      : [{ id: '10-home', narration: 'Now it fits.' }],
  }));
  const out = await composeScript({
    probe, beats, writer, budgets: { '10-home': 10, '20-orch': 10 },
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].plan.map((b) => b.id), ['10-home']);
  assert.equal(calls[1].retry, true);
  assert.equal(out.beats.find((b) => b.id === '10-home').narration, 'Now it fits.');
});

test('nothing over budget means no second pass at all', async () => {
  const { writer, calls } = stubWriter(() => ({ lines: [{ id: '10-home', narration: 'Fits.' }] }));
  await composeScript({ probe, beats, writer, budgets: { '10-home': 10 } });
  assert.equal(calls.length, 1);
});

test('the retry is one pass, not a loop — a still-long rewrite is kept, not re-asked', async () => {
  const { writer, calls } = stubWriter((opts, n) => ({
    lines: [{ id: '10-home', narration: n === 1 ? long(40) : long(20) }],
  }));
  const out = await composeScript({ probe, beats, writer, budgets: { '10-home': 5 } });
  assert.equal(calls.length, 2);
  assert.equal(out.beats.find((b) => b.id === '10-home').narration, long(20));
  assert.match(out.notes.join('\n'), /still 20 words over a budget of 5/);
});

test('a rewrite that came back longer is discarded — the better of the two wins', async () => {
  const { writer } = stubWriter((opts, n) => ({
    lines: [{ id: '10-home', narration: n === 1 ? long(20) : long(30) }],
  }));
  const out = await composeScript({ probe, beats, writer, budgets: { '10-home': 5 } });
  assert.equal(out.beats.find((b) => b.id === '10-home').narration, long(20));
});

test('a failed retry keeps the first pass rather than failing the run', async () => {
  const { writer } = stubWriter((opts, n) => {
    if (n === 2) throw new Error('engine went away');
    return { lines: [{ id: '10-home', narration: long(40) }] };
  });
  const out = await composeScript({ probe, beats, writer, budgets: { '10-home': 5 } });
  assert.equal(out.beats.find((b) => b.id === '10-home').narration, long(40));
  assert.match(out.notes.join('\n'), /engine went away/);
});

test('the retry never widens what a writer may set', async () => {
  const { writer } = stubWriter((opts, n) => ({
    lines: [{ id: '10-home', narration: n === 1 ? long(40) : 'Short.', selector: '#evil', hold: 99 }],
  }));
  const out = await composeScript({ probe, beats, writer, budgets: { '10-home': 5 } });
  const beat = out.beats.find((b) => b.id === '10-home');
  assert.equal(beat.selector, undefined);
  assert.equal(beat.hold, undefined);
});

test('the offline writer needs no key and still writes to budget', async () => {
  const out = await composeScript({ probe, beats, writer: 'heuristic', budgets: { '10-home': 8 } });
  assert.equal(out.writer, 'heuristic');
  assert.ok(out.changed > 0);
});

test('a local LLM url and model reach the writer, not only process.env', async () => {
  const { writer, calls } = stubWriter(() => ({ lines: [] }));
  await composeScript({
    probe, beats, writer,
    llm: { url: 'http://127.0.0.1:8092/v1', model: 'qwen2.5' },
  });
  assert.deepEqual(calls[0].llm, { url: 'http://127.0.0.1:8092/v1', model: 'qwen2.5' });
});

import { hashLine, GENERATED_FILE } from '../../compute/script/generated.mjs';

function tmpProfile(beats) {
  const dir = mkdtempSync(join(tmpdir(), 'save-beats-'));
  const beatsPath = join(dir, 'beats.json');
  const spec = { video: { url: 'http://x' } };
  writeFileSync(beatsPath, `${JSON.stringify({ ...spec, beats }, null, 2)}\n`);
  return { dir, beatsPath, spec };
}

test('saveBeats writes the .bak, the new beats, and hashes only what changed', () => {
  const before = [{ id: 'a', caption: 'Old' }, { id: 'b', caption: 'Same' }];
  const after = [{ id: 'a', caption: 'New' }, { id: 'b', caption: 'Same' }];
  const profile = tmpProfile(before);
  try {
    const backup = saveBeats(profile, before, after);
    assert.ok(existsSync(backup));
    assert.equal(JSON.parse(readFileSync(backup, 'utf8')).beats[0].caption, 'Old');
    assert.equal(JSON.parse(readFileSync(profile.beatsPath, 'utf8')).beats[0].caption, 'New');
    assert.deepEqual(JSON.parse(readFileSync(join(profile.dir, GENERATED_FILE), 'utf8')),
      { a: { caption: [hashLine('New')] } });
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('saveBeats with a corrupt sidecar throws BEFORE touching beats.json or making a .bak', () => {
  const before = [{ id: 'a', caption: 'Old' }];
  const profile = tmpProfile(before);
  try {
    writeFileSync(join(profile.dir, GENERATED_FILE), '{nope');
    const original = readFileSync(profile.beatsPath);
    assert.throws(() => saveBeats(profile, before, [{ id: 'a', caption: 'New' }]), /--overwrite/);
    assert.deepEqual(readFileSync(profile.beatsPath), original);
    assert.equal(existsSync(`${profile.beatsPath}.bak`), false);
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('composeScript puts each beat\'s effect on its plan entry and honours fromTake', async () => {
  let seen = null;
  const writer = {
    name: 'fake', available: () => true, unavailableReason: () => '',
    write: async (o) => { seen = o.plan; return { lines: [{ id: 'ask', typeText: 'other', caption: 'Asked' }] }; },
  };
  const beats = [{ id: 'ask', action: 'type', text: 'invoices' }, { id: 'go', action: 'click', label: 'Go' }];
  const out = await composeScript({
    digest: { title: 'Cofi', headings: ['A', 'B', 'C'] },
    beats, writer,
    effects: { go: null, ask: { text: ['Found 3'] } },
    applyOptions: { fromTake: true },
  });
  assert.equal(seen.find((p) => p.id === 'go').effect, null);
  assert.deepEqual(seen.find((p) => p.id === 'ask').effect, { text: ['Found 3'] });
  assert.equal(out.beats[0].text, 'invoices');
});

test('leftover beats are those still identical after echo strip, not just what the writer skipped', async () => {
  const { writer } = stubWriter(() => ({ lines: [
    { id: 'a', caption: 'Invoices tab' },
  ] }));
  const plan = [
    { id: 'a', action: 'hold', caption: 'Invoices', narration: 'There is more under Invoices.' },
    { id: 'b', action: 'hold', caption: 'Again', narration: 'There is more under Invoices.' },
  ];
  const logs = [];
  const out = await composeScript({
    digest: { title: 'Cofi', headings: ['A', 'B', 'C'] },
    beats: plan, writer, log: (m) => logs.push(m),
  });
  assert.equal(out.beats[1].narration, undefined);
  assert.match(out.notes.join('\n'), /b: narration echoed an earlier line/);
  assert.ok(!/left as they were:.*b/.test(out.notes.join('\n')), out.notes.join('\n'));
  // 'a' is now legitimately left as it was: neither 'Invoices' nor 'Invoices tab'
  // is grounded, so the tie keeps the existing caption. The point is that 'b'
  // — changed by the echo strip — is not reported as untouched.
  const left = logs.filter((m) => /left as they were/.test(m));
  assert.deepEqual(left.map((m) => m.replace(/^.*were: /, '')), ['a']);
});

test('composeScript ranks the writer\'s candidates and logs why, once', async () => {
  const logs = [];
  const writer = {
    name: 'fake',
    write: async () => ({ lines: [{
      id: 'go',
      caption: 'Edit Agent, Lower these to reduce projected memory',
      alternatives: [{ caption: 'Edit Agent' }],
    }] }),
  };
  const out = await composeScript({
    digest: { title: 'Cofi', headings: ['A', 'B', 'C'] },
    beats: [{ id: 'go', action: 'click', label: '✎ Edit', caption: '✎ Edit — done.' }],
    writer, log: (m) => logs.push(m),
    effects: { go: { appeared: { items: ['Edit Agent', 'Lower these to reduce projected memory (KV cache).'] } } },
  });
  assert.equal(out.beats[0].caption, 'Edit Agent');
  assert.ok(!logs.some((m) => /ignored "alternatives"/.test(m)), logs.join('\n'));
  assert.equal(logs.filter((m) => /go caption: "Edit Agent"/.test(m)).length, 1);
});

test('composeScript counts only beats whose lines differ after ranking', async () => {
  const same = { name: 'fake', write: async () => ({ lines: [{ id: 'go', caption: 'Edit Agent', narration: 'Edit Agent opens.' }] }) };
  const beat = { id: 'go', action: 'click', label: 'Edit', caption: 'Edit Agent', narration: 'Edit Agent opens.' };
  const out = await composeScript({ digest: { title: 'Cofi', headings: ['A', 'B', 'C'] }, beats: [beat], writer: same });
  assert.equal(out.changed, 0);

  const alt = { name: 'fake', write: async () => ({ lines: [{ id: 'go', alternatives: [{ caption: 'Edit Agent' }] }] }) };
  const out2 = await composeScript({
    digest: { title: 'Cofi', headings: ['A', 'B', 'C'] },
    beats: [{ id: 'go', action: 'click', label: '✎ Edit', caption: '✎ Edit — done.' }],
    writer: alt,
    effects: { go: { appeared: { items: ['Edit Agent'] } } },
  });
  assert.equal(out2.beats[0].caption, 'Edit Agent');
  assert.equal(out2.changed, 1);
});
