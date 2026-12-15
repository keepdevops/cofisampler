// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The registry of applications cofisample knows about.
 *
 * A profile is self-contained, so the registry is pure convenience: it is what
 * lets `cofisample ui` show a list of your apps instead of asking for a path every
 * time. Nothing in the pipeline depends on it — an unregistered profile passed
 * with --profile works exactly the same.
 *
 * Stored at ~/.cofisample/registry.json so it follows the user, not the checkout.
 * The picker also lists `<root>/profiles/*` that have a profile.mjs, so a
 * newly connected app is selectable even if it has not been registered yet.
 */

import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, basename } from 'node:path';

export const REGISTRY_DIR = join(homedir(), '.cofisample');
export const REGISTRY_PATH = join(REGISTRY_DIR, 'registry.json');

/** Read the registry, tolerating absence but not corruption. */
export function loadRegistry() {
  if (!existsSync(REGISTRY_PATH)) return { apps: [] };
  let raw;
  try {
    raw = readFileSync(REGISTRY_PATH, 'utf8');
  } catch (err) {
    throw new Error(`registry: cannot read ${REGISTRY_PATH} — ${err.message}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    // Loud, not silent-reset: silently discarding the user's list of apps
    // because of a stray comma would be worse than refusing.
    throw new Error(
      `registry: ${REGISTRY_PATH} is not valid JSON — ${err.message}. ` +
      'Fix or delete it.');
  }
  if (!Array.isArray(parsed.apps)) parsed.apps = [];
  return parsed;
}

function save(reg) {
  mkdirSync(REGISTRY_DIR, { recursive: true });
  // Written beside, then renamed over: a reader (the web UI's app picker) must
  // never see half a file, and "not valid JSON" would empty the picker. This
  // stops torn reads only; two writers can still overwrite each other's entry.
  const tmp = `${REGISTRY_PATH}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(reg, null, 2)}\n`);
  renameSync(tmp, REGISTRY_PATH);
}

/**
 * Profiles sitting in `<root>/profiles/`, whether or not the registry has them.
 *
 * Connecting writes a profile there and then registers it. If the registry
 * write fails, or the profile was copied in by hand, the picker still has to
 * offer it — otherwise a newly connected app cannot be the one that is videoed.
 */
export function discoverProfiles(root) {
  if (!root) return [];
  const base = join(root, 'profiles');
  if (!existsSync(base)) return [];
  const out = [];
  for (const ent of readdirSync(base, { withFileTypes: true })) {
    // A symlink to a profile directory is a profile. `isDirectory()` is false
    // for those on some systems, and skipping them hid a connected app whose
    // folder was linked rather than copied.
    if (!ent.isDirectory() && !ent.isSymbolicLink()) continue;
    const dir = resolve(base, ent.name);
    if (!hasProfile(dir)) continue;
    out.push({
      name: readProfileName(dir) || ent.name,
      dir,
      url: appUrl(dir),
      exists: true,
    });
  }
  return out;
}

/**
 * Registered entries win on name and on directory. Discovered ones fill the
 * gaps, so connecting a new app adds a row without dropping the ones already
 * in the picker.
 */
export function mergeAppLists(registered, discovered) {
  const byDir = new Set((registered || []).map((a) => resolve(a.dir)));
  const byName = new Set((registered || []).map((a) => a.name));
  const extra = (discovered || []).filter((a) => (
    !byDir.has(resolve(a.dir)) && !byName.has(a.name)
  ));
  return [...registered, ...extra].sort((a, b) => a.name.localeCompare(b.name));
}

/** Registered apps, each { name, dir, url }. `url` is read live from the beats. */
export function listApps(opts = {}) {
  const reg = loadRegistry();
  const registered = reg.apps.map((a) => ({ ...a, url: appUrl(a.dir), exists: hasProfile(a.dir) }));
  if (!opts.root) return registered;
  return mergeAppLists(registered, discoverProfiles(opts.root));
}

function hasProfile(dir) {
  return !!dir && existsSync(join(dir, 'profile.mjs'));
}

/** The app's URL, read from its beats.json rather than cached — beats can change. */
function appUrl(dir) {
  try {
    const p = readFileSync(join(dir, 'profile.mjs'), 'utf8');
    const m = /beats:\s*['"]([^'"]+)['"]/.exec(p);
    const beatsPath = resolve(dir, m ? m[1] : './beats.json');
    const beats = JSON.parse(readFileSync(beatsPath, 'utf8'));
    return beats.video?.url || null;
  } catch {
    return null;
  }
}

/**
 * Register a profile directory. Re-registering the same name updates its path
 * rather than creating a duplicate.
 *
 * @returns the stored entry
 */
export function addApp(dir, name = null) {
  const abs = resolve(dir);
  if (!hasProfile(abs)) {
    throw new Error(`registry: ${abs} has no profile.mjs — not a cofisample profile`);
  }
  const finalName = name || readProfileName(abs) || basename(abs);
  const reg = loadRegistry();
  const existing = reg.apps.findIndex((a) => a.name === finalName);
  const entry = { name: finalName, dir: abs };
  if (existing >= 0) reg.apps[existing] = entry;
  else reg.apps.push(entry);
  reg.apps.sort((a, b) => a.name.localeCompare(b.name));
  save(reg);
  return entry;
}

export function removeApp(name) {
  const reg = loadRegistry();
  const before = reg.apps.length;
  reg.apps = reg.apps.filter((a) => a.name !== name);
  if (reg.apps.length === before) throw new Error(`registry: no app named "${name}"`);
  save(reg);
  return true;
}

/** The `name:` field from a profile, so registration matches what the app calls itself. */
function readProfileName(dir) {
  try {
    const src = readFileSync(join(dir, 'profile.mjs'), 'utf8');
    const m = /name:\s*['"]([^'"]+)['"]/.exec(src);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

/** Prune entries whose directory has gone away. Returns the removed names. */
export function pruneApps() {
  const reg = loadRegistry();
  const gone = reg.apps.filter((a) => !hasProfile(a.dir)).map((a) => a.name);
  if (gone.length > 0) {
    reg.apps = reg.apps.filter((a) => hasProfile(a.dir));
    save(reg);
  }
  return gone;
}

export { dirname };
