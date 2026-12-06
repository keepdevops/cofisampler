#!/usr/bin/env node
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Minimal static server for previewing the player — with HTTP Range support.
 *
 * Range matters: browsers seek a <video> by requesting byte ranges. A server
 * that ignores Range (notably `python3 -m http.server`) serves the whole file
 * with 200, and Chrome silently refuses to seek — the scrub bar and every
 * chapter button appear broken while the video plays fine. That failure mode is
 * confusing enough to be worth these 60 lines.
 *
 *   node player/serve.mjs [port]     # default 4173
 */

import { createReadStream, statSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { listenOnFreePort, alsoListenIpv6 } from '../server/listen.mjs';
import { join, normalize, extname, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Two roots: the player ships with cofisample, the rendered video belongs to the
// profile. index.html asks for ../dist/hero.webm, so /dist/* is mapped to the
// profile's dist directory (COFISAMPLE_DIST, or ./dist relative to the cwd).
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = resolve(process.env.COFISAMPLE_DIST || join(process.cwd(), 'dist'));
const PORT = Number(process.argv[2]) || 4173;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  // Browsers refuse a <track> that does not arrive as text/vtt, and the refusal
  // is a console warning with no visible captions — not an error you would spot.
  '.vtt': 'text/vtt; charset=utf-8',
  '.srt': 'application/x-subrip',
};

const HOME = '/player/index.html';

function onRequest(req, res) {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);

  // REDIRECT rather than serve the page at "/". index.html references its
  // assets relatively (player.js, audio.js, player.css), so a page served AT
  // "/" makes the browser ask for /player.js — which 404s, leaving a shell with
  // no script: placeholder title, 0:00/0:00, dead controls, no video. Sending
  // the browser to the real path first is what makes those relative URLs
  // resolve. The query string rides along so ?manifest=… survives the hop.
  if (url === '/' || url === '/player' || url === '/player/') {
    const qs = (req.url || '').slice(url.length);
    res.writeHead(302, { location: `${HOME}${qs}` });
    res.end();
    return;
  }

  // Contain every request inside ROOT — normalize() collapses any ../ escape.
  const rel = normalize(url).replace(/^(\.\.[/\\])+/, '');
  // /dist/* comes from the profile, everything else from cofisample itself.
  const inDist = rel === '/dist' || rel.startsWith('/dist/');
  const base = inDist ? DIST : ROOT;
  const file = inDist ? join(DIST, rel.slice('/dist'.length)) : join(ROOT, rel);

  if (!file.startsWith(base) || !existsSync(file) || statSync(file).isDirectory()) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end(`404 ${rel}\n`);
    console.error(`404 ${rel}`);
    return;
  }

  const { size } = statSync(file);
  const type = TYPES[extname(file)] || 'application/octet-stream';
  const range = req.headers.range;

  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    if (!m) {
      res.writeHead(416, { 'content-range': `bytes */${size}` });
      res.end();
      console.error(`416 unparseable Range "${range}" for ${rel}`);
      return;
    }
    const start = m[1] ? Number(m[1]) : 0;
    const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start > end || start >= size) {
      res.writeHead(416, { 'content-range': `bytes */${size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      'content-type': type,
      'content-length': end - start + 1,
      'content-range': `bytes ${start}-${end}/${size}`,
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
    });
    createReadStream(file, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    'content-type': type,
    'content-length': size,
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
  });
  createReadStream(file).pipe(res);
}

const server = createServer(onRequest);

// A preview port is an implementation detail, so a busy one moves rather than
// killing the command with a raw EADDRINUSE trace. A port given on the command
// line is a decision, and is not moved off.
listenOnFreePort(server, {
  port: PORT,
  explicit: process.argv[2] != null,
  log: (m) => console.log(m),
}).then(async (actual) => {
  await alsoListenIpv6(() => createServer(onRequest), actual);
  console.log(`cofisample preview → http://localhost:${actual}/player/index.html`);
  console.log(`  serving video from ${DIST}`);
  console.log('(Range requests supported, so scrubbing and chapter jumps work.)');
}).catch((err) => {
  console.error(`\ncofisample: ${err.message}`);
  process.exit(2);
});
