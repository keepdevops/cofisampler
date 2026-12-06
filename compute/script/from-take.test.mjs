// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
// compute/script/from-take.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync, existsSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { scriptFromTake, parseBeatIds } from './from-take.mjs';
import { hashLine, GENERATED_FILE } from './generated.mjs';
import { composeScript } from '../../ui/cli/script-command.mjs';
import { loadLearned } from '../../data/learned-store.mjs';
import { phraseKey } from '../writing/dialogue-memory.mjs';

const beats = [
  { id: 'open', action: 'hold', chapter: 'Home', caption: 'Cofi' },
  { id: 'go', action: 'click', label: 'Launch', caption: 'Launch it' },
  { id: 'ask', action: 'type', text: 'invoices', caption: 'Search' },
];

function profileWith({ generated } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ft-'));
  const work = join(dir, 'work');
  mkdirSync(work);
  const spec = { video: { url: 'http://x.test/' }, beats };
  writeFileSync(join(dir, 'beats.json'), JSON.stringify(spec));
  writeFileSync(join(work, 'timeline.json'), JSON.stringify({
    run: 'r1', beats: beats.map((b, i) => ({ id: b.id, start: i * 4, end: i * 4 + 4 })),
  }));
  writeFileSync(join(work, 'effects.json'), JSON.stringify({
    run: 'r1', driver: 'cdp', home: { title: 'Cofi', headings: ['Home', 'Agents', 'Runs'] },
    beats: { go: { effect: { appeared: { headings: ['Run log'] } }, digest: { headings: ['Run log'] } } },
  }));
  if (generated) writeFileSync(join(dir, GENERATED_FILE), JSON.stringify(generated));
  return { dir, name: 'ft', beatsPath: join(dir, 'beats.json'), work, spec };
}

const compose = async (o) => ({
  beats: o.beats.map((b) => ({ ...b, caption: `new ${b.id}` })),
  notes: [], changed: o.beats.length, writer: 'fake', dialogueLines: [], digest: o.digest,
  seen: o,
});

