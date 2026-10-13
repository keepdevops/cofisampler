// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Bind a server to a port that is actually free.
 *
 * Both of cofisample's servers had the same defect: they called `listen()` on a
 * fixed default and, when something already held it, died on an unhandled
 * 'error' event with a raw Node stack trace —
 *
 *     Error: listen EADDRINUSE: address already in use 127.0.0.1:4180
 *         at Server.setupListenHandle [as _listen2] (node:net:2008:16)
 *
 * There is nothing in that for a person to act on, and the cause is usually
 * mundane: a second cofisample in another terminal, a previous run that has not
 * let go of the socket yet, or an unrelated dev server. None of those are
 * reasons to refuse to start — the port a preview server happens to sit on is
 * an implementation detail, not a thing anyone chose.
 *
 * So: try the requested port, and if it is taken walk forward until one is
 * free, reporting the move. An explicitly requested port is different — asking
 * for --port 8080 and silently getting 8081 would break whatever was pointed at
 * 8080 — so that case fails loudly instead.
 *
 * Bind is IPv4 `127.0.0.1` plus, separately, `::1`. `localhost` resolves to
 * `::1` first; an IPv4-only listen looks like the browser disconnected.
 */

/** How many ports to try past the default before giving up. */
export const SCAN = 20;

/**
 * Listen, moving past ports that are taken.
 *
 * @param server   a node http.Server that has NOT been listened on yet
 * @param opts { port, host, span, explicit, log }
 *   port      the port to try first
 *   host      default '127.0.0.1' — these servers run pipeline stages and
 *             write files, which is not something to expose
 *   explicit  the caller asked for this exact port, so do not move off it
 * @returns Promise<number> the port actually bound
 * @throws naming the fix — never a bare EADDRINUSE stack
 */
export function listenOnFreePort(server, opts = {}) {
  const first = Number(opts.port);
  const host = opts.host || '127.0.0.1';
  const span = Number(opts.span ?? SCAN);
  const log = opts.log || (() => {});

  if (!Number.isInteger(first) || first < 1 || first > 65535) {
    return Promise.reject(new Error(`listen: ${opts.port} is not a port number`));
  }

  return new Promise((resolve, reject) => {
    let port = first;

    const onError = (err) => {
      if (err.code !== 'EADDRINUSE') {
        server.removeListener('error', onError);
        reject(new Error(`listen: cannot bind ${host}:${port} — ${err.message}`));
        return;
      }

      // An explicitly requested port is a decision, not a default. Moving off
      // it would point the browser somewhere the user did not ask for.
      if (opts.explicit) {
        server.removeListener('error', onError);
        reject(new Error(
          `listen: ${host}:${port} is already in use.\n`
          + '  Something else is on that port — stop it, or pass a different --port.'));
        return;
      }

      port += 1;
      if (port > first + span) {
        server.removeListener('error', onError);
        reject(new Error(
          `listen: ports ${first}-${first + span} on ${host} are all in use.\n`
          + '  Pass --port with one that is free.'));
        return;
      }
      server.listen(port, host);
    };

    server.on('error', onError);
    server.once('listening', () => {
      server.removeListener('error', onError);
      holdOpen(server);
      if (port !== first) {
        log(`  · ${first} was busy — using ${port} instead`);
      }
      resolve(port);
    });

    server.listen(port, host);
  });
}

/**
 * Node's default `requestTimeout` is 300s. SSE `/api/run` and in-process
 * `/api/connect` tours routinely exceed that; the socket drop looks like the
 * browser disconnected, and `res.on('close')` then SIGTERMs a capture mid-run.
 * `headersTimeout` rides along — 0 means "do not invent a deadline".
 */
export function holdOpen(server) {
  server.requestTimeout = 0;
  server.headersTimeout = 0;
}

/** Bind an already-created server to an exact host:port, no hopping. */
function listenExact(server, port, host) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.removeListener('error', onError);
      reject(err);
    };
    server.once('error', onError);
    server.once('listening', () => {
      server.removeListener('error', onError);
      resolve(port);
    });
    server.listen(port, host);
  });
}

/**
 * Bind `::1` on the same port as IPv4 so `http://localhost:…` works.
 *
 * Browsers resolve `localhost` to `::1` first. An IPv4-only listen looks like
 * a disconnect. Failing to bind here is fatal — returning null used to leave
 * the server "up" on 127.0.0.1 while every localhost tab refused.
 *
 * @param create  () => http.Server with the same request handler
 * @returns the IPv6 server
 */
export async function alsoListenIpv6(create, port) {
  const v6 = create();
  holdOpen(v6);
  try {
    await listenExact(v6, port, '::1');
    return v6;
  } catch (err) {
    v6.close();
    if (err.code === 'EADDRINUSE') {
      throw new Error(
        `listen: [::1]:${port} is already in use.\n`
        + '  localhost resolves here first — stop whatever is on it, or pass --port.');
    }
    throw new Error(
      `listen: cannot bind [::1]:${port} — ${err.message}\n`
      + `  Open http://127.0.0.1:${port}/ rather than http://localhost:${port}/`);
  }
}
