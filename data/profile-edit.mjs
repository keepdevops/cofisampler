// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Changing one key in a profile.mjs, without a parser and without wrecking it.
 *
 * Nothing else in this codebase edits a profile in place: `scaffold` writes one
 * whole, at creation, and every later change since has been a human with an
 * editor. That is why this is careful to the point of looking paranoid.
 *
 * A profile is hand-written JS carrying long comment blocks, and the stock
 * one's narration comment discusses `provider` and `voice` in prose — so the
 * obvious `source.replace(/provider: '[^']*'/, ...)` rewrites a SENTENCE,
 * silently, in a file the user owns. Everything here exists to avoid that:
 *
 *   - find the narration block by brace depth, not by regex;
 *   - skip // and /* *\/ spans (and the strings that can hide a fake one), so
 *     prose is never mistaken for a key;
 *   - refuse anything that is not a plain string literal, because
 *     `voice: process.env.COFISAMPLE_VOICE` is legitimate configuration and
 *     clobbering it would be worse than doing nothing.
 *
 * Refusing costs the user five seconds of pasting two lines. Guessing costs
 * them their profile. Pure source-in, source-out, so every case above is a
 * plain-string test — no filesystem, like fit.mjs and refusals.mjs.
 */

/** Only a plain string literal may be overwritten. Anything else is refused. */
const STRING_LITERAL = /^'[^'\\\n]*'|^"[^"\\\n]*"/;

/**
 * Advance past a string literal starting at `source[i]`, honouring `\` escapes
 * so `'it\'s'` does not end the string one character early.
 *
 * A stray unterminated quote (a typo, mid-edit) stops at the next newline
 * rather than eating the rest of the file — better a wrong-but-bounded span
 * than one that swallows the remaining source.
 */
function skipString(source, i) {
  const quote = source[i];
  let j = i + 1;
  while (j < source.length) {
    if (source[j] === '\\') { j += 2; continue; }
    if (source[j] === quote) return j + 1;
    if (quote !== '`' && source[j] === '\n') return j + 1;
    j++;
  }
  return j;
}

/**
 * Spans of `source` that are comments, as [start, end) pairs.
 *
 * Strings are skipped whole, not scanned char-by-char for `//`, precisely so a
 * caption containing "http://example.com" is never read as the start of a
 * comment — the bug this file exists to avoid, one level removed.
 */
function commentSpans(source) {
  const spans = [];
  let i = 0;
  const n = source.length;
  while (i < n) {
    const c = source[i];
    if (c === '"' || c === "'" || c === '`') { i = skipString(source, i); continue; }
    if (c === '/' && source[i + 1] === '/') {
      const nl = source.indexOf('\n', i);
      const end = nl === -1 ? n : nl;
      spans.push([i, end]);
      i = end;
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      const close = source.indexOf('*/', i + 2);
      const end = close === -1 ? n : close + 2;
      spans.push([i, end]);
      i = end;
      continue;
    }
    i++;
  }
  return spans;
}

/** Is index i inside any [start, end) span? */
function inSpans(spans, i) {
  return spans.some(([start, end]) => i >= start && i < end);
}

/**
 * [start, end) of the object literal following `narration:` — start at its
 * `{`, end just past its matching `}` — or null when there is none.
 *
 * The key itself must sit outside every comment span (a commented-out
 * `// narration: { ... }` must not be found), but the brace walk that follows
 * re-derives its own string/comment skipping rather than reusing `spans`: a
 * caption *inside* the block can contain quotes and braces of its own, and
 * `commentSpans` was only ever asked about the source up to this point.
 */
function narrationBlock(source, spans) {
  const keyRe = /\bnarration\s*:/g;
  let keyIndex = -1;
  let keyLen = 0;
  let m;
  while ((m = keyRe.exec(source))) {
    if (!inSpans(spans, m.index)) { keyIndex = m.index; keyLen = m[0].length; break; }
  }
  if (keyIndex === -1) return null;

  // Skip whitespace and comments between `narration:` and its value.
  let i = keyIndex + keyLen;
  while (i < source.length) {
    const c = source[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && source[i + 1] === '/') {
      const nl = source.indexOf('\n', i);
      if (nl === -1) return null;
      i = nl;
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      const close = source.indexOf('*/', i + 2);
      if (close === -1) return null;
      i = close + 2;
      continue;
    }
    break;
  }
  if (source[i] !== '{') return null; // e.g. `narration: false` — not an object

  const start = i;
  let depth = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === '"' || c === "'" || c === '`') { i = skipString(source, i); continue; }
    if (c === '/' && source[i + 1] === '/') {
      const nl = source.indexOf('\n', i);
      i = nl === -1 ? source.length : nl;
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      const close = source.indexOf('*/', i + 2);
      i = close === -1 ? source.length : close + 2;
      continue;
    }
    if (c === '{') { depth++; i++; continue; }
    if (c === '}') {
      depth--;
      i++;
      if (depth === 0) return { start, end: i };
      continue;
    }
    i++;
  }
  return null; // unterminated — do not guess where the block ends
}

