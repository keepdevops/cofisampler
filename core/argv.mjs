import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * One command-template tokeniser.
 *
 * Three places take a command from configuration and must spawn it as an argv
 * array rather than through a shell — the local TTS engine, the local ASR
 * engine, and a profile's `serve` block. Text from a caption, a transcript or a
 * profile is arbitrary author input, and interpolating it into a command line
 * is how a caption containing a semicolon becomes a second command.
 *
 * Tokenising happens BEFORE placeholders are substituted, so a {text} holding
 * spaces stays one argument instead of splitting into several.
 */

/**
 * Is this the name of something we can actually run?
 *
 * A path (absolute or relative) is checked on disk; a bare name is looked up on
 * PATH. Both engines and a profile's `serve` block ask the same question, and
 * answering it two different ways is how one of them reports a working tool as
 * missing.
 */
export function onPath(bin) {
  if (!bin) return false;
  if (bin.startsWith('/') || bin.startsWith('.') || bin.startsWith('~')) return existsSync(untilde(bin));
  return spawnSync('which', [bin], { stdio: 'ignore' }).status === 0;
}

/** `~/x` → `$HOME/x`. Only a LEADING tilde, which is the only one a shell expands. */
export function untilde(p) {
  return typeof p === 'string' && p.startsWith('~/') ? join(homedir(), p.slice(2)) : p;
}

/**
 * Split a command template into argv tokens, honouring quotes.
 *
 * @param who names the setting in the error, so an unbalanced quote points at
 *        the field that holds it rather than at this file.
 */
export function tokenize(template, who = 'command') {
  const tokens = [];
  let cur = '';
  let quote = null;
  let started = false;
  for (const ch of String(template)) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; started = true; continue; }
    if (/\s/.test(ch)) {
      if (started || cur) tokens.push(cur);
      cur = '';
      started = false;
      continue;
    }
    cur += ch;
    started = true;
  }
  if (quote) throw new Error(`${who}: unbalanced ${quote} in command template`);
  if (started || cur) tokens.push(cur);
  if (tokens.length === 0) throw new Error(`${who}: the command template is empty`);
  return tokens;
}
