// @ts-check
/**
 * Which lines in beats.json a writer produced — so a rewrite never eats one a
 * person typed.
 *
 * Captions are the part of a profile people hand-edit most. `script` keeps a
 * .bak, which is an undo, not a guard: a rewrite from the take that replaced an
 * afternoon of edits would still ship if nobody diffed it. So every writer
 * records a short hash of what it wrote, and a later rewrite may only replace
 * a line that still hashes to that. Anything else is a person's.
 *
 * Beside the profile, not in ~/.cofisample: hand edits belong to the profile
 * FILE, and a profile cloned to another machine must keep its protection.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const GENERATED_FILE = 'dialogue.generated.json';
export const GUARDED = ['caption', 'narration', 'chapter'];

/**
 * JSON-encoded first, so `false` (a deliberately silent beat) ≠ "false".
 * @param {string|false} value
 */
export function hashLine(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 12);
}

/** @param {any} raw @param {string} path */
function validate(raw, path) {
  const fix = `— delete ${path} and pass --overwrite to take ownership of every line`;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path} is not an object ${fix}`);
  }
  for (const [id, fields] of Object.entries(raw)) {
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
      throw new Error(`${path}: ${id} is not an object ${fix}`);
    }
    for (const [f, h] of Object.entries(fields)) {
      if (!GUARDED.includes(f) || typeof h !== 'string') {
        throw new Error(`${path}: ${id}.${f} is not a hash of a guarded field ${fix}`);
      }
    }
  }
  return raw;
}

/**
 * @param {string} dir
 * @returns the map, or null when there is none — which callers read as "every
 *          line is a person's". A corrupt file THROWS: falling back to "all
 *          generated" would overwrite the very edits this exists to protect.
 */
export function loadGenerated(dir) {
  const path = join(dir, GENERATED_FILE);
  if (!existsSync(path)) return null;
  let raw;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new Error(`${path} is not valid JSON (${/** @type {Error} */ (err).message}) — delete ${path} `
      + 'and pass --overwrite to take ownership of every line');
  }
  return validate(raw, path);
}

/** @param {string} dir @param {object} map */
export function saveGenerated(dir, map) {
  writeFileSync(join(dir, GENERATED_FILE), `${JSON.stringify(map, null, 2)}\n`);
}

/** Every line of a freshly planned profile is a writer's. @param {any[]} beats */
export function markAllGenerated(beats = []) {
  /** @type {Record<string, any>} */
  const out = {};
  for (const b of beats) {
    /** @type {Record<string, string>} */
    const fields = {};
    for (const f of GUARDED) if (b[f] !== undefined) fields[f] = hashLine(b[f]);
    if (Object.keys(fields).length) out[b.id] = fields;
  }
  return out;
}

/**
 * After a writer's lines are saved: hash what it changed, keep the rest.
 * @param {Record<string, any>} prev @param {any[]} before @param {any[]} after
 */
export function recordGenerated(prev = {}, before = [], after = []) {
  const was = new Map(before.map((b) => [b.id, b]));
  const out = structuredClone(prev);
  for (const b of after) {
    for (const f of GUARDED) {
      if (b[f] === undefined || b[f] === was.get(b.id)?.[f]) continue;
      out[b.id] = { ...(out[b.id] || {}), [f]: hashLine(b[f]) };
    }
  }
  return out;
}

/**
 * Put back every field a person owns.
 *
 * A field is free when it was absent before (nothing human is lost), when the
 * operator said --overwrite / --overwrite-beats, or when it still hashes to
 * what a writer last wrote. Everything else is restored and reported.
 *
 * @param {any[]} before @param {any[]} after @param {Record<string, any>|null} generated
 * @param {{ overwrite?: boolean, overwriteBeats?: string[] }} [opts]
 */
export function keepHandEdits(before, after, generated, opts = {}) {
  const was = new Map(before.map((b) => [b.id, b]));
  const allowed = new Set(opts.overwriteBeats || []);
  /** @type {string[]} */
  const kept = [];
  const beats = after.map((b) => {
    const prior = was.get(b.id);
    if (!prior || opts.overwrite || allowed.has(b.id)) return b;
    const next = { ...b };
    for (const f of GUARDED) {
      if (next[f] === prior[f] || prior[f] === undefined) continue;
      if (generated?.[b.id]?.[f] === hashLine(prior[f])) continue;
      next[f] = prior[f];
      kept.push(`${b.id} ${f}`);
    }
    return next;
  });
  return { beats, kept };
}
