// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The disk half of what cofisample learns.
 *
 * Small, but it is the file that decides whether a control is pressed on every
 * future run, so the tests are about what it will NOT do: start from empty when
 * the file is unreadable, and overwrite without leaving an undo.
 *
 *   node --test data/learned-store.test.mjs
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  loadLearned, saveLearned, loadAllLearned, forgetLearned, BACKUP_SUFFIX, SECTIONS,
  loadPatterns, savePatterns, loadPatternsDoc, savePatternsDoc,
} from './learned-store.mjs';

let dir;
before(() => { dir = mkdtempSync(join(tmpdir(), 'cofisample-learned-')); });
after(() => rmSync(dir, { recursive: true, force: true }));

test('an app cofisample has never toured starts empty rather than failing', () => {
  const store = loadLearned('never-seen', { dir });
  assert.equal(store.app, 'never-seen');
  assert.deepEqual(store.controls, {});
});

test('a corrupt store is refused by name, not silently reset', () => {
  // Starting from empty would silently discard every trap cofisample has learned,
  // and the only symptom would be a tour walking back into one. loadRegistry
  // refuses the same way and for the same reason.
  const path = join(dir, 'broken.json');
  writeFileSync(path, '{ "controls": { oops }');
  assert.throws(() => loadLearned('broken', { dir }), /broken\.json/);
});

test('a save keeps the previous store as a .bak', () => {
  saveLearned({ app: 'x', controls: { A: { attempts: 1 } } }, { dir });
  saveLearned({ app: 'x', controls: { B: { attempts: 1 } } }, { dir });
  const bak = join(dir, `x.json${BACKUP_SUFFIX}`);
  assert.ok(existsSync(bak), 'the undo exists');
  assert.ok(JSON.parse(readFileSync(bak, 'utf8')).controls.A, 'and holds what was there before');
});

test('a store round-trips', () => {
  const store = { app: 'y', controls: { Debug: { attempts: 2, outcomes: { blocked: 2 } } } };
  saveLearned(store, { dir });
  assert.deepEqual(loadLearned('y', { dir }).controls, store.controls);
});

test('loadAll reads every app but not the derived patterns file', () => {
  // _patterns.json is derived from the per-app stores. Reading it back in as if
  // it were an app would feed the derivation its own output.
  const d2 = mkdtempSync(join(tmpdir(), 'cofisample-learned2-'));
  mkdirSync(d2, { recursive: true });
  saveLearned({ app: 'one', controls: {} }, { dir: d2 });
  saveLearned({ app: 'two', controls: {} }, { dir: d2 });
  writeFileSync(join(d2, '_patterns.json'), '[]');
  const apps = loadAllLearned({ dir: d2 }).map((s) => s.app).sort();
  assert.deepEqual(apps, ['one', 'two']);
  rmSync(d2, { recursive: true, force: true });
});

test('a profile name that is a path cannot escape the store directory', () => {
  // The name comes from --name/--profile, so it is operator input that becomes
  // a filename. "../../.zshrc" must not be writable through it.
  assert.throws(() => saveLearned({ app: '../escape', controls: {} }, { dir }), /name/i);
  assert.throws(() => loadLearned('../escape', { dir }), /name/i);
});


/* ── the widened record ─────────────────────────────────────────────────── */

test('a store cofisample has never written has every section, all empty', () => {
  const store = loadLearned('fresh', { dir });
  for (const section of SECTIONS) {
    assert.deepEqual(store[section], {}, `${section} should start empty`);
  }
});

test('a file written before the record widened still loads', () => {
  // The store follows the user rather than the checkout, so an upgrade meets
  // files that predate it. Losing them would silently discard every trap
  // cofisample has learned about that app — the failure loadLearned already
  // refuses to cause by resetting on corruption.
  const old = { app: 'legacy', controls: { Debug: { attempts: 2, outcomes: { blocked: 2 } } } };
  writeFileSync(join(dir, 'legacy.json'), JSON.stringify(old));

  const store = loadLearned('legacy', { dir });
  assert.equal(store.controls.Debug.attempts, 2);
  assert.deepEqual(store.screens, {});
  assert.deepEqual(store.anchors, {});
  assert.deepEqual(store.beats, {});
  assert.deepEqual(store.flows, {});
  assert.deepEqual(store.samples, {});
  assert.deepEqual(store.phrases, {});
  assert.deepEqual(store.claims, {});
});

