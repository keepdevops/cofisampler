/**
 * Where what cofisample learned is kept.
 *
 *   ~/.cofisample/learned/<profile>.json   per app
 *   ~/.cofisample/learned/_patterns.json   derived, never hand-written
 *
 * Beside registry.json, so it follows the user rather than the checkout. Plain
 * JSON and hand-editable on purpose: this file decides which controls are
 * pressed on every future run, so when cofisample learns something wrong the fix
 * has to be visible and one line long.
 *
 * All the judgement lives in learned.mjs. This module only reads and writes.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { REGISTRY_DIR } from './registry.mjs';

export const LEARNED_DIR = join(REGISTRY_DIR, 'learned');

/**
 * What a store holds, as a list so reading and writing cannot disagree.
 *
 *   controls  a label → was pressing it ok, inert, blocked, unrecoverable
 *   screens   a screen name → what it is called, what it says, how it was reached
 *   anchors   a label → which selector was chosen for it, and which have rotted
 *   beats     a beat id → how often it failed, and what a repair re-anchored it to
 *   flows     a screen sequence → how often a full tour followed it successfully
 *   samples   a field → what it actually held, so the next tour types that
 *
 * Sections are added here and nowhere else. A section missing from a file on
 * disk reads as empty rather than as an error: the store follows the user
 * rather than the checkout, so every upgrade meets files written before it.
 */
export const SECTIONS = ['controls', 'screens', 'anchors', 'beats', 'flows', 'samples'];

/** A map, or an empty one. Hand-edits produce arrays and strings; readers index by key. */
const mapOr = (value) => (
  value && typeof value === 'object' && !Array.isArray(value) ? value : {}
);

/** A store with every section present, so no caller has to guard for absence. */
export const emptyLearned = (app) => (
  { app, ...Object.fromEntries(SECTIONS.map((s) => [s, {}])) }
);
export const BACKUP_SUFFIX = '.bak';
export const PATTERNS_FILE = '_patterns.json';

/**
 * A profile name becomes a filename, and it arrives from --name/--profile.
 *
 * Refused rather than sanitised, for the reason server-run.mjs gives about its
 * own allowlist: quietly rewriting an input to something safe hides that the
 * caller asked for something wrong, and the caller here is a path away from
 * writing over a dotfile in the user's home directory.
 */
function fileFor(app, dir) {
  const name = String(app ?? '');
  if (!name || !/^[\w.-]+$/.test(name) || name.startsWith('.')) {
    throw new Error(
      `learned: "${name}" is not a usable profile name for a store file — `
      + 'letters, digits, dot, dash and underscore only');
  }
  return join(dir, `${name}.json`);
}

/** Read one app's store, tolerating absence but never corruption. */
export function loadLearned(app, opts = {}) {
  const dir = opts.dir || LEARNED_DIR;
  const path = fileFor(app, dir);
  if (!existsSync(path)) return emptyLearned(app);

  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    // Loud, not silent-reset. Starting from empty would discard every trap
    // cofisample has learned about this app, and the only symptom would be a tour
    // walking back into one — which reads as cofisample having got worse.
    throw new Error(
      `learned: ${path} is not valid JSON — ${err.message}. Fix or delete it.`);
  }
  return { app, ...Object.fromEntries(SECTIONS.map((s) => [s, mapOr(parsed?.[s])])) };
}

/** Every app's store. Excludes the derived patterns file. */
export function loadAllLearned(opts = {}) {
  const dir = opts.dir || LEARNED_DIR;
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json') && f !== PATTERNS_FILE && !f.endsWith(BACKUP_SUFFIX))
    .map((f) => loadLearned(f.replace(/\.json$/, ''), { dir }));
}

/** Write one app's store, keeping the previous one as a .bak. */
export function saveLearned(store, opts = {}) {
  const dir = opts.dir || LEARNED_DIR;
  const path = fileFor(store?.app, dir);
  mkdirSync(dir, { recursive: true });
  // Before the overwrite, so an interrupted save leaves the original
  // recoverable rather than a truncated file and no copy of it.
  if (existsSync(path)) copyFileSync(path, `${path}${BACKUP_SUFFIX}`);
  const out = { app: store.app, ...Object.fromEntries(SECTIONS.map((s) => [s, mapOr(store?.[s])])) };
  writeFileSync(path, `${JSON.stringify(out, null, 2)}\n`);
  return path;
}

/**
 * Delete one app's store so the next walk starts empty.
 *
 * Keeps a .bak, the same way save does: forgetting a wrong lesson must be
 * undoable, and "start over" is not the same as "destroy the evidence".
 * Absence is a no-op — there is nothing to forget.
 *
 * Does not touch `_patterns.json`. Callers that own the cycle (`forget` in
 * learned-cycle.mjs) rebuild that from whatever stores remain.
 */
export function forgetLearned(app, opts = {}) {
  const dir = opts.dir || LEARNED_DIR;
  const path = fileFor(app, dir);
  if (!existsSync(path)) return null;
  copyFileSync(path, `${path}${BACKUP_SUFFIX}`);
  rmSync(path);
  return path;
}

/** Write the derived patterns. Deleting the result costs nothing. */
export function savePatterns(patterns, opts = {}) {
  const dir = opts.dir || LEARNED_DIR;
  mkdirSync(dir, { recursive: true });
  const path = join(dir, PATTERNS_FILE);
  writeFileSync(path, `${JSON.stringify(patterns, null, 2)}\n`);
  return path;
}

/** Read the derived patterns, tolerating both absence and corruption. */
export function loadPatterns(opts = {}) {
  const dir = opts.dir || LEARNED_DIR;
  const path = join(dir, PATTERNS_FILE);
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    // Unlike a per-app store, nothing is lost: patterns are derived from the
    // per-app files and are rebuilt on the next save. Refusing to start over a
    // file cofisample wrote itself and can regenerate would be theatre.
    return [];
  }
}
