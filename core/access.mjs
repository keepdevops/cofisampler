// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Is the door open, and are we allowed through it?
 *
 * Both questions exist because their failures are SILENT. A challenge page
 * renders, settles and captures perfectly — forty seconds of "Are you a human?"
 * is a complete, confident recording of nothing. That is the same class of
 * silent success `render.sh` refuses a stale cut for, and it is why capture
 * THROWS on a challenge rather than warning: nothing later in the pipeline can
 * tell a captcha apart from the site, so a warning would scroll past and the mp4
 * would ship.
 *
 * robots.txt is the other half. `explore` walks up to a dozen screens, which is
 * nearer crawling than browsing, and one cheap request keeps a research tool
 * inside the lines the site itself publishes.
 *
 * Every rule here is pure and knows nothing about a browser — only the two
 * I/O wrappers at the bottom touch a page or the network — so every signal is
 * testable from strings, the same reason refusals.mjs is pure.
 */

/** Titles a challenge page gives itself. Loose on purpose: they are boilerplate. */
const CHALLENGE_TITLE = /(access denied|just a moment|attention required|pardon our interruption|are you a human|verify you are human|checking your browser|unusual traffic|robot check|security check)/i;
/** Markup only a challenge carries — the vendors' own class names and cookies. */
const CHALLENGE_MARKUP = /(px-captcha|cf-challenge|cf_chl|g-recaptcha|hcaptcha|_Incapsula_)/i;

/**
 * Whether this page is the site, or the wall in front of it.
 *
 * `status` is optional because `page.goto` returns null for a same-document
 * navigation — an absent status is no evidence either way and must never read
 * as blocked, or an ordinary page would abort a capture.
 */
export function challengeVerdict({ status, title = '', text = '', url = '' } = {}) {
  const named = (why) => ({
    blocked: true,
    // Names the fix, and the honest fix is that there isn't a clever one:
    // cofisample does not work around bot detection, by design (see the spec's
    // Access section — no spoofing, no proxies, no captcha solvers).
    reason: `${url || 'the site'} is refusing automated access (${why}). `
      + 'This is not something cofisample works around — film a site that allows it, '
      + 'or browse this one by hand.',
  });
  if (status === 403 || status === 429) return named(`HTTP ${status}`);
  if (CHALLENGE_TITLE.test(title)) return named(`its title reads "${title}"`);
  if (CHALLENGE_MARKUP.test(text)) return named('a captcha widget is on the page');
  return { blocked: false, reason: null };
}

/**
 * Turn one robots.txt rule value into a matcher.
 *
 * `*` matches any run of characters and a trailing `$` anchors the end — both
 * are near-universal in real files, and treating them as literals would make
 * `/*\/print$` match nothing at all rather than what it means.
 */
function ruleMatcher(value) {
  const escaped = value.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  const anchored = escaped.endsWith('\\$');
  const body = (anchored ? escaped.slice(0, -2) : escaped).replace(/\*/g, '.*');
  return new RegExp(`^${body}${anchored ? '$' : ''}`);
}

/**
 * The `User-agent: *` group's rules, and only that group's.
 *
 * We send an ordinary browser user agent and claim no crawler name, so the star
 * group is the one that governs us; a `Disallow` written for Googlebot is not
 * addressed to this tool. Consecutive `User-agent` lines share the rules that
 * follow them, which is why membership is decided per group rather than per line.
 */