test('every section survives a round trip', () => {
  const store = {
    app: 'wide',
    controls: { Run: { attempts: 1 } },
    screens: { Home: { signature: 'sig', headings: ['Welcome'] } },
    anchors: { Run: { chose: { selector: '#run', strategy: 'id' } } },
    beats: { 'b1': { failures: 1, lastError: 'gone' } },
    flows: { 'Home→Run': { screens: ['Home', 'Run'], seen: 2 } },
    samples: { 'type:#ed': { kind: 'type', selector: '#ed', text: 'def main():', seen: 1 } },
    phrases: {
      'everything lives under projects': {
        text: 'Everything lives under Projects',
        kind: 'narration',
        uses: 1,
        lastUsed: '2026-09-10',
      },
    },
    claims: {
      'deploy starts a swarm': {
        text: 'Deploy starts a swarm',
        source: 'help',
        uses: 1,
        lastUsed: '2026-09-10',
      },
    },
    capabilities: { 'g|launch|swarm': { verb: 'launch', noun: 'swarm', seen: 1 } },
    attempts: { '∅': { graphKey: '∅', score: 0, locked: false, seen: 1 } },
  };
  saveLearned(store, { dir });
  const back = loadLearned('wide', { dir });
  for (const section of SECTIONS) assert.deepEqual(back[section], store[section]);
});

test('a tour section that is not an object is replaced rather than trusted', () => {
  // Hand-editable is the point of this file, and a hand-edit can produce an
  // array or a string where a map belongs. Every reader indexes these by key.
  // Tour UI sections stay soft: wiping a bad controls array is better than
  // refusing every future press. Dialogue sections fail loudly (below).
  writeFileSync(join(dir, 'odd.json'),
    JSON.stringify({ app: 'odd', controls: [], screens: 'no', anchors: null }));
  const store = loadLearned('odd', { dir });
  assert.deepEqual(store.controls, {});
  assert.deepEqual(store.screens, {});
  assert.deepEqual(store.phrases, {});
  assert.deepEqual(store.claims, {});
});

test('corrupt phrases refuse by path rather than silent wipe', () => {
  // Dialogue memory is script text the user may have curated. mapOr → {} would
  // look like a successful load while discarding every remembered line.
  writeFileSync(join(dir, 'bad-phrases.json'),
    JSON.stringify({ app: 'bad-phrases', phrases: ['a line'] }));
  assert.throws(() => loadLearned('bad-phrases', { dir }), /bad-phrases\.json.*phrases/);
});

test('a phrase entry without text refuses with the key to fix', () => {
  writeFileSync(join(dir, 'bad-entry.json'),
    JSON.stringify({
      app: 'bad-entry',
      phrases: { 'some key': { kind: 'narration', uses: 1 } },
    }));
  assert.throws(() => loadLearned('bad-entry', { dir }), /bad-entry\.json.*phrases/);
});

test('corrupt claims refuse the same way', () => {
  writeFileSync(join(dir, 'bad-claims.json'),
    JSON.stringify({ app: 'bad-claims', claims: 'nope' }));
  assert.throws(() => loadLearned('bad-claims', { dir }), /bad-claims\.json.*claims/);
});

test('corrupt attempts refuse rather than wipe a locked graph', () => {
  writeFileSync(join(dir, 'bad-attempts.json'),
    JSON.stringify({ app: 'bad-attempts', attempts: [] }));
  assert.throws(() => loadLearned('bad-attempts', { dir }), /bad-attempts\.json.*attempts/);
});

test('an attempt without graphKey refuses with the key to fix', () => {
  writeFileSync(join(dir, 'bad-att-entry.json'),
    JSON.stringify({
      app: 'bad-att-entry',
      attempts: { x: { score: 1 } },
    }));
  assert.throws(() => loadLearned('bad-att-entry', { dir }), /bad-att-entry\.json.*attempts/);
});

