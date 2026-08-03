/**
 * The web UI's server: a small JSON API over the same core the wizard uses.
 *
 * Nothing app-specific lives here either — every route works off the registry, a
 * live probe, or a profile directory. It is deliberately localhost-only: it runs
 * pipeline stages and writes files, which is not something to expose.
 *
 * Routes
 *   GET  /api/apps                     registered applications
 *   POST /api/probe    {url,settle?}   look at a URL (screenshot + handles)
 *   POST /api/connect  {url,name,dir}  probe + scaffold + register
 *   GET  /api/beats?dir=              the profile's beats
 *   PUT  /api/beats    {dir,spec}      overwrite them (validated)
 *   GET  /api/status?dir=             work/ + dist/ state
 *   GET  /api/devices                 cameras and microphones this machine has
 *   POST /api/run      {dir,stage,args?}  run a stage, streaming its log as SSE
 *   GET  /dist/*?dir=                 the rendered video, Range-capable
 */

import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, statSync, createReadStream } from 'node:fs';
import { join, resolve, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listApps, addApp } from './registry.mjs';
import { loadProfile } from './profile.mjs';
import { probeUrl } from './probe.mjs';
import { scaffoldProfile } from './scaffold.mjs';
import { statusFor } from './server-status.mjs';
import { runStage } from './server-run.mjs';
import { listDevices } from './present-devices.mjs';
import { listenOnFreePort } from './listen.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const WEB = join(ROOT, 'web');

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
    throw new Error(`${dir} is not a herocap profile (no profile.mjs)`);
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
    });
    createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { 'content-type': type, 'content-length': size, 'accept-ranges': 'bytes' });
  createReadStream(file).pipe(res);
}

async function route(req, res, url) {
  const q = url.searchParams;

  if (req.method === 'GET' && url.pathname === '/api/apps') {
    return json(res, 200, listApps());
  }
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
  if (req.method === 'GET' && url.pathname === '/api/beats') {
    const dir = profileDir(q.get('dir'));
    return json(res, 200, JSON.parse(readFileSync(beatsPathFor(dir), 'utf8')));
  }
  if (req.method === 'PUT' && url.pathname === '/api/beats') {
    const body = await readBody(req);
    const dir = profileDir(body.dir);
    const spec = body.spec;
    // Validate before writing: a malformed beats.json breaks every later stage,
    // and this is the one route that can destroy hand-written work.
    if (!spec?.video?.url) throw new Error('spec.video.url is required');
    if (!Array.isArray(spec.beats) || spec.beats.length === 0) throw new Error('spec.beats is empty');
    for (const b of spec.beats) {
      if (!b.id || !b.action) throw new Error(`every beat needs id and action (got ${JSON.stringify(b).slice(0, 60)})`);
    }
    writeFileSync(beatsPathFor(dir), `${JSON.stringify(spec, null, 2)}\n`);
    return json(res, 200, { ok: true, beats: spec.beats.length });
  }
  if (req.method === 'POST' && url.pathname === '/api/probe') {
    const { url: target, width, height, settle } = await readBody(req);
    if (!target) throw new Error('url is required');
    // `settle` arrives in seconds from the UI, same units as the --settle flag.
    let ms;
    if (settle != null && settle !== '') {
      const secs = Number(settle);
      if (!Number.isFinite(secs) || secs < 0) {
        throw new Error(`settle must be a number of seconds (got "${settle}")`);
      }
      ms = Math.round(secs * 1000);
    }
    return json(res, 200, await probeUrl(target, {
      withShot: true, width, height, settleMs: ms,
    }));
  }
  if (req.method === 'POST' && url.pathname === '/api/connect') {
    const body = await readBody(req);
    if (!body.url) throw new Error('url is required');
    const name = body.name || new URL(body.url).hostname.replace(/[^a-z0-9]+/gi, '-');
    const dir = resolve(body.dir || join(ROOT, 'profiles', name));
    // Answered as structured data, not just a message, because the UI can
    // offer the only two useful next moves — open what is there, or overwrite
    // it — and both need the directory. scaffoldProfile still refuses on its
    // own; this is so the refusal arrives with somewhere to go.
    if (!body.force) {
      const clash = ['profile.mjs', 'beats.json'].filter((f) => existsSync(join(dir, f)));
      if (clash.length > 0) {
        return json(res, 409, {
          error: `${name} already exists — ${clash.join(' and ')} in ${dir}`,
          exists: true, dir, name, clash,
        });
      }
    }
    const probe = body.probe || await probeUrl(body.url, {});
    const out = scaffoldProfile({ dir, name, probe, force: !!body.force });
    const entry = addApp(out.dir, name);
    return json(res, 200, { ...entry, notes: out.notes, beats: out.beats.length });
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
  const server = createServer((req, res) => {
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
  });
  // Localhost only: this API runs processes and writes files.
  server.ready = listenOnFreePort(server, { port, host: '127.0.0.1', explicit, log })
    .then((actual) => {
      bound = actual;
      log(`herocap web → http://localhost:${actual}`);
      return actual;
    });
  return server;
}