/**
 * Find each of `keys` inside a narration `block`, at depth 0 RELATIVE TO THE
 * BLOCK'S OWN BRACES ONLY.
 *
 * A flat regex scan (the original version of this function) returns the first
 * textual match regardless of nesting: `narration.asr` is already a nested
 * object in real profiles, and `asr: { provider: 'local' }` collides on the
 * word "provider" with `narration.provider` — the ASR engine has one too. The
 * bug was order-dependent (silently correct when the real key happens to come
 * first in the source, silently wrong when it doesn't), which is worse than
 * consistently wrong: it passes whatever test happened to be written and
 * fails on whichever real profile orders its keys the other way.
 *
 * So this walks the block exactly once, tracking its OWN depth (0 for the
 * block's direct children, 1+ once inside any nested `{ ... }`), skipping
 * strings and comments exactly as `narrationBlock` does. A key is only ever
 * `narration.<key>` when found at depth 0; a same-named key seen at depth 1+
 * is recorded separately so the caller can refuse rather than guess.
 *
 * @returns {{ [key]: { keyStart, valueStart, nested?: true } }} one entry per
 *   key that was found ANYWHERE — `nested: true` means depth 0 came up empty
 *   and the only match was inside a child object.
 */
function scanNarrationKeys(source, block, keys) {
  const found = {};
  const boundary = (i) => !source[i - 1] || !/\w/.test(source[i - 1]);
  let i = block.start + 1; // just past the block's own opening `{`
  const end = block.end - 1; // just before the block's own closing `}`
  let depth = 0;
  while (i < end) {
    const c = source[i];
    if (c === '"' || c === "'" || c === '`') { i = skipString(source, i); continue; }
    if (c === '/' && source[i + 1] === '/') {
      const nl = source.indexOf('\n', i);
      i = nl === -1 || nl > end ? end : nl;
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      const close = source.indexOf('*/', i + 2);
      i = close === -1 || close > end ? end : close + 2;
      continue;
    }
    if (c === '{') { depth++; i++; continue; }
    if (c === '}') { depth--; i++; continue; }
    for (const key of keys) {
      if (found[key] && !found[key].nested) continue; // depth-0 hit already won
      if (!source.startsWith(key, i) || !boundary(i)) continue;
      const after = i + key.length;
      if (/\w/.test(source[after] || '')) continue; // e.g. `providerName`
      const m = /^\s*:\s*/.exec(source.slice(after, end));
      if (!m) continue;
      if (depth === 0) {
        found[key] = { keyStart: i, valueStart: after + m[0].length };
      } else if (!found[key]) {
        found[key] = { nested: true };
      }
    }
    i++;
  }
  return found;
}

/** The file's dominant line ending, so an inserted line does not mix them. */
function detectEol(source) {
  const crlf = (source.match(/\r\n/g) || []).length;
  const lf = (source.match(/(?<!\r)\n/g) || []).length;
  return crlf > lf ? '\r\n' : '\n';
}

/** The lines a refusal tells the user to paste themselves. */
function pasteLines(wants) {
  return wants.map(([key, value]) => `    ${key}: '${value}',`).join('\n');
}

/**
 * Set `narration.provider` and/or `narration.voice` in a profile.mjs source.
 *
 * @param {string} source
 * @param {{ provider?: string|null, voice?: string|null }} wanted  Three
 *   instructions per key, and the third is why this is not a boolean: a string
 *   writes that value, `undefined` leaves the key alone, and `null` REMOVES it.
 *   "This run says nothing about that key" and "this run says it should not be
 *   set" are different facts — collapsing them left a Kokoro voice name pinned
 *   beside a cloud provider. See voiceToSave in compute/writing/voice.mjs.
 * @returns {{ source: string }|{ refuse: string }}  Mutually exclusive.
 */
/**
 * What to tell someone whose profile this module declined to edit.
 *
 * A refusal is only useful if it says what to do instead, and "paste this line"
 * is the wrong advice when the instruction was to REMOVE a line.
 */
function adviceFor(key, value) {
  return value === null
    ? `Delete the ${key} line from the narration block yourself.`
    : `Paste this into the narration block yourself:\n    ${key}: '${value}',`;
}

