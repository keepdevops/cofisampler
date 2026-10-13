// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The one place a URL naming *the application* is read — `--url` on probe,
 * init, tour and agent, and the same field in the web UI's Connect panel.
 *
 * It knows nothing about any particular app, and that is the point: a URL is
 * either something a driver can open or it is not, and every command asks that
 * question the same way. `parseLlmUrl` in `llm/config.mjs` is deliberately
 * separate — that one names an API, this one names the thing being filmed.
 *
 * Two shapes reach here that a bare `new URL()` accepts and Chromium then
 * fails on, minutes later, with an error naming neither half:
 *
 *   localhost:3000                     → protocol "localhost:", no host
 *   http://https://example.com/x:3000  → host "https", the real URL in the path
 *
 * The first is unambiguous, so it is normalised. The second is a paste into a
 * prefilled field, so it is refused *with the URL that was meant* — guessing
 * would as often drop the half the person wanted.
 */

/** A scheme followed by `//`. Not `new URL`, which reads `localhost:3000` as one. */
const SCHEME = /[a-z][a-z0-9+.-]*:\/\//iy;

/** A port, or an Error naming the range. Returned so it reads inline. */
function port(digits, value) {
  const n = Number(digits);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(`wants a port of 1–65535 (got "${String(value).trim()}")`);
  }
  return n;
}

const wants = (v) => new Error(
  `wants a URL of the running app, e.g. http://localhost:3000 (got ${JSON.stringify(v ?? '')})`);

/**
 * Where a scheme starts inside `s`, at or after `from`, or -1.
 *
 * The boundary check is what stops `file:///etc/passwd` reading as two URLs:
 * "ile://" is a well-formed scheme, and only the character before it says it
 * is the tail of another one.
 */
function schemeAt(s, from) {
  for (let i = from; i < s.length; i += 1) {
    if (i > 0 && /[a-z0-9+.-]/i.test(s[i - 1])) continue;
    SCHEME.lastIndex = i;
    if (SCHEME.test(s)) return i;
  }
  return -1;
}

/**
 * Normalise a URL naming the app, or throw an Error naming the fix.
 *
 * Returns the string to hand a driver — the input trimmed, with `http://`
 * added when no scheme was given. Not `URL.href`: that appends a trailing
 * slash, and a profile scaffolded from `http://localhost:3000` should carry
 * the URL the person typed.
 */
export function parseAppUrl(value) {
  const s = typeof value === 'string' ? value.trim() : '';
  // A leading dash would become a second flag on the way to spawn.
  if (!s || s.startsWith('-')) throw wants(value);

  const first = schemeAt(s, 0);
  if (first > 0) throw wants(value);
  if (first === 0) {
    // From after the first `://`, so the first scheme is not rediscovered.
    const second = schemeAt(s, s.indexOf('://') + 3);
    if (second > 0) {
      // The tail after the inner scheme is the URL that was meant; a trailing
      // `:PORT` is the prefill's other half, left behind by the paste.
      const meant = s.slice(second).replace(/:\d+\/?$/, '');
      throw new Error(
        `two URLs in one — did you mean "${meant}"? (got "${s}")`
        + '\n  Pass only that URL: the scheme in front of it and the ":PORT" behind it'
        + ' are the prefilled field it was pasted into.');
    }
  }

  // An empty authority: `http://` + a path, which is the same paste with the
  // host half missing. Node reads `http:///docs` as the host "docs", so this
  // has to be caught before parsing or it becomes a plausible-looking lookup.
  // http(s) only — `file:///…` has a legitimately empty authority and belongs
  // to the protocol check below, which names the actual problem with it.
  if (/^https?:\/\/\//i.test(s)) throw wants(value);

  // A scheme with no `//` — `javascript:alert(1)`, `mailto:…`. `localhost:3000`
  // wears the same shape, and the digits after the colon are what tell them
  // apart: a port is a number, a scheme's opaque path is not.
  if (first < 0 && /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s)) {
    throw new Error(`wants an http(s) URL (got "${s}")`);
  }

  // A port on its own. `new URL('http://3000')` is the host 0.0.11.184 — a
  // lookup that looks plausible in an error message and is nowhere anyone
  // meant. A number is a port, and a port with no host is this machine.
  const bare = /^:?(\d{1,5})$/.exec(s);
  if (bare) return `http://localhost:${port(bare[1], value)}`;

  const withScheme = first === 0 ? s : `http://${s}`;
  // Checked before parsing, because `new URL` refuses an out-of-range port
  // with the same "Invalid URL" it gives a string of noise, and the fix for
  // the two is not the same.
  const typed = /^(?:[a-z][a-z0-9+.-]*:\/\/)?[^/?#]*?:(\d+)(?:[/?#]|$)/i.exec(withScheme);
  if (typed) port(typed[1], value);

  let u;
  try { u = new URL(withScheme); } catch { throw wants(value); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`wants an http(s) URL (got "${s}")`);
  }
  if (!u.hostname) throw wants(value);
  return withScheme;
}