test('patterns doc keeps dialogueStock when control patterns are rewritten', () => {
  savePatternsDoc({
    patterns: [{ shape: 'debug…', outcome: 'trap', apps: ['a', 'b'] }],
    dialogueStock: [{ stem: 'powerful way to', apps: 3, uses: 12 }],
  }, { dir });
  // Tour cycle still saves an array from derivePatterns — must not erase stems.
  savePatterns([{ shape: 'save as…', outcome: 'trap', apps: ['a', 'b'] }], { dir });
  const doc = loadPatternsDoc({ dir });
  assert.equal(doc.patterns[0].shape, 'save as…');
  assert.equal(doc.dialogueStock[0].stem, 'powerful way to');
  assert.deepEqual(loadPatterns({ dir }), doc.patterns);
});

test('legacy patterns array still loads as control patterns', () => {
  writeFileSync(join(dir, '_patterns.json'),
    JSON.stringify([{ shape: 'open…', outcome: 'trap', apps: ['x', 'y'] }]));
  assert.deepEqual(loadPatterns({ dir })[0].shape, 'open…');
  assert.deepEqual(loadPatternsDoc({ dir }).dialogueStock, []);
});

test('forgetting an app deletes its store and keeps a .bak', () => {
  saveLearned({ app: 'wipe-me', controls: { Debug: { attempts: 2 } } }, { dir });
  const path = join(dir, 'wipe-me.json');
  assert.equal(forgetLearned('wipe-me', { dir }), path);
  assert.equal(existsSync(path), false, 'the live store is gone');
  const bak = JSON.parse(readFileSync(`${path}${BACKUP_SUFFIX}`, 'utf8'));
  assert.ok(bak.controls.Debug, 'the undo holds what was forgotten');
  assert.deepEqual(loadLearned('wipe-me', { dir }).controls, {},
    'a later recall starts empty');
});

test('forgetting an app cofisample never toured is a no-op, not an error', () => {
  assert.equal(forgetLearned('never-toured', { dir }), null);
});

test('forgetting one app does not touch another', () => {
  saveLearned({ app: 'keep', controls: { Run: { attempts: 1 } } }, { dir });
  saveLearned({ app: 'drop', controls: { Debug: { attempts: 1 } } }, { dir });
  forgetLearned('drop', { dir });
  assert.ok(loadLearned('keep', { dir }).controls.Run);
  assert.deepEqual(loadLearned('drop', { dir }).controls, {});
});

test('a profile name that is a path cannot delete files outside the store', () => {
  assert.throws(() => forgetLearned('../escape', { dir }), /name/i);
});

test('saving a store that predates a section does not write undefined', () => {
  saveLearned({ app: 'partial', controls: { A: {} } }, { dir });
  const raw = JSON.parse(readFileSync(join(dir, 'partial.json'), 'utf8'));
  for (const section of SECTIONS) assert.deepEqual(raw[section] ?? {}, raw[section] || {});
  assert.ok(!JSON.stringify(raw).includes('null'), 'no null sections written');
});

/**
 * The name is refused, not sanitised — quietly rewriting an input hides that
 * the caller asked for something wrong. But refusing without saying what WOULD
 * work leaves the caller guessing at a rule they cannot see, and house style
 * here is that an error names the fix.
 */
test('a name that is not a filename says which name to use instead', () => {
  assert.throws(() => loadLearned('grok movies', { dir }), /try "grok-movies"/);
  assert.throws(() => saveLearned({ app: 'My App v2' }, { dir }), /try "My-App-v2"/);
});

test('a leading dot is a dotfile, and the suggestion drops it', () => {
  // The dot is why this is refused at all: `.bashrc` under a directory join is
  // a path away from a file in the user's home that cofisample did not write.
  assert.throws(() => loadLearned('.bashrc', { dir }), /try "bashrc"/);
});

test('a name with nothing usable left in it suggests nothing', () => {
  assert.throws(() => loadLearned('!!!', { dir }), (err) => {
    assert.match(err.message, /letters, digits/);
    assert.doesNotMatch(err.message, /try ""/);
    return true;
  });
});