test('no sidecar: nothing is overwritten and the log says how to take ownership', async () => {
  const profile = profileWith();
  const logs = [];
  try {
    const out = await scriptFromTake({ profile, flags: {}, log: (m) => logs.push(m), compose, learnedDir: join(profile.dir, 'learned') });
    assert.equal(out.changed, 0);
    assert.ok(logs.some((m) => /no dialogue\.generated\.json.*--overwrite/.test(m)));
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('generated lines are rewritten; beats.json keeps a .bak; sidecar updated', async () => {
  const profile = profileWith({ generated: { go: { caption: hashLine('Launch it') } } });
  try {
    const out = await scriptFromTake({ profile, flags: {}, log: () => {}, compose, learnedDir: join(profile.dir, 'learned') });
    const saved = JSON.parse(readFileSync(profile.beatsPath, 'utf8')).beats;
    assert.equal(saved.find((b) => b.id === 'go').caption, 'new go');
    assert.equal(saved.find((b) => b.id === 'open').caption, 'Cofi');
    assert.ok(existsSync(`${profile.beatsPath}.bak`));
    const gen = JSON.parse(readFileSync(join(profile.dir, GENERATED_FILE), 'utf8'));
    assert.equal(gen.go.caption.at(-1), hashLine('new go'));
    assert.ok(out.kept.includes('open caption'));
    // overlay and narrate read only timeline.json — the rewrite must reach it,
    // or "no re-capture" renders the old dialogue.
    const tl = JSON.parse(readFileSync(join(profile.work, 'timeline.json'), 'utf8'));
    assert.equal(tl.beats.find((b) => b.id === 'go').caption, 'new go');
    assert.equal(tl.beats.find((b) => b.id === 'open').caption, 'Cofi');
    assert.equal(tl.beats.find((b) => b.id === 'go').start, 4);
    const { loadLearned } = await import('../../data/learned-store.mjs');
    const caps = loadLearned('ft', { dir: join(profile.dir, 'learned') }).capabilities;
    assert.ok(Object.values(caps).some((c) => c.verb === 'launch' && c.source === 'take'));
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('--dry-run writes nothing', async () => {
  const profile = profileWith({ generated: { go: { caption: hashLine('Launch it') } } });
  try {
    const before = readFileSync(profile.beatsPath, 'utf8');
    const tlBefore = readFileSync(join(profile.work, 'timeline.json'), 'utf8');
    await scriptFromTake({ profile, flags: { 'dry-run': true }, log: () => {}, compose });
    assert.equal(readFileSync(profile.beatsPath, 'utf8'), before);
    assert.equal(readFileSync(join(profile.work, 'timeline.json'), 'utf8'), tlBefore);
    assert.ok(!existsSync(`${profile.beatsPath}.bak`));
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('the writer is given effects, take budgets and the fromTake whitelist', async () => {
  const profile = profileWith();
  let seen;
  try {
    await scriptFromTake({ profile, flags: { 'dry-run': true }, log: () => {}, compose: async (o) => { seen = o; return compose(o); } });
    assert.deepEqual(seen.effects, { go: { appeared: { headings: ['Run log'] } } });
    assert.equal(seen.budgets.go, 9);          // 4s slot: floor(3.4*170/60)
    assert.deepEqual(seen.applyOptions, { fromTake: true });
    assert.equal(seen.digest.title, 'Cofi');
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('a press that changed nothing is reported as a possibly broken take', async () => {
  const profile = profileWith();
  const fx = JSON.parse(readFileSync(join(profile.work, 'effects.json'), 'utf8'));
  fx.beats.go = { effect: null, digest: {} };
  writeFileSync(join(profile.work, 'effects.json'), JSON.stringify(fx));
  const logs = [];
  try {
    await scriptFromTake({ profile, flags: { 'dry-run': true }, log: (m) => logs.push(m), compose });
    assert.ok(logs.some((m) => /go: "Launch" changed nothing cofisample could read on the page — check the take/.test(m)));
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('parseBeatIds refuses an id that is not a beat, listing valid ones', () => {
  assert.deepEqual(parseBeatIds('go,ask', beats), ['go', 'ask']);
  assert.deepEqual(parseBeatIds(undefined, beats), []);
  assert.throws(() => parseBeatIds('go,nope', beats), /nope.*valid: open, go, ask/);
});

// ── refusals cost nothing ───────────────────────────────────────────────────
const noCompose = async () => { throw new Error('compose must not run'); };

async function refused(profile, flags, pattern) {
  const before = readFileSync(profile.beatsPath, 'utf8');
  await assert.rejects(
    scriptFromTake({ profile, flags, log: () => {}, compose: noCompose, learnedDir: join(profile.dir, 'learned') }),
    pattern,
  );
  assert.equal(readFileSync(profile.beatsPath, 'utf8'), before);
  assert.ok(!existsSync(`${profile.beatsPath}.bak`));
}

test('refusal: an unknown --overwrite-beats id costs nothing', async () => {
  const profile = profileWith();
  try { await refused(profile, { 'overwrite-beats': 'go,nope' }, /nope.*valid/); }
  finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('refusal: a corrupt sidecar costs nothing', async () => {
  const profile = profileWith();
  writeFileSync(join(profile.dir, GENERATED_FILE), '{nope');
  try { await refused(profile, {}, /dialogue\.generated\.json/); }
  finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('refusal: a take from a different run costs nothing', async () => {
  const profile = profileWith();
  const p = join(profile.work, 'effects.json');
  writeFileSync(p, JSON.stringify({ ...JSON.parse(readFileSync(p, 'utf8')), run: 'r0' }));
  try { await refused(profile, {}, /different take/); }
  finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('refusal: a partial take costs nothing', async () => {
  const profile = profileWith();
  const p = join(profile.work, 'timeline.json');
  const tl = JSON.parse(readFileSync(p, 'utf8'));
  tl.beats = tl.beats.filter((b) => b.id !== 'ask');
  writeFileSync(p, JSON.stringify(tl));
  try { await refused(profile, {}, /ask not filmed/); }
  finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

// ── override paths, no sidecar ──────────────────────────────────────────────
const captionsOf = (profile) => Object.fromEntries(
  JSON.parse(readFileSync(profile.beatsPath, 'utf8')).beats.map((b) => [b.id, b.caption]));

test('--overwrite-beats replaces only the named beat when there is no sidecar', async () => {
  const profile = profileWith();
  try {
    await scriptFromTake({ profile, flags: { 'overwrite-beats': 'go' }, log: () => {}, compose, learnedDir: join(profile.dir, 'learned') });
    assert.deepEqual(captionsOf(profile), { open: 'Cofi', go: 'new go', ask: 'Search' });
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('--overwrite replaces every caption when there is no sidecar', async () => {
  const profile = profileWith();
  try {
    await scriptFromTake({ profile, flags: { overwrite: true }, log: () => {}, compose, learnedDir: join(profile.dir, 'learned') });
    assert.deepEqual(captionsOf(profile), { open: 'new open', go: 'new go', ask: 'new ask' });
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('every note is printed once — the real compose logs it, the command does not repeat it', async () => {
  const profile = profileWith();
  // One note from each stage: applyScript (a line for a beat that does not
  // exist) and the echo pass (a narration that repeats an earlier beat).
  const writer = {
    name: 'fake',
    write: async () => ({ lines: [
      { id: 'open', narration: 'Everything starts here.' },
      { id: 'go', narration: 'Everything starts here.' },
      { id: 'ghost', caption: 'Nobody' },
    ] }),
  };
  const logs = [];
  try {
    await scriptFromTake({
      profile, flags: { overwrite: true, 'dry-run': true }, log: (m) => logs.push(m),
      compose: (o) => composeScript({ ...o, writer }),
    });
    const notes = logs.filter((m) => m.startsWith('  · '));
    assert.ok(notes.some((m) => /no beat "ghost"/.test(m)), notes.join('\n'));
    assert.ok(notes.some((m) => /go: narration echoed an earlier line/.test(m)), notes.join('\n'));
    assert.deepEqual(notes.filter((m, i) => notes.indexOf(m) !== i), [], 'printed twice');
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('typed text survives even --overwrite: the real compose refuses typeText from a take', async () => {
  const profile = profileWith();
  // The beats sit in chapter Home, whose digest is the one `go` recorded, so the
  // fixture's home headings never reach them. Ground the new caption in it
  // ('Run log' is under four characters a word, so it can not ground anything).
  writeFileSync(join(profile.work, 'effects.json'), JSON.stringify({
    run: 'r1', driver: 'cdp', home: { title: 'Cofi', headings: ['Home', 'Agents', 'Runs'] },
    beats: { go: { effect: { appeared: { headings: ['Run log'] } }, digest: { headings: ['Run log', 'Agents'] } } },
  }));
  const writer = {
    name: 'fake',
    write: async () => ({ lines: [{ id: 'ask', typeText: 'other', caption: 'Asked about Agents' }] }),
  };
  try {
    await scriptFromTake({
      profile, flags: { overwrite: true }, log: () => {},
      compose: (o) => composeScript({ ...o, writer }),
      learnedDir: join(profile.dir, 'learned'),
    });
    const ask = JSON.parse(readFileSync(profile.beatsPath, 'utf8')).beats.find((b) => b.id === 'ask');
    assert.equal(ask.text, 'invoices');
    assert.equal(ask.caption, 'Asked about Agents');
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('only lines that were saved are remembered; a kept hand edit is not', async () => {
  const profile = profileWith({ generated: { go: { caption: hashLine('Launch it') } } });
  const learnedDir = join(profile.dir, 'learned');
  const withLines = async (o) => ({
    ...(await compose(o)),
    dialogueLines: [
      { text: 'new go', kind: 'caption', beatId: 'go' },
      { text: 'new open', kind: 'caption', beatId: 'open' },
    ],
  });
  try {
    await scriptFromTake({ profile, flags: {}, log: () => {}, compose: withLines, learnedDir });
    const phrases = loadLearned('ft', { dir: learnedDir }).phrases;
    assert.ok(phrases[phraseKey('new go')]);
    assert.ok(!phrases[phraseKey('new open')]);
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('a capability write that throws costs a warning, not the rewrite', async () => {
  const profile = profileWith({ generated: {} });
  const learnedDir = join(profile.dir, 'learned');
  const logs = [];
  // What rememberCapabilities does on an unwritable store: saveLearned's mkdir
  // over a file. Injected, because a whole unwritable dir also fails
  // rememberDialogue, which throws on purpose ("as today" in the spec).
  const rememberCapabilities = () => {
    throw new Error(`EEXIST: file already exists, mkdir '${learnedDir}'`);
  };
  try {
    const res = await scriptFromTake({
      profile, flags: { overwrite: true }, log: (m) => logs.push(m), compose, learnedDir, rememberCapabilities,
    });
    assert.equal(res.path, profile.beatsPath);
    assert.equal(JSON.parse(readFileSync(profile.beatsPath, 'utf8')).beats[1].caption, 'new go');
    assert.ok(logs.some((m) => /⚠ could not remember capabilities in the learned store: EEXIST/.test(m)), logs.join('\n'));
    assert.ok(logs.some((m) => /✓ wrote/.test(m)));
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('a beat that failed in the take keeps its dialogue and is reported once', async () => {
  const profile = profileWith({ generated: { go: { caption: hashLine('Launch it') } } });
  const tlPath = join(profile.work, 'timeline.json');
  const tl = JSON.parse(readFileSync(tlPath, 'utf8'));
  tl.failures = [{ id: 'go', error: 'nothing matches' }];
  writeFileSync(tlPath, JSON.stringify(tl));
  const logs = [];
  try {
    await scriptFromTake({ profile, flags: {}, log: (m) => logs.push(m), compose, learnedDir: join(profile.dir, 'learned') });
    const saved = JSON.parse(readFileSync(profile.beatsPath, 'utf8')).beats;
    assert.equal(saved.find((b) => b.id === 'go').caption, 'Launch it');
    assert.equal(logs.filter((m) => /failed in the take/.test(m)).length, 1);
    assert.ok(logs.some((m) => /failed in the take.*go/.test(m)));
    assert.ok(!logs.some((m) => /go: .*changed nothing/.test(m)));
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('undo then re-run on the same take reproduces the first run exactly', async () => {
  // Live: the second run silently lost all 13 effect lines, because the first
  // run had remembered them and the avoid-list blocked the writer's own lines.
  const profile = profileWith();
  const learnedDir = join(profile.dir, 'learned');
  const real = (o) => composeScript({ ...o, writer: 'heuristic' });
  try {
    await scriptFromTake({ profile, flags: { overwrite: true }, log: () => {}, compose: real, learnedDir });
    const first = readFileSync(profile.beatsPath, 'utf8');
    assert.match(first, /Run log/, 'the first run narrated the effect');
    copyFileSync(`${profile.beatsPath}.bak`, profile.beatsPath);
    profile.spec = JSON.parse(readFileSync(profile.beatsPath, 'utf8'));
    await scriptFromTake({ profile, flags: { overwrite: true }, log: () => {}, compose: real, learnedDir });
    assert.deepEqual(JSON.parse(readFileSync(profile.beatsPath, 'utf8')), JSON.parse(first));
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('undo via .bak then re-run WITHOUT --overwrite reproduces the first run', async () => {
  const profile = profileWith({ generated: { open: { caption: hashLine('Cofi') }, go: { caption: hashLine('Launch it') }, ask: { caption: hashLine('Search') } } });
  const learnedDir = join(profile.dir, 'learned');
  const real = (o) => composeScript({ ...o, writer: 'heuristic' });
  try {
    await scriptFromTake({ profile, flags: {}, log: () => {}, compose: real, learnedDir });
    const first = readFileSync(profile.beatsPath, 'utf8');
    assert.match(first, /Run log/);
    copyFileSync(`${profile.beatsPath}.bak`, profile.beatsPath);
    profile.spec = JSON.parse(readFileSync(profile.beatsPath, 'utf8'));
    const logs = [];
    await scriptFromTake({ profile, flags: {}, log: (m) => logs.push(m), compose: real, learnedDir });
    assert.ok(!logs.some((m) => /hand-edited/.test(m)), logs.join('\n'));
    assert.deepEqual(JSON.parse(readFileSync(profile.beatsPath, 'utf8')), JSON.parse(first));
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('undo then re-run still reproduces the first run with ranking on', async () => {
  const profile = profileWith({ generated: { open: { caption: hashLine('Cofi') }, go: { caption: hashLine('Launch it') }, ask: { caption: hashLine('Search') } } });
  const learnedDir = join(profile.dir, 'learned');
  const real = (o) => composeScript({ ...o, writer: 'heuristic' });
  try {
    await scriptFromTake({ profile, flags: {}, log: () => {}, compose: real, learnedDir });
    const first = readFileSync(profile.beatsPath, 'utf8');
    copyFileSync(`${profile.beatsPath}.bak`, profile.beatsPath);
    profile.spec = JSON.parse(readFileSync(profile.beatsPath, 'utf8'));
    await scriptFromTake({ profile, flags: {}, log: () => {}, compose: real, learnedDir });
    assert.deepEqual(JSON.parse(readFileSync(profile.beatsPath, 'utf8')), JSON.parse(first));
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});