export function setNarrationVoice(source, { provider, voice } = {}) {
  const wants = [];
  if (provider !== undefined) wants.push(['provider', provider]);
  if (voice !== undefined) wants.push(['voice', voice]);
  if (wants.length === 0) return { source };

  const spans = commentSpans(source);
  const block = narrationBlock(source, spans);
  if (!block) {
    return {
      refuse: 'profile.mjs: no narration block found, so nothing was changed. '
        + `Paste this into the narration block yourself:\n${pasteLines(wants)}`,
    };
  }

  // Scan for both `provider` and `voice` regardless of which was asked for:
  // `provider` doubles as the insertion anchor even when only `voice` was
  // requested, and scanning together keeps this a single depth-aware pass.
  const found = scanNarrationKeys(source, block, ['provider', 'voice']);

  // A key seen only inside a nested object (e.g. `asr: { provider: ... }`) is
  // not `narration.<key>`. Treating it as "missing" would insert a second,
  // depth-0 key of the same name next to one that already reads differently
  // to a human — that is a guess, and this file refuses rather than guesses.
  for (const [key, value] of wants) {
    if (found[key] && found[key].nested) {
      return {
        refuse: `profile.mjs: narration.${key} was not found at the top level of the `
          + `narration block — only a nested "${key}:" exists further in (e.g. inside `
          + 'asr), and inserting a new one next to it would be a guess, not a fix. '
          + `${adviceFor(key, value)}`,
      };
    }
  }

  // Validate every EXISTING key before editing any of them — a run that
  // rewrites provider and then refuses on voice would leave a half-applied
  // edit with no way for the caller to tell what happened.
  for (const [key, value] of wants) {
    const hit = found[key];
    if (!hit) continue;
    const m = source.slice(hit.valueStart).match(STRING_LITERAL);
    if (!m) {
      return {
        refuse: `profile.mjs: narration.${key} is not a plain string, so it was left alone. `
          + `${adviceFor(key, value)}`,
      };
    }
    hit.valueEnd = hit.valueStart + m[0].length;
  }

  const edits = [];
  for (const [key, value] of wants) {
    const hit = found[key];
    if (!hit) continue;
    if (value === null) {
      // The WHOLE line, so no dangling comma can survive the removal — the
      // alternative, blanking just the value, leaves `voice: ,` which is not
      // valid JS and would break the profile this module exists to protect.
      const lineStart = source.lastIndexOf('\n', hit.keyStart) + 1;
      const nl = source.indexOf('\n', hit.valueEnd);
      const lineEnd = nl === -1 ? hit.valueEnd : nl + 1;
      edits.push({ start: lineStart, end: lineEnd, text: '' });
      continue;
    }
    edits.push({ start: hit.valueStart, end: hit.valueEnd, text: `'${value}'` });
  }

  // A removal of a key that is not there has already happened. Inserting one
  // in order to delete it would be absurd, so removals never reach the
  // insertion path below.
  const missing = wants.filter(([key, value]) => !found[key] && value !== null);
  if (missing.length) {
    // Insertion copies the indentation of the `provider:` line it follows —
    // the common case is a profile that pins provider but not voice, exactly
    // like the stock localhost profile.
    const eol = detectEol(source);
    const anchor = found.provider;
    let insertPos;
    let indent;
    if (anchor) {
      const nl = source.indexOf('\n', anchor.valueStart);
      insertPos = nl === -1 ? block.end - 1 : nl + 1;
      const lineStart = source.lastIndexOf('\n', anchor.keyStart) + 1;
      indent = source.slice(lineStart, anchor.keyStart);
    } else {
      // No provider line to anchor on either — fall back to right after the
      // opening `{`, indented one step past the block's own line.
      const nl = source.indexOf('\n', block.start);
      insertPos = nl === -1 ? block.start + 1 : nl + 1;
      const blockLineStart = source.lastIndexOf('\n', block.start) + 1;
      const blockIndent = (source.slice(blockLineStart, block.start).match(/^\s*/) || [''])[0];
      indent = `${blockIndent}  `;
    }
    for (const [key, value] of missing) {
      edits.push({ start: insertPos, end: insertPos, text: `${indent}${key}: '${value}',${eol}` });
    }
  }

  // Apply right-to-left so earlier offsets stay valid across replacements.
  edits.sort((a, b) => b.start - a.start || b.end - a.end);
  let out = source;
  for (const e of edits) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return { source: out };
}

/**
 * Walk from an opening brace to its match, honouring strings and comments.
 *
 * The same walk `narrationBlock` does, lifted out so the export's own braces
 * can be found the same careful way. Returns null on an unterminated object
 * rather than guessing where it ended — this file inserts text at that index.
 */
