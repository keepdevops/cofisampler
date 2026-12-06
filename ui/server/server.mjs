// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The web UI's server: a small JSON API over the same core the wizard uses.
 *
 * Nothing app-specific lives here either — every route works off the registry, a
 * live probe, or a profile directory. It is deliberately localhost-only: it runs
 * pipeline stages and writes files, which is not something to expose.
 *
 * Routes
 *   GET  /api/apps                     registered applications
 *   POST /api/probe    {url,settle?}   look at a URL or ImGui bridge (screenshot + handles)
 *   POST /api/connect  {url,name,dir}  probe + scaffold + register
 *   GET  /api/beats?dir=              the profile's beats
 *   PUT  /api/beats    {dir,spec,structural?}   overwrite them (validated);
 *                                     structural:true also sheds work/+dist/
 *   POST /api/beat-candidates {dir,beforeIndex}  replay beats[0..beforeIndex)
 *                                     and probe what's on screen there
 *   GET  /api/status?dir=             work/ + dist/ state
 *   GET  /api/devices                 cameras and microphones this machine has
 *   GET  /api/llm                     OpenAI-compatible servers answering locally
 *   POST /api/chat     {url,model,messages,stream?}  in-process LLM chat (SSE or JSON)
 *   GET  /api/help                    how-to topics (same list as cofisample help)
 *   POST /api/run      {dir,stage,args?}  run a stage, streaming its log as SSE
 *   GET  /dist/*?dir=                 the rendered video, Range-capable
 */

import { createServer } from 'node:http';
import {
  readFileSync, writeFileSync, copyFileSync, existsSync, statSync, createReadStream,
} from 'node:fs';
import { join, resolve, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appsRoute } from './server-apps.mjs';
import { loadProfile } from '../../data/profile.mjs';
import { probeTarget } from '../../compute/driver/probe-target.mjs';
import { parseAppUrl } from '../../data/app-url.mjs';
import { replayAndProbe } from '../../compute/explore/probe.mjs';

import { BACKUP_SUFFIX } from '../cli/script-command.mjs';
import { statusFor } from './server-status.mjs';
import { runStage } from './server-run.mjs';
import { listDevices } from '../../compute/present/present-devices.mjs';
import { listenOnFreePort, alsoListenIpv6 } from './listen.mjs';
import { discoverLlms } from '../../compute/llm/discover.mjs';
import { handleChat } from '../../compute/llm/chat-route.mjs';
import { helpPayload } from '../cli/help.mjs';
import { voiceReport } from '../../compute/tts/index.mjs';
import { validateBeats } from '../../data/beats-validate.mjs';
import { resolveActions } from '../../compute/actions/builtin.mjs';
import { shedCut } from '../../compute/pipeline/shed.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const WEB = join(ROOT, 'ui', 'web');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.jpg': 'image/jpeg',
  '.vtt': 'text/vtt; charset=utf-8',
  '.srt': 'application/x-subrip',
};

const json = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
};

function readBody(req) {
  return new Promise((ok, fail) => {
    let raw = '';
    req.on('data', (d) => {
      raw += d;
      if (raw.length > 2e6) { fail(new Error('request body too large')); req.destroy(); }
    });
    req.on('end', () => {
      try { ok(raw ? JSON.parse(raw) : {}); } catch (e) { fail(new Error(`bad JSON: ${e.message}`)); }
    });
    req.on('error', fail);
  });
}

/** A profile dir from the request, checked to be one. Never trust the client. */
function profileDir(value) {
  if (!value) throw new Error('no profile dir given');
  const dir = resolve(value);
  if (!existsSync(join(dir, 'profile.mjs'))) {
    throw new Error(`${dir} is not a cofisample profile (no profile.mjs)`);
  }
  return dir;
}

function beatsPathFor(dir) {
  const src = readFileSync(join(dir, 'profile.mjs'), 'utf8');
  const m = /beats:\s*['"]([^'"]+)['"]/.exec(src);
  return resolve(dir, m ? m[1] : './beats.json');
}

/**
 * The profile's human startup steps. Uses the real loader rather than scraping
 * the source, so it matches exactly what the pipeline sees.
 */
async function startupFor(dir) {
  try {
    return (await loadProfile(dir)).startup;
  } catch {
    return [];   // a broken profile is reported by /api/status's other fields
  }
}

/**
 * The narration block a profile gives its TTS providers, or {} when there is
 * no profile — `local` reads its voices file from here, the rest ignore it.
 * A bad or missing profile must not fail the voice list; it should just come
 * back generic, the same way /api/devices never fails on a bad machine.
 */
async function narrationConfigFor(dir) {
  if (!dir) return {};
  try {
    return (await loadProfile(profileDir(dir))).narration || {};
  } catch (err) {
    console.error(`voices: could not load profile ${dir} — ${err.message}`);
    return {};
  }
}

