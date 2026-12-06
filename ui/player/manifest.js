// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/* Resolving what this viewer should show: locate the manifest, validate it,
 * absolutise its paths, and degrade in named steps when it is unreachable.
 *
 * This half does no DOM work at all — it returns a plain content object and
 * player.js applies it. Split that way so player.js stays inside the 250–300 LOC
 * rule and so the fallback ladder can be reasoned about on its own.
 *
 * Deliberately a PLAIN script rather than an ES module: player.js promises the
 * page opens straight from disk, and a type="module" script is CORS-blocked over
 * file://, which would stop the page booting instead of letting it degrade.
 *
 * Exposes one global, window.cofisampleViewer.
 */

(() => {
  'use strict';

  const DEFAULT_MANIFEST = '../dist/manifest.json';
  const LEGACY_CHAPTERS = '../dist/chapters.json';
  const SUPPORTED_VERSION = 1;

  // Used only when no manifest is reachable — a dist rendered before manifests
  // existed. Deliberately omits AV1: without a manifest there is no way to know
  // whether the encoder was available, and a 404 source is worse than a missing one.
  const LEGACY_SOURCES = [
    { src: '../dist/hero.webm', type: 'video/webm' },
    { src: '../dist/hero.mp4', type: 'video/mp4' },
  ];
  const LEGACY_POSTER = '../dist/poster.jpg';

  /**
   * Where the manifest lives. `?manifest=<url>` is what makes this player
   * app-agnostic in the deployment sense too: the same page serves a local dist
   * or one on a static host, and every source path resolves against it.
   */
  function manifestUrl() {
    const override = new URLSearchParams(location.search).get('manifest');
    return new URL(override || DEFAULT_MANIFEST, location.href).href;
  }

  /**
   * Validate loudly. A manifest that is present but wrong is worse than one that
   * is absent: the absent case has a working fallback, so anything malformed must
   * name what is malformed rather than yield an empty <video>.
   */
  function validate(data, url) {
    if (!data || typeof data !== 'object') throw new Error(`${url} is not a JSON object`);
    if (data.cofisample !== SUPPORTED_VERSION) {
      throw new Error(
        `${url} declares cofisample version ${JSON.stringify(data.cofisample)}, `
        + `this player understands ${SUPPORTED_VERSION}`);
    }
    if (!Array.isArray(data.sources) || data.sources.length === 0) {
      throw new Error(`${url} lists no video sources — run \`cofisample render\``);
    }
    data.sources.forEach((s, i) => {
      if (!s || !s.src || !s.type) {
        throw new Error(`${url}: source ${i} needs both "src" and "type"`);
      }
    });
    return data;
  }

  /** Fetch JSON, failing with a message that names the URL it tried. */
  async function getJson(url) {
    let res;
    try {
      res = await fetch(url, { cache: 'no-store' });
    } catch (err) {
      // Over file:// this is the expected path, not a bug — fetching a local file
      // is CORS-blocked in every mainstream browser.
      throw new Error(`cannot fetch ${url} — ${err.message}`);
    }
    if (!res.ok) throw new Error(`cannot fetch ${url} — HTTP ${res.status}`);
    try {
      return await res.json();
    } catch (err) {
      throw new Error(`${url} is not valid JSON — ${err.message}`);
    }
  }

  /** Fetch + validate the manifest, with every path made absolute. */
  async function load() {
    const url = manifestUrl();
    const data = validate(await getJson(url), url);
    return {
      ...data,
      sources: data.sources.map((s) => ({ ...s, src: new URL(s.src, url).href })),
      poster: data.poster ? new URL(data.poster, url).href : null,
      chapters: Array.isArray(data.chapters) ? data.chapters : [],
      audio: data.audio === true,
      captions: (Array.isArray(data.captions) ? data.captions : [])
        .filter((c) => c && c.src)
        .map((c) => ({ ...c, src: new URL(c.src, url).href })),
    };
  }

  const content = (o) => ({
    title: o.title || null,
    tagline: o.tagline || null,
    theme: o.theme || {},
    sources: o.sources,
    poster: o.poster || null,
    chapters: o.chapters || [],
    // Legacy rungs predate narration, so both default off rather than showing an
    // unmute control over a video that has nothing to unmute.
    audio: o.audio === true,
    captions: o.captions || [],
    note: o.note,
    kind: o.kind,
  });

  /**
   * The three-rung ladder. Always resolves — the last rung is whatever the page
   * ships inline — and always carries a `note` saying which rung was used, so a
   * viewer showing no chapters or the wrong name can explain itself.
   *
   * @param readFallback () => the inline <script id="fallback-chapters"> object
   */
  async function resolveContent(readFallback) {
    let manifestErr;
    try {
      const m = await load();
      return content({
        ...m,
        kind: 'manifest',
        note: `${m.chapters.length} chapters, ${m.sources.length} source(s) — `
            + `playing ${m.sources[0].src.split('/').pop()}`,
      });
    } catch (err) {
      manifestErr = err;
    }

    // Rung 2: a dist rendered before manifests existed. Chapters and identity
    // still work; an AV1 cut, if one exists, cannot be discovered.
    try {
      const data = await getJson(LEGACY_CHAPTERS);
      if (!Array.isArray(data.chapters) || data.chapters.length === 0) {
        throw new Error(`${LEGACY_CHAPTERS} lists no chapters`);
      }
      return content({
        ...data,
        kind: 'legacy',
        sources: LEGACY_SOURCES,
        poster: LEGACY_POSTER,
        note: `no manifest (${manifestErr.message}) — fell back to dist/chapters.json, `
            + `${data.chapters.length} chapters. Re-run \`cofisample render\` for the `
            + 'smaller cut and the app palette.',
      });
    } catch (err) {
      // Rung 3: the inline fallback, empty by default — so say what to do about
      // it instead of reporting "0 chapters" and leaving the menu bare.
      const data = readFallback();
      const n = Array.isArray(data.chapters) ? data.chapters.length : 0;
      return content({
        ...data,
        kind: 'inline',
        sources: LEGACY_SOURCES,
        poster: LEGACY_POSTER,
        note: n
          ? `using the built-in chapter list (${n}) — no manifest `
            + `(${manifestErr.message}) and no chapters (${err.message})`
          : `no manifest and no chapter list — ${manifestErr.message}; ${err.message}. `
            + 'Open this page with `cofisample serve`, or run `cofisample build` if the '
            + 'video has not been rendered yet.',
      });
    }
  }

  window.cofisampleViewer = { manifestUrl, load, resolveContent, DEFAULT_MANIFEST };
})();
