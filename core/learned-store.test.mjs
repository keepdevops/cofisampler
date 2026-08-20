/**
 * The disk half of what cofisample learns.
 *
 * Small, but it is the file that decides whether a control is pressed on every
 * future run, so the tests are about what it will NOT do: start from empty when
 * the file is unreadable, and overwrite without leaving an undo.
 *
 *   node --test core/learned-store.test.mjs
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  loadLearned, saveLearned, loadAllLearned, forgetLearned, BACKUP_SUFFIX, SECTIONS,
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
  };
  saveLearned(store, { dir });
  const back = loadLearned('wide', { dir });
  for (const section of SECTIONS) assert.deepEqual(back[section], store[section]);
});

test('a section that is not an object is replaced rather than trusted', () => {
  // Hand-editable is the point of this file, and a hand-edit can produce an
  // array or a string where a map belongs. Every reader indexes these by key.
  writeFileSync(join(dir, 'odd.json'),
    JSON.stringify({ app: 'odd', controls: [], screens: 'no', anchors: null }));
  const store = loadLearned('odd', { dir });
  for (const section of SECTIONS) assert.deepEqual(store[section], {});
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
