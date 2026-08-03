/**
 * Bind a server to a port that is actually free.
 *
 * Both of herocap's servers had the same defect: they called `listen()` on a
 * fixed default and, when something already held it, died on an unhandled
 * 'error' event with a raw Node stack trace —
 *
 *     Error: listen EADDRINUSE: address already in use 127.0.0.1:4180
 *         at Server.setupListenHandle [as _listen2] (node:net:2008:16)
 *
 * There is nothing in that for a person to act on, and the cause is usually
 * mundane: a second herocap in another terminal, a previous run that has not
 * let go of the socket yet, or an unrelated dev server. None of those are
 * reasons to refuse to start — the port a preview server happens to sit on is
 * an implementation detail, not a thing anyone chose.
 *
 * So: try the requested port, and if it is taken walk forward until one is
 * free, reporting the move. An explicitly requested port is different — asking
 * for --port 8080 and silently getting 8081 would break whatever was pointed at
 * 8080 — so that case fails loudly instead.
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
      if (port !== first) {
        log(`  · ${first} was busy — using ${port} instead`);
      }
      resolve(port);
    });

    server.listen(port, host);
  });
}
