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
 *   POST /api/run      {dir,stage}    run a stage, streaming its log as SSE
 *   GET  /dist/*?dir=                 the rendered video, Range-capable
 */

import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, statSync, createReadStream } from 'node:fs';
import { join, resolve, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { listApps, addApp } from './registry.mjs';
import { loadProfile } from './profile.mjs';
import { probeUrl } from './probe.mjs';
import { scaffoldProfile } from './scaffold.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const WEB = join(ROOT, 'web');
const CLI = join(ROOT, 'cli.mjs');

const STAGES = ['doctor', 'capture', 'degap', 'overlay', 'narrate', 'render', 'build'];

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

function statusFor(dir) {
  const work = join(dir, 'work');
  const tlPath = join(work, 'timeline.json');
  let timeline = null;
  if (existsSync(tlPath)) {
    try {
      const t = JSON.parse(readFileSync(tlPath, 'utf8'));
      timeline = {
        beats: t.beats?.length ?? 0,
        duration: t.duration ?? null,
        degapped: t.degapped === true,
        gaps: (t.gaps || []).length,
        deadAir: (t.gaps || []).reduce((a, g) => a + (g.to - g.from), 0),
        failures: (t.failures || []).map((f) => f.id),
      };
    } catch (err) {
      // Not fatal — a status call during a capture can catch a half-written
      // file — but silence here reads as "this profile has no timeline".
      console.error(`status: ${tlPath} is unreadable — ${err.message}`);
    }
  }
  const has = (p) => existsSync(join(dir, p));
  return {
    dir,
    timeline,
    narration: narrationFor(work),
    files: {
      base: has('work/base.webm'),
      cut: has('work/base.degapped.mp4'),
      mp4: has('dist/hero.mp4'),
      webm: has('dist/hero.webm'),
      // The AV1 cut is optional (it needs libsvtav1) and the manifest is what
      // tells a viewer which encodes exist at all — both are reported so the UI
      // can play the smallest one instead of assuming webm is the best there is.
      av1: has('dist/hero.av1.webm'),
      manifest: has('dist/manifest.json'),
      // Narration is opt-in, so all three are routinely absent. Reported rather
      // than inferred from each other: `render --no-audio` leaves the track on
      // disk beside a deliberately silent encode, and the subtitles are written
      // even when the audio is not wanted.
      narration: has('work/narration.m4a'),
      srt: has('dist/hero.srt'),
      vtt: has('dist/hero.vtt'),
    },
  };
}

/**
 * What `narrate` actually produced, from its own report.
 *
 * Which voice spoke a video is not derivable from the files — hero.mp4 carries
 * an AAC track whoever made it — so without this the browser can only say
 * "there is audio", not "it is Kokoro" or "two lines are running long".
 */
function narrationFor(work) {
  const path = join(work, 'narration.json');
  if (!existsSync(path)) return null;
  try {
    const r = JSON.parse(readFileSync(path, 'utf8'));
    return {
      provider: r.provider ?? null,
      voice: r.voice ?? null,
      rate: r.rate ?? null,
      duration: r.duration ?? null,
      cues: (r.cues || []).length,
      overruns: r.overruns || [],
    };
  } catch (err) {
    console.error(`status: ${path} is unreadable — ${err.message}`);
    return null;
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

/** Run a pipeline stage, streaming stdout/stderr to the browser as SSE. */
function runStage(res, dir, stage) {
  if (!STAGES.includes(stage)) return json(res, 400, { error: `unknown stage "${stage}"` });
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  const child = spawn(process.execPath, [CLI, stage, '--profile', dir], { cwd: dir });
  let tail = '';
  const pump = (buf) => {
    tail += buf.toString();
    const lines = tail.split('\n');
    tail = lines.pop();
    for (const line of lines) send('log', line);
  };
  child.stdout.on('data', pump);
  child.stderr.on('data', pump);
  child.on('error', (err) => { send('log', `failed to start: ${err.message}`); send('done', { code: -1 }); res.end(); });
  child.on('close', (code) => {
    if (tail) send('log', tail);
    send('done', { code, status: statusFor(dir) });
    res.end();
  });
  // A closed tab should not leave a capture running forever.
  res.on('close', () => { if (!child.killed) child.kill('SIGTERM'); });
  return undefined;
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
    const { dir, stage } = await readBody(req);
    return runStage(res, profileDir(dir), stage);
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

export function startServer({ port = 4180, log = console.log } = {}) {
  const server = createServer((req, res) => {
    let url;
    try {
      url = new URL(req.url, `http://localhost:${port}`);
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
  server.listen(port, '127.0.0.1', () => {
    log(`herocap web → http://localhost:${port}`);
  });
  return server;
}
