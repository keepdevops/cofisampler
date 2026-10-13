// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What a profile may be called.
 *
 * A profile name is not decoration: it becomes a directory under `profiles/`
 * and a filename under `~/.cofisample/learned/`. So it is checked as a filename,
 * and REFUSED rather than sanitised — for the reason server-run.mjs gives about
 * its own allowlist: quietly rewriting an input to something safe hides that
 * the caller asked for something wrong, and this caller is a path away from
 * writing over a dotfile in the user's home directory.
 *
 * One owner, two importers. The rule used to live only in learned-store.mjs,
 * where it fired last — after `/api/connect` had already scaffolded
 * `profiles/grok movies/`, because a space is perfectly legal in a directory
 * name. That left a profile that could never build, and the only symptom was a
 * tour failing on its first `recall()`.
 */

/**
 * The nearest name that WOULD work, or '' when nothing usable is left.
 *
 * Refusing without saying what would work leaves the caller guessing at a rule
 * they cannot see. This is a suggestion for the error message — never a value
 * anything gets to use behind the caller's back.
 */
export function suggestProfileName(name) {
  return String(name ?? '')
    .replace(/[^\w.-]+/g, '-')
    // A leading dot is the reason the rule exists; a trailing one is a filename
    // that reads as an extension that never arrived.
    .replace(/^[.\-]+|[.\-]+$/g, '');
}

/** True when this name can be a directory and a store file as typed. */
export function isProfileName(name) {
  const n = String(name ?? '');
  return n !== '' && /^[\w.-]+$/.test(n) && !n.startsWith('.');
}

/**
 * Throw unless the name can be both, naming the fix.
 *
 * @param name   what the operator typed or a scaffold derived
 * @param where  the layer refusing it, so the message reads like its own error
 */
export function checkProfileName(name, where = 'profile') {
  if (isProfileName(name)) return String(name);
  const near = suggestProfileName(name);
  throw new Error(
    `${where}: "${String(name ?? '')}" is not a usable profile name for a store file — `
    + 'letters, digits, dot, dash and underscore only'
    + (near ? `; try "${near}"` : ''));
}
