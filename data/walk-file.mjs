// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * A walk, saved: what `tour --films` explored, so films can be re-cut from it
 * without the app running (`tour --from-map`).
 *
 * The file is the walk as walkTour returned it, plus who/what/when. It is
 * external input — a person can edit it, an older cofisample can have written
 * it — so loadWalk refuses every shape it cannot trust, by name, instead of
 * cutting films from half a walk.
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const WALK_VERSION = 1;

/**
 * @param {string} path
 * @param {{ screens: any[], skipped?: string[], tail?: any[], lessons?: any[], help?: any, refuse?: string[] }} walk
 * @param {{ app: string, url?: string|null, driver?: string, kind: string, exploredAt: string }} meta
 */
export function saveWalk(path, walk, meta) {
  const doc = {
    version: WALK_VERSION,
    app: meta.app,
    url: meta.url ?? null,
    driver: meta.driver || 'cdp',
    kind: meta.kind,
    exploredAt: meta.exploredAt,
    walk: {
      screens: walk.screens,
      skipped: walk.skipped || [],
      tail: walk.tail || [],
      lessons: walk.lessons || [],
      help: walk.help ?? null,
      // What the person refused when they walked. A re-cut that dropped it
      // could plan a press on the very control they held back.
      refuse: walk.refuse || [],
    },
  };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(doc)}\n`);
  return doc;
}

/**
 * @param {string} path
 * @param {{ driver?: string }} [opts]  the driver this run asked for, if any
 */
export function loadWalk(path, opts = {}) {
  if (!existsSync(path)) {
    throw new Error(`--from-map: no file at ${path} — run tour --films first, it writes one`);
  }
  /** @type {any} */
  let doc;
  try {
    doc = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new Error(`--from-map: ${path} is not valid JSON (${/** @type {Error} */ (err).message}) `
      + '— walk again with tour --films');
  }
  if (doc?.version !== WALK_VERSION) {
    throw new Error(`--from-map: ${path} is version ${doc?.version ?? 'unknown'}; this cofisample `
      + `reads version ${WALK_VERSION} — walk again with tour --films`);
  }
  const screens = doc.walk?.screens;
  if (!Array.isArray(screens) || screens.length === 0) {
    throw new Error(`--from-map: ${path} holds no screens — walk again with tour --films`);
  }
  screens.forEach((s, i) => {
    if (!s || typeof s.name !== 'string' || !s.name) {
      throw new Error(`--from-map: ${path}: screen ${i} has no name — walk again with tour --films`);
    }
  });
  const want = opts.driver && opts.driver !== 'auto' ? String(opts.driver) : null;
  if (want && want !== doc.driver) {
    throw new Error(`--from-map: ${path} was walked with the ${doc.driver} driver, not ${want} `
      + '— drop --driver, or walk again with it');
  }
  return doc;
}
