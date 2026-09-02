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
 * Find `key:` inside [rangeStart, rangeEnd), outside every comment span.
 * Returns `{ keyStart, valueStart }` for the first such occurrence, or null.
 */
function findKeyValue(source, spans, key, rangeStart, rangeEnd) {
  const re = new RegExp(`\\b${key}\\s*:\\s*`, 'g');
  re.lastIndex = rangeStart;
  let m;
  while ((m = re.exec(source)) && m.index < rangeEnd) {
    if (!inSpans(spans, m.index)) {
      return { keyStart: m.index, valueStart: m.index + m[0].length };
    }
  }
  return null;
}

/** The lines a refusal tells the user to paste themselves. */
function pasteLines(wants) {
  return wants.map(([key, value]) => `    ${key}: '${value}',`).join('\n');
}

/**
 * Set `narration.provider` and/or `narration.voice` in a profile.mjs source.
 *
 * @param {string} source
 * @param {{ provider?: string, voice?: string }} wanted  Either may be
 *   omitted; omitted keys are left untouched.
 * @returns {{ source: string }|{ refuse: string }}  Mutually exclusive.
 */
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

  const found = {};
  for (const [key] of wants) {
    found[key] = findKeyValue(source, spans, key, block.start, block.end);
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
          + `Paste this into the narration block yourself:\n    ${key}: '${value}',`,
      };
    }
    hit.valueEnd = hit.valueStart + m[0].length;
  }

  const edits = [];
  for (const [key, value] of wants) {
    const hit = found[key];
    if (hit) edits.push({ start: hit.valueStart, end: hit.valueEnd, text: `'${value}'` });
  }

  const missing = wants.filter(([key]) => !found[key]);
  if (missing.length) {
    // Insertion copies the indentation of the `provider:` line it follows —
    // the common case is a profile that pins provider but not voice, exactly
    // like the stock localhost profile.
    const anchor = found.provider || findKeyValue(source, spans, 'provider', block.start, block.end);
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
      edits.push({ start: insertPos, end: insertPos, text: `${indent}${key}: '${value}',\n` });
    }
  }

  // Apply right-to-left so earlier offsets stay valid across replacements.
  edits.sort((a, b) => b.start - a.start || b.end - a.end);
  let out = source;
  for (const e of edits) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return { source: out };
}
