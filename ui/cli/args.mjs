// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Command-line parsing, with PER-COMMAND flag validation.
 *
 * The rule this file exists to enforce: a flag that will not be honoured is an
 * error, never a no-op. Validation is per command rather than global because a
 * flag valid somewhere can still be meaningless here — `capture --out DIR`
 * silently ignoring `--out` (which belongs to `login`) once wrote a test
 * recording into a live work directory and destroyed a finished take.
 *
 * What each flag is lives in ui/cli/flags.mjs; this file only enforces it.
 */

import {
  COMMANDS, flagsOf, isBooleanFlagName, commandsAccepting,
} from './flags.mjs';
import { parseAppUrl } from '../../data/app-url.mjs';

/** Levenshtein, for "did you mean" on a mistyped flag. */
function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(
        d[i - 1][j] + 1, d[i][j - 1] + 1,
        d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return d[a.length][b.length];
}

/**
 * Pass 1: split argv into the command and a list of {name, value} tokens.
 *
 * Separate from validation because the command can appear AFTER a flag
 * (`cofisample --profile DIR capture`), so nothing can be checked against a
 * command's spec until the whole line has been walked. The single-pass version
 * of this took "DIR" for the command and then skipped validation entirely.
 */
function tokenize(argv) {
  const tokens = [];
  let command;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];

    if (a === '--') throw new Error('bare -- means nothing to cofisample');

    if (a.startsWith('--')) {
      // Split on the FIRST = only: --url=http://x/?a=b keeps its query string.
      const eq = a.indexOf('=');
      const name = eq === -1 ? a.slice(2) : a.slice(2, eq);
      const inline = eq === -1 ? null : a.slice(eq + 1);
      if (isBooleanFlagName(name)) {
        tokens.push({ name, value: null, inline });
        continue;
      }
      // A value may start with a single '-' (so --offset -1.5 works) but not
      // '--', which is always the next flag and never this one's value.
      let value = inline;
      if (value === null) {
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          value = next;
          i++;   // consumed — must not be mistaken for the command
        }
      }
      tokens.push({ name, value, inline });
      continue;
    }

    if (a.startsWith('-') && a.length > 1) {
      // -h is the one short flag, because the bash wrapper accepts it. Anything
      // else single-dash is rejected rather than silently dropped.
      if (a === '-h') { tokens.push({ name: 'help', value: null, inline: null }); continue; }
      throw new Error(`unknown option "${a}" (cofisample flags are spelled --like-this)`);
    }

    if (command === undefined) command = a;
  }

  return { command, tokens };
}

/** The unknown-flag message: name the command, and where the flag does belong. */
function unknownFlag(name, command, known) {
  const near = Object.keys(known)
    .map((f) => ({ f, d: editDistance(name, f) }))
    .filter((x) => x.d <= 3)
    .sort((x, y) => x.d - y.d)[0];
  const elsewhere = commandsAccepting(name).filter((c) => c !== command);
  return new Error(
    `--${name} is not a flag of "${command}"`
    + (near ? `. Did you mean --${near.f}?` : '')
    + (elsewhere.length ? ` (--${name} belongs to: ${elsewhere.join(', ')})` : '')
    + `\n  ${command} accepts: ${Object.keys(known).sort().map((f) => `--${f}`).join(' ')}`);
}

export function parseArgs(argv) {
  const { command, tokens } = tokenize(argv.slice(2));
  // An unknown COMMAND is reported by main(), so an unrecognised one accepts
  // anything here rather than complaining twice.
  const known = command ? flagsOf(command) : null;
  const flags = {};

  for (const { name, value, inline } of tokens) {
    if (known && !known[name]) throw unknownFlag(name, command, known);

    const spec = known?.[name];
    if (spec?.type === 'boolean' || (!known && isBooleanFlagName(name))) {
      if (inline !== null) throw new Error(`--${name} takes no value (got "${inline}")`);
      flags[name] = true;
      continue;
    }
    // A value flag with nothing after it would silently become undefined.
    if (value === null || value === undefined) throw new Error(`--${name} needs a value`);
    if (spec?.type === 'number' && !Number.isFinite(Number(value))) {
      throw new Error(`--${name} must be a number (got "${value}")`);
    }
    // A URL is checked and normalised HERE rather than in each command, so
    // every command that opens a page rejects the same values for the same
    // reasons. Chromium's own complaint arrives too late to name the fix.
    if (spec?.type === 'url') {
      try {
        flags[name] = parseAppUrl(value);
      } catch (err) { throw new Error(`--${name} ${err.message}`); }
      continue;
    }
    flags[name] = value;
  }

  // Required flags are declared, not hand-checked in each command's branch, so
  // a new required flag cannot be forgotten in one code path.
  if (known && !flags.help) {
    for (const [name, spec] of Object.entries(COMMANDS[command].flags || {})) {
      if (spec.required && flags[name] === undefined) {
        throw new Error(`${command} needs --${name}${spec.arg ? ` ${spec.arg}` : ''} — ${spec.doc}`);
      }
    }
  }

  return { command, flags };
}