function starGroup(robotsTxt) {
  const rules = [];
  let naming = false;      // reading a run of User-agent lines
  let applies = false;     // ...and one of them was *
  for (const raw of String(robotsTxt || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const at = line.indexOf(':');
    if (at < 0) continue;
    const field = line.slice(0, at).trim().toLowerCase();
    const value = line.slice(at + 1).trim();
    if (field === 'user-agent') {
      if (!naming) { naming = true; applies = false; }
      if (value === '*') applies = true;
      continue;
    }
    naming = false;
    if (!applies) continue;
    // An empty `Disallow:` is the documented way to say "crawl everything". The
    // classic parsing bug is to keep it as the empty prefix, which then matches
    // every path on the site and refuses the whole tour.
    if (!value) continue;
    if (field === 'disallow' || field === 'allow') rules.push({ field, value });
  }
  return rules;
}

/**
 * Which of `paths` the site asks crawlers to stay out of.
 *
 * Longest-match wins between `Allow` and `Disallow`, as every major crawler
 * resolves them: a `Disallow: /` with an `Allow: /public` under it permits
 * `/public`, and refusing it would be us being stricter than the file says.
 */
export function robotsVerdict(robotsTxt, paths = []) {
  const rules = starGroup(robotsTxt).map((r) => ({ ...r, re: ruleMatcher(r.value) }));
  if (rules.length === 0) return { disallowed: [] };
  const disallowed = [];
  for (const path of paths || []) {
    const p = String(path || '');
    let deny = -1;
    let allow = -1;
    for (const r of rules) {
      if (!r.re.test(p)) continue;
      if (r.field === 'disallow') deny = Math.max(deny, r.value.length);
      else allow = Math.max(allow, r.value.length);
    }
    if (deny >= 0 && deny > allow) disallowed.push(path);
  }
  return { disallowed };
}

/**
 * Every path this profile would visit: the entry url plus each `goto`.
 *
 * Same-origin only. robots.txt is a per-origin document, so judging a beat that
 * navigates to another host against THIS host's file would refuse it for a rule
 * that does not govern it. A relative url is by definition same-origin, which is
 * what the base is for.
 */
export function beatPaths(beats = [], baseUrl) {
  const paths = [];
  let base = null;
  try {
    base = baseUrl ? new URL(baseUrl) : null;
  } catch {
    // A malformed url is doctor's problem elsewhere, not a reason to fail here.
    base = null;
  }
  if (base) paths.push(base.pathname + base.search);
  for (const beat of beats || []) {
    const url = beat && beat.url;
    if (!url || !base) continue;
    let resolved = null;
    try {
      resolved = new URL(String(url), base);
    } catch {
      continue;
    }
    if (resolved.origin !== base.origin) continue;
    const p = resolved.pathname + resolved.search;
    if (!paths.includes(p)) paths.push(p);
  }
  return paths;
}

/**
 * Read the loaded page and throw if it is a wall rather than the site.
 *
 * Thrown, never warned. A warning scrolls past and the capture runs its full
 * length anyway, producing a valid mp4 of a captcha — and no later stage can
 * tell that apart from the site, which is the whole reason this check exists.
 *
 * Call it AFTER consent dismissal (a cookie wall is itself an interstitial and
 * reads as a challenge while it is up) and BEFORE the ready wait (a challenge
 * page has no ready element, and a 30s timeout tells you the wrong thing about
 * why).
 */
export async function assertOpenDoor(page, { response, url } = {}) {
  const seen = await page.evaluate(() => ({
    title: document.title,
    text: document.documentElement.outerHTML.slice(0, 20000),
  }));
  const door = challengeVerdict({ status: response?.status(), ...seen, url });
  if (door.blocked) throw new Error(door.reason);
}

/**
 * Fetch a site's robots.txt, or '' if we could not.
 *
 * '' means "no rules known", never "everything is disallowed" — an unreachable
 * robots.txt is not a refusal, and turning a flaky network into a blocked tour
 * would be the tool inventing a rule the site never wrote. But the catch LOGS:
 * "there is no robots.txt" and "I could not read the robots.txt" must not look
 * the same in the terminal.
 *
 * `fetchImpl` is injectable for exactly one reason — no test in this repo may
 * make a real network request.
 */
export async function fetchRobots(origin, opts = {}) {
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  let url;
  try {
    url = new URL('/robots.txt', origin).toString();
  } catch (err) {
    log(`  ⚠ could not work out where ${origin}'s robots.txt would be — ${err.message}`);
    return '';
  }
  try {
    const res = await fetchImpl(url, {
      // A tour must not hang on a site that never answers. Five seconds is
      // generous for a file that is a few hundred bytes and usually a CDN hit.
      signal: AbortSignal.timeout(5000),
      redirect: 'follow',
      headers: { accept: 'text/plain' },
    });
    // A 404 is the common, correct answer for a site with no rules, so it is
    // not worth a warning — it is simply an empty rule set.
    if (!res || !res.ok) return '';
    return await res.text();
  } catch (err) {
    log(`  ⚠ could not read ${url} — ${err.message}. Continuing without it: `
      + 'an unreachable robots.txt is not a refusal.');
    return '';
  }
}
