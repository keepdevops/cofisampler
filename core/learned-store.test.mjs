/**
 * The disk half of what herocap learns.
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
import { loadLearned, saveLearned, loadAllLearned, BACKUP_SUFFIX } from './learned-store.mjs';

let dir;
before(() => { dir = mkdtempSync(join(tmpdir(), 'herocap-learned-')); });
after(() => rmSync(dir, { recursive: true, force: true }));

test('an app herocap has never toured starts empty rather than failing', () => {
  const store = loadLearned('never-seen', { dir });
  assert.equal(store.app, 'never-seen');
  assert.deepEqual(store.controls, {});
});

test('a corrupt store is refused by name, not silently reset', () => {
  // Starting from empty would silently discard every trap herocap has learned,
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
  const d2 = mkdtempSync(join(tmpdir(), 'herocap-learned2-'));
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
