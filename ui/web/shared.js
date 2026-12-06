// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Shared plumbing for the cofisample web UI: DOM helpers, the API client, the log
 * pane, and the one piece of mutable state the panels coordinate through.
 *
 * Kept in its own module so beats.js and connect.js need not import each other.
 */

export const $ = (s) => document.querySelector(s);

export const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

/** What panel is showing what. `dirty` guards against running stale beats. */
export const state = {
  apps: [],
  dir: null,
  spec: null,
  dirty: false,
  // Set when a beat was added or removed, not just edited — saveBeats() reads
  // this to know whether work/dist need shedding (see compute/pipeline/shed.mjs).
  structuralDirty: false,
  probe: null,
  running: false,
  // Role names from the open profile's narration.cast, set when the voice
  // panel loads /api/voices. The beats panel's role picker reads this
  // instead of fetching the roster a second time.
  cast: [],
};

/**
 * Call the API. Server errors arrive as { error }, and are rethrown with that
 * message so the log shows the real reason rather than a status code.
 */
export function networkError(path, err) {
  return new Error(
    `${path} did not answer (${err.message}). `
    + 'The server closed the connection — a tour or Make video past a dropped tab is killed.');
}

export async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch(path, {
      ...opts,
      headers: opts.body ? { 'content-type': 'application/json' } : undefined,
    });
  } catch (err) {
    throw networkError(path, err);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    // The body rides along on the error. A refusal often carries what you need
    // to recover from it — which directory clashed, say — and throwing away
    // everything but the message means the caller can only re-print it.
    const err = new Error(body.error || `${res.status} ${path}`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

/** Append a line to the log pane. Every failure in this UI ends up here. */
export function say(line) {
  const log = $('#log');
  log.textContent += `${line}\n`;
  log.scrollTop = log.scrollHeight;
}

export function markDirty() {
  state.dirty = true;
  $('#save').disabled = false;
  $('#savenote').textContent = 'unsaved changes';
}
