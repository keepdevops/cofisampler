// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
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
import { checkProfileName } from './profile-name.mjs';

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
 *   phrases   normalised text → caption/narration lines already spoken
 *   claims    normalised text → factual assertions grounded in evidence
 *   capabilities  where|verb|object → what a control was seen to do (data/capability.mjs)
 *
 *   attempts     graphKey → scored path-beam candidate (compute/explore/path-attempt.mjs)
 *
 * Sections are added here and nowhere else. A section missing from a file on
 * disk reads as empty rather than as an error: the store follows the user
 * rather than the checkout, so every upgrade meets files written before it.
 *
 * Tour UI sections tolerate a hand-edit that put an array where a map belongs
 * (soft empty). Dialogue sections refuse loudly — silent wipe looks like a
 * successful load while discarding curated script memory.
 */
export const SECTIONS = [
  'controls', 'screens', 'anchors', 'beats', 'flows', 'samples', 'phrases', 'claims',
  'capabilities', 'attempts',
];

/** Sections whose corruption must throw rather than mapOr → {}. */
export const DIALOGUE_SECTIONS = ['phrases', 'claims'];
export const ATTEMPT_SECTION = 'attempts';

/** A map, or an empty one. Hand-edits produce arrays and strings; readers index by key. */
const mapOr = (value) => (
  value && typeof value === 'object' && !Array.isArray(value) ? value : {}
);

/**
 * Dialogue maps: absence → {}; wrong shape or entry without text → throw.
 *
 * @param value  raw JSON for the section
 * @param section  'phrases' | 'claims'
 * @param path  file path for the error message
 */
export function dialogueMapOr(value, section, path) {
  if (value == null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) {
    const kind = Array.isArray(value) ? 'an array' : typeof value;
    throw new Error(
      `learned: ${path} ${section} must be an object map keyed by normalised text, ` +
      `not ${kind}. Fix the section or delete it and re-run script/voiceover.`);
  }
  for (const [key, rec] of Object.entries(value)) {
    if (!rec || typeof rec !== 'object' || Array.isArray(rec) || typeof rec.text !== 'string') {
      throw new Error(
        `learned: ${path} ${section}["${key}"] needs a string "text" field. ` +
        `Fix or delete that entry.`);
    }
  }
  return value;
}

/**
 * Path-beam attempts: absence → {}; wrong shape or entry without graphKey → throw.
 */
export function attemptMapOr(value, path) {
  if (value == null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) {
    const kind = Array.isArray(value) ? 'an array' : typeof value;
    throw new Error(
      `learned: ${path} attempts must be an object map keyed by graphKey, `
      + `not ${kind}. Fix the section or delete it and re-run agent.`);
  }
  for (const [key, rec] of Object.entries(value)) {
    if (!rec || typeof rec !== 'object' || Array.isArray(rec) || typeof rec.graphKey !== 'string') {
      throw new Error(
        `learned: ${path} attempts["${key}"] needs a string "graphKey" field. `
        + `Fix or delete that entry.`);
    }
  }
  return value;
}

/** A store with every section present, so no caller has to guard for absence. */
export const emptyLearned = (app) => (
  { app, ...Object.fromEntries(SECTIONS.map((s) => [s, {}])) }
);
export const BACKUP_SUFFIX = '.bak';
export const PATTERNS_FILE = '_patterns.json';

/**
 * A profile name becomes a filename, and it arrives from --name/--profile.
 *
 * The rule itself lives in profile-name.mjs, because the same name is also a
 * directory under `profiles/` and has to be refused where it is ACCEPTED — by
 * the time it reaches here, `/api/connect` has already made the directory.
 */
function fileFor(app, dir) {
  return join(dir, `${checkProfileName(app, 'learned')}.json`);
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
  return {
    app,
    ...Object.fromEntries(SECTIONS.map((s) => [
      s,
      DIALOGUE_SECTIONS.includes(s)
        ? dialogueMapOr(parsed?.[s], s, path)
        : s === ATTEMPT_SECTION
          ? attemptMapOr(parsed?.[s], path)
          : mapOr(parsed?.[s]),
    ])),
  };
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

/**
 * Full patterns document: control patterns + dialogue stock stems.
 *
 * Legacy on-disk shape is a bare array (control patterns only). New shape is
 * `{ patterns, dialogueStock }`. Absence and unreadable JSON → empty doc
 * (regenerable). A readable file that is neither array nor object throws —
 * that is corruption of a different kind than a missing file.
 */
export function loadPatternsDoc(opts = {}) {
  const dir = opts.dir || LEARNED_DIR;
  const path = join(dir, PATTERNS_FILE);
  if (!existsSync(path)) return { patterns: [], dialogueStock: [] };
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    // Unlike a per-app store, nothing is lost: patterns are derived from the
    // per-app files and are rebuilt on the next save.
    return { patterns: [], dialogueStock: [] };
  }
  if (Array.isArray(parsed)) return { patterns: parsed, dialogueStock: [] };
  if (parsed && typeof parsed === 'object') {
    const patterns = Array.isArray(parsed.patterns) ? parsed.patterns : [];
    const dialogueStock = Array.isArray(parsed.dialogueStock) ? parsed.dialogueStock : [];
    return { patterns, dialogueStock };
  }
  throw new Error(
    `learned: ${path} must be a JSON array or { patterns, dialogueStock }. ` +
    `Fix or delete it — patterns regenerate on the next tour save.`);
}

/** Write the full patterns document. */
export function savePatternsDoc(doc, opts = {}) {
  const dir = opts.dir || LEARNED_DIR;
  mkdirSync(dir, { recursive: true });
  const path = join(dir, PATTERNS_FILE);
  const out = {
    patterns: Array.isArray(doc?.patterns) ? doc.patterns : [],
    dialogueStock: Array.isArray(doc?.dialogueStock) ? doc.dialogueStock : [],
  };
  writeFileSync(path, `${JSON.stringify(out, null, 2)}\n`);
  return path;
}

/**
 * Write control patterns. Preserves existing dialogueStock so the tour cycle
 * that still passes an array does not erase narration stems.
 */
export function savePatterns(patterns, opts = {}) {
  if (patterns && typeof patterns === 'object' && !Array.isArray(patterns)
      && ('patterns' in patterns || 'dialogueStock' in patterns)) {
    return savePatternsDoc(patterns, opts);
  }
  const prior = loadPatternsDoc(opts);
  return savePatternsDoc({
    patterns: Array.isArray(patterns) ? patterns : [],
    dialogueStock: prior.dialogueStock,
  }, opts);
}

/** Control patterns only — backward-compatible with derivePatterns callers. */
export function loadPatterns(opts = {}) {
  return loadPatternsDoc(opts).patterns;
}
