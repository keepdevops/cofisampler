// core/script/from-take.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { scriptFromTake, parseBeatIds } from './from-take.mjs';
import { hashLine, GENERATED_FILE } from './generated.mjs';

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
    assert.equal(gen.go.caption, hashLine('new go'));
    assert.ok(out.kept.includes('open caption'));
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('--dry-run writes nothing', async () => {
  const profile = profileWith({ generated: { go: { caption: hashLine('Launch it') } } });
  try {
    const before = readFileSync(profile.beatsPath, 'utf8');
    await scriptFromTake({ profile, flags: { 'dry-run': true }, log: () => {}, compose });
    assert.equal(readFileSync(profile.beatsPath, 'utf8'), before);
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
    assert.ok(logs.some((m) => /go: "Launch" changed nothing visible — the take may be broken/.test(m)));
  } finally { rmSync(profile.dir, { recursive: true, force: true }); }
});

test('parseBeatIds refuses an id that is not a beat, listing valid ones', () => {
  assert.deepEqual(parseBeatIds('go,ask', beats), ['go', 'ask']);
  assert.deepEqual(parseBeatIds(undefined, beats), []);
  assert.throws(() => parseBeatIds('go,nope', beats), /nope.*valid: open, go, ask/);
});