/** Serve a file with Range support — video seeking needs 206s. */
function sendFile(req, res, file) {
  const size = statSync(file).size;
  const type = TYPES[extname(file)] || 'application/octet-stream';
  const range = req.headers.range;
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    const start = m[1] ? Number(m[1]) : 0;
    const end = m[2] ? Number(m[2]) : size - 1;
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
    // A stale tab mixed old HTML with new JS (or the reverse) and looked like
    // the server had disconnected. This is a local tool; never cache the UI.
    'cache-control': 'no-store',
  });
  createReadStream(file).pipe(res);
}

async function route(req, res, url) {
  const q = url.searchParams;

  // Registry: the app list, the lengths on offer, and managing both.
  if (await appsRoute(req, url, { res, json, readBody, q, root: ROOT })) return undefined;

  if (req.method === 'GET' && url.pathname === '/api/status') {
    const dir = profileDir(q.get('dir'));
    return json(res, 200, { ...statusFor(dir), startup: await startupFor(dir) });
  }
  if (req.method === 'GET' && url.pathname === '/api/devices') {
    // Profile-independent: what this machine can record from is a property of
    // the machine. Reported as {video,audio,error} rather than failing the
    // request, so a panel can say "no camera, and here is why" in place of the
    // pickers instead of showing empty ones that look like a loading state.
    try {
      return json(res, 200, { ...listDevices(), error: null });
    } catch (err) {
      console.error(`devices: ${err.message}`);
      return json(res, 200, { video: [], audio: [], error: err.message });
    }
  }
  if (req.method === 'GET' && url.pathname === '/api/voices') {
    // voiceReport never throws and never invents: an engine that cannot
    // enumerate answers [], which the picker reads as "type a name".
    // The cast rides along because it is narration config too, and this is
    // the endpoint that already has the profile's narration block open. It
    // must NOT go on /api/beats: that route answers beats.json verbatim and
    // PUTs it straight back, so an extra key there would be written into the
    // user's script.
    const narration = await narrationConfigFor(q.get('profile'));
    return json(res, 200, {
      providers: voiceReport(narration),
      cast: Object.keys(narration?.cast || {}),
    });
  }
  if (req.method === 'GET' && url.pathname === '/api/llm') {
    // Same shape as /api/devices: a property of the machine, never a 500.
    // Missed ports ride along so an empty list is "nothing answered", not a
    // blank picker that looks like the scan never ran.
    try {
      return json(res, 200, { ...await discoverLlms(), error: null });
    } catch (err) {
      console.error(`llm: ${err.message}`);
      return json(res, 200, { servers: [], missed: [], error: err.message });
    }
  }
  if (req.method === 'POST' && url.pathname === '/api/chat') {
    // In-process fetch to the URL the user typed. Not spawn — chat is not a
    // pipeline stage and must never go through argv allowlists.
    const body = await readBody(req);
    return handleChat({ json, res, body });
  }
  if (req.method === 'GET' && url.pathname === '/api/help') {
    return json(res, 200, helpPayload());
  }
  if (req.method === 'GET' && url.pathname === '/api/beats') {
    const dir = profileDir(q.get('dir'));
    return json(res, 200, JSON.parse(readFileSync(beatsPathFor(dir), 'utf8')));
  }
  if (req.method === 'PUT' && url.pathname === '/api/beats') {
    const body = await readBody(req);
    const dir = profileDir(body.dir);
    const spec = body.spec;
    // Validate before writing: a malformed beats.json breaks every later stage,
    // and this is the one route that can destroy hand-written work. The real
    // per-action validator (data/beats-validate.mjs) — the same one `doctor`
    // runs — catches what the ad hoc checks this used to do could not, such as
    // a `click` beat the panel spliced in with no selector.
    if (!spec?.video?.url) throw new Error('spec.video.url is required');
    if (!Array.isArray(spec.beats) || spec.beats.length === 0) throw new Error('spec.beats is empty');
    const profile = await loadProfile(dir);
    const { problems } = validateBeats(spec, {
      actions: Object.keys(resolveActions(profile.actions)),
      // null, not a guess: this route does not know which driver will run
      // these beats, and validateBeats skips the driver-specific checks rather
      // than assume browser.
      driver: null,
    });
    if (problems.length) throw new Error(problems.join('; '));
    // Kept as beats.json.bak, the same undo `script` and `fit` leave, and for
    // the same reason: the beat panel's ✕ removes a beat on one click and Save
    // makes that permanent, over captions and timings someone hand-wrote. The
    // copy is written BEFORE the overwrite, so an interrupted save leaves the
    // original recoverable rather than a truncated file and no copy of it.
    const path = beatsPathFor(dir);
    const backup = `${path}${BACKUP_SUFFIX}`;
    if (existsSync(path)) copyFileSync(path, backup);
    writeFileSync(path, `${JSON.stringify(spec, null, 2)}\n`);
    // A beat was added or removed, not just retimed or recaptioned: work/base
    // was recorded against the OLD beat list, so it no longer belongs to this
    // one — same rule capture.mjs enforces on the way in, applied here on the
    // way out instead of waiting for a later stage to refuse a mismatch.
    const shed = body.structural ? shedCut(dir).removed : [];
    return json(res, 200, { ok: true, beats: spec.beats.length, backup, shed });
  }
  if (req.method === 'POST' && url.pathname === '/api/probe') {
    const { url: raw, width, height, settle, driver } = await readBody(req);
    if (!raw) throw new Error('url is required');
    // The same check `--url` gets. Connect's field arrives prefilled, so the
    // shape that reaches here is a paste around http://localhost:3000, and
    // Chromium's ERR_NAME_NOT_RESOLVED names neither half of it.
    const target = parseAppUrl(raw);
    // `settle` arrives in seconds from the UI, same units as the --settle flag.
    let ms;
    if (settle != null && settle !== '') {
      const secs = Number(settle);
      if (!Number.isFinite(secs) || secs < 0) {
        throw new Error(`settle must be a number of seconds (got "${settle}")`);
      }
      ms = Math.round(secs * 1000);
    }
    return json(res, 200, await probeTarget(target, {
      withShot: true, width, height, settleMs: ms, driver,
    }));
  }
  if (req.method === 'POST' && url.pathname === '/api/beat-candidates') {
    const { dir, beforeIndex } = await readBody(req);
    const pdir = profileDir(dir);
    const profile = await loadProfile(pdir);
    // Reads beats.json itself rather than trusting a client-sent array, so this
    // probes against the canonical saved order — same trust boundary as
    // GET /api/beats.
    const spec = JSON.parse(readFileSync(beatsPathFor(pdir), 'utf8'));
    const idx = Number(beforeIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx > spec.beats.length) {
      throw new Error(`beforeIndex out of range (got "${beforeIndex}")`);
    }
    return json(res, 200, await replayAndProbe(profile, spec.beats, idx, { withShot: true }));
  }
  if (req.method === 'POST' && url.pathname === '/api/run') {
    const { dir, stage, args } = await readBody(req);
    return runStage(res, profileDir(dir), stage, args, json);
  }

  // The rendered video, from the profile's dist.
  if (url.pathname.startsWith('/dist/')) {
    const dir = profileDir(q.get('dir'));
    const file = join(dir, 'dist', url.pathname.slice('/dist/'.length));
    if (!file.startsWith(join(dir, 'dist')) || !existsSync(file)) {
      res.writeHead(404).end('not found');
      return undefined;
    }
    return sendFile(req, res, file);
  }

  // Modules the UI imports so it cannot grow a second copy of the rule: the
  // beat-path mapper, the SSE parser, and the hold/action-cost constants that
  // fit.mjs and capture pace by. Both branches added to this list separately —
  // serving one nothing asks for is free, missing one that is asked for is a
  // broken page.
  const coreWeb = {
    '/compute/explore/tour-map.mjs': join(ROOT, 'compute', 'explore', 'tour-map.mjs'),
    '/compute/plan/duration.mjs': join(ROOT, 'compute', 'plan', 'duration.mjs'),
    '/compute/llm/chat-parse.mjs': join(ROOT, 'compute', 'llm', 'chat-parse.mjs'),
  };
  if (coreWeb[url.pathname]) return sendFile(req, res, coreWeb[url.pathname]);

  // Static UI.
  const rel = url.pathname === '/' ? '/index.html' : url.pathname;
  const file = join(WEB, rel);
  if (!file.startsWith(WEB) || !existsSync(file) || statSync(file).isDirectory()) {
    res.writeHead(404).end(`404 ${rel}`);
    return undefined;
  }
  return sendFile(req, res, file);
}

