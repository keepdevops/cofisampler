/**
 * Where what herocap learned is kept.
 *
 *   ~/.herocap/learned/<profile>.json   per app
 *   ~/.herocap/learned/_patterns.json   derived, never hand-written
 *
 * Beside registry.json, so it follows the user rather than the checkout. Plain
 * JSON and hand-editable on purpose: this file decides which controls are
 * pressed on every future run, so when herocap learns something wrong the fix
 * has to be visible and one line long.
 *
 * All the judgement lives in learned.mjs. This module only reads and writes.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { REGISTRY_DIR } from './registry.mjs';

export const LEARNED_DIR = join(REGISTRY_DIR, 'learned');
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
  if (!existsSync(path)) return { app, controls: {} };

  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    // Loud, not silent-reset. Starting from empty would discard every trap
    // herocap has learned about this app, and the only symptom would be a tour
    // walking back into one — which reads as herocap having got worse.
    throw new Error(
      `learned: ${path} is not valid JSON — ${err.message}. Fix or delete it.`);
  }
  return { app, controls: parsed?.controls && typeof parsed.controls === 'object' ? parsed.controls : {} };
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
  writeFileSync(path, `${JSON.stringify({ app: store.app, controls: store.controls || {} }, null, 2)}\n`);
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
    // file herocap wrote itself and can regenerate would be theatre.
    return [];
  }
}
