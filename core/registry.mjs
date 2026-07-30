/**
 * The registry of applications herocap knows about.
 *
 * A profile is self-contained, so the registry is pure convenience: it is what
 * lets `herocap ui` show a list of your apps instead of asking for a path every
 * time. Nothing in the pipeline depends on it — an unregistered profile passed
 * with --profile works exactly the same.
 *
 * Stored at ~/.herocap/registry.json so it follows the user, not the checkout.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, basename } from 'node:path';

export const REGISTRY_DIR = join(homedir(), '.herocap');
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
  writeFileSync(REGISTRY_PATH, `${JSON.stringify(reg, null, 2)}\n`);
}

/** Registered apps, each { name, dir, url }. `url` is read live from the beats. */
export function listApps() {
  const reg = loadRegistry();
  return reg.apps.map((a) => ({ ...a, url: appUrl(a.dir), exists: hasProfile(a.dir) }));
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

export function findApp(name) {
  return listApps().find((a) => a.name === name) || null;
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
    throw new Error(`registry: ${abs} has no profile.mjs — not a herocap profile`);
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