/**
 * @param opts.explicit  the port came from --port, so do not move off it
 * @returns the server; `server.ready` resolves with the port actually bound
 */
export function startServer({ port = 4180, log = console.log, explicit = false } = {}) {
  // The port is not known until the bind succeeds, so anything that needs it
  // reads `bound` rather than closing over the requested value.
  let bound = port;
  const onRequest = (req, res) => {
    let url;
    try {
      url = new URL(req.url, `http://localhost:${bound}`);
    } catch {
      res.writeHead(400).end('bad request');
      return;
    }
    route(req, res, url).catch((err) => {
      // Every failure is reported, never swallowed — the UI shows these verbatim.
      log(`  ✗ ${req.method} ${url.pathname}: ${err.message}`);
      if (!res.headersSent) json(res, 400, { error: err.message });
      else res.end();
    });
  };
  const server = createServer(onRequest);
  // Localhost only: this API runs processes and writes files.
  // 127.0.0.1 *and* ::1, because browsers resolve localhost to ::1 first.
  server.ready = listenOnFreePort(server, { port, host: '127.0.0.1', explicit, log })
    .then(async (actual) => {
      bound = actual;
      try {
        server.v6 = await alsoListenIpv6(() => createServer(onRequest), actual);
      } catch (err) {
        server.close();
        throw err;
      }
      const close = server.close.bind(server);
      server.close = (cb) => {
        if (server.v6) server.v6.close();
        return close(cb);
      };
      log(`cofisample web → http://localhost:${actual}`);
      return actual;
    });
  return server;
}