function matchBrace(source, open) {
  let i = open;
  let depth = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === '"' || c === "'" || c === '`') { i = skipString(source, i); continue; }
    if (c === '/' && source[i + 1] === '/') {
      const nl = source.indexOf('\n', i);
      i = nl === -1 ? source.length : nl;
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      const close = source.indexOf('*/', i + 2);
      i = close === -1 ? source.length : close + 2;
      continue;
    }
    if (c === '{') { depth++; i++; continue; }
    if (c === '}') { depth--; i++; if (depth === 0) return i - 1; continue; }
    i++;
  }
  return null;
}

/**
 * Point a profile's presenter at the take that was just recorded.
 *
 * INSERTION, not replacement, which is why this does not go through
 * setNarrationVoice's machinery: `scaffold` ships the presenter block commented
 * out, so there is nothing to edit. `present` wrote four takes into one
 * profile's capture/ with no configuration naming any of them, and
 * presenterConfig in cli.mjs enables the layer only for an explicit
 * `--presenter FILE` — so a recorded take reached no video at all.
 *
 * Refuses whenever a LIVE presenter block already exists. That is the user's
 * own configuration, carrying a corner, a size and a shape they chose, and
 * rewriting it to point somewhere else is the kind of guess this whole module
 * exists to avoid. A commented-out block is prose and does not count: reading
 * the stock one as configuration would refuse every profile cofisample wrote.
 *
 * @param {string} source
 * @param {{ clip?: string }} take  path to write into `presenter.source`
 * @returns {{ source: string }|{ refuse: string }}  Mutually exclusive.
 */
export function addPresenterTake(source, { clip } = {}) {
  const line = (c) => `presenter: { enabled: true, source: '${c}' },`;
  if (typeof clip !== 'string' || clip.trim() === '') {
    return { refuse: 'profile.mjs: no take path given, so nothing was changed.' };
  }
  // This writes JavaScript, and the path arrives from `--out`. A quote or a
  // backslash in it would end the literal early and leave a profile that no
  // longer parses — which is worse than any amount of hand-editing.
  if (/['"\\\n\r]/.test(clip)) {
    return {
      refuse: 'profile.mjs: the take path contains a quote, backslash or newline, so it was '
        + `left alone rather than written into a string literal. Add it yourself:\n    ${line('…')}`,
    };
  }

  const spans = commentSpans(source);
  const keyRe = /\bpresenter\s*:/g;
  let m;
  while ((m = keyRe.exec(source))) {
    if (inSpans(spans, m.index)) continue;
    return {
      refuse: 'profile.mjs: this profile already configures a presenter, so it was left '
        + `alone. Point it at the take yourself:\n    ${line(clip)}`,
    };
  }

  const exp = /export\s+default\s*\{/g;
  let open = -1;
  while ((m = exp.exec(source))) {
    if (!inSpans(spans, m.index)) { open = m.index + m[0].length - 1; break; }
  }
  if (open === -1) {
    return {
      refuse: 'profile.mjs: no `export default {` found, so nothing was changed. '
        + `Add this to the profile yourself:\n    ${line(clip)}`,
    };
  }
  const close = matchBrace(source, open);
  if (close === null) {
    return {
      refuse: 'profile.mjs: the exported object does not close, so nothing was changed. '
        + `Add this to the profile yourself:\n    ${line(clip)}`,
    };
  }

  const eol = detectEol(source);
  const block = [
    '',
    '  // Written by `cofisample present` after a take. Delete this block to drop the',
    '  // picture-in-picture; record again to replace the clip.',
    `  ${line(clip)}`,
    '',
  ].join(eol);
  return { source: source.slice(0, close) + block + source.slice(close) };
}

/**
 * The narration block exactly as written — `{ … }`, comments and all — or null.
 *
 * For scaffold, which rewrites a whole profile on `--force` and used to drop a
 * hand-written `style` brief with it. Copied verbatim rather than re-read as
 * values, because a block may legitimately hold what no literal reader can
 * reproduce: `'a ' + 'b'`, `process.env.X`, a comment explaining a choice.
 * Null when there is no object block, or it is unterminated — narrationBlock
 * does not guess where a block ends, and neither does its caller.
 *
 * @param {string} source
 * @returns {string|null}
 */
export function narrationSource(source) {
  const src = String(source || '');
  const block = narrationBlock(src, commentSpans(src));
  return block ? src.slice(block.start, block.end) : null;
}

/**
 * `source` with its narration block replaced by `block`, or null when there is
 * no object block to replace. Position by brace depth, like everything here.
 *
 * @param {string} source
 * @param {string} block
 * @returns {string|null}
 */
export function replaceNarrationSource(source, block) {
  const src = String(source || '');
  const at = narrationBlock(src, commentSpans(src));
  return at ? src.slice(0, at.start) + block + src.slice(at.end) : null;
}
