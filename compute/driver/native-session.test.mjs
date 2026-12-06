// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The cursor shim's line protocol, when the child dies.
 *
 * A hung click used to reject after 15s and then write `quit` into a closed
 * pipe. Node emits `error` on that write (EPIPE), and with no listener the
 * whole web UI process died — Connect's failure took :4180 down with it.
 *
 * Raise used to go down the same stdin as click. If Accessibility blocked the
 * shim, JS swallowed the raise timeout, System Events "succeeded", and the
 * click waited 15s on a process that was never going to read it.
 *
 *   node --test compute/driver/native-session.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openCursor } from './native-session.mjs';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fakeShim = (body) => ({
  bin: process.execPath,
  args: ['-e', body],
});

test('a shim that exits mid-click rejects the command instead of crashing with EPIPE', async () => {
  const cursor = await openCursor(() => {}, fakeShim(`
    process.stdin.resume();
    process.stdout.write('ok ready\\n');
    process.stdin.on('data', () => process.exit(0));
  `));
  try {
    await assert.rejects(() => cursor.click(490, 522), /exited|EPIPE|pipe closed|did not answer/);
  } finally {
    cursor.close();
  }
});

test('raise does not occupy the shim, so a click still answers when AX raise would hang', async () => {
  // The Connect failure: "the cursor shim did not answer click 490 522 in 15s".
  // press() raises then clicks on the SAME stdin session. Swift raise() talks
  // to Accessibility on that one thread; if AX blocks, stdin is not read, JS
  // times out, System Events "succeeds", and the click waits 15s on a shim
  // that never looks at it. A raise that never uses the shim cannot do that.
  const cursor = await openCursor(() => {}, {
    bringForward: () => ({ status: 0 }),
    ...fakeShim(`
    process.stdin.resume();
    process.stdout.write('ok ready\\n');
    process.stdin.on('data', (d) => {
      const s = String(d);
      if (s.includes('quit')) { process.exit(0); return; }
      if (s.startsWith('raise')) {
        process.stdin.pause();
        return;
      }
      if (s.startsWith('click')) process.stdout.write('ok 490 522\\n');
      else process.stdout.write('ok whatever\\n');
    });
  `),
    timeoutMs: 200,
  });
  try {
    await cursor.raise(42);
    assert.equal(await cursor.click(490, 522), '490 522');
  } finally {
    cursor.close();
  }
});

test('returning a walk from try/finally without awaiting it SIGTERMs the shim mid-click', async () => {
  // exploreLive was `return exploreNative(...)` inside try/finally cursor.close().
  // An async function runs finally as soon as that inner promise is *returned*,
  // not when it settles — so the first click saw SIGTERM and the tour died at
  // lap 1 with nothing on screen. `return await` is what waits.
  const cursor = await openCursor(() => {}, {
    ...fakeShim(`
    process.stdin.resume();
    process.stdout.write('ok ready\\n');
    process.stdin.on('data', (d) => {
      const s = String(d);
      if (s.includes('quit')) { process.exit(0); return; }
      if (s.startsWith('click')) {
        setTimeout(() => process.stdout.write('ok 1 2\\n'), 40);
        return;
      }
      process.stdout.write('ok whatever\\n');
    });
  `),
    timeoutMs: 500,
  });
  const walk = async () => {
    await new Promise((r) => setTimeout(r, 20));
    return cursor.click(1, 2);
  };
  await assert.rejects(async () => {
    try {
      return walk();
    } finally {
      cursor.close();
    }
  }, /SIGTERM|exited|pipe closed/);
});

test('awaiting the walk before close lets the click finish', async () => {
  const cursor = await openCursor(() => {}, {
    ...fakeShim(`
    process.stdin.resume();
    process.stdout.write('ok ready\\n');
    process.stdin.on('data', (d) => {
      const s = String(d);
      if (s.includes('quit')) { process.exit(0); return; }
      if (s.startsWith('click')) {
        setTimeout(() => process.stdout.write('ok 1 2\\n'), 20);
        return;
      }
      process.stdout.write('ok whatever\\n');
    });
  `),
    timeoutMs: 500,
  });
  try {
    const walk = async () => cursor.click(1, 2);
    const out = await (async () => {
      try {
        return await walk();
      } finally {
        cursor.close();
      }
    })();
    assert.equal(out, '1 2');
  } catch (err) {
    cursor.close();
    throw err;
  }
});

test('a timed-out command is dropped from the queue so a later reply is not stolen', async () => {
  const cursor = await openCursor(() => {}, {
    ...fakeShim(`
    process.stdin.resume();
    process.stdout.write('ok ready\\n');
    process.stdin.on('data', (d) => {
      const s = String(d);
      if (s.includes('quit')) { process.exit(0); return; }
      if (s.startsWith('click')) return;
      process.stdout.write('ok whatever\\n');
    });
  `),
    timeoutMs: 80,
  });
  try {
    await assert.rejects(() => cursor.click(1, 2), /did not answer/);
    const pos = await cursor.position();
    assert.equal(pos, 'whatever');
  } finally {
    cursor.close();
  }
});

/* ── the ready handshake ─────────────────────────────────────────────────── */

const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};
const until = async (ok, ms = 3000) => {
  const end = Date.now() + ms;
  while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  return ok();
};

test('a shim that never says ready is killed, not left reading stdin forever', async () => {
  // It was left alive: openCursor rejected before returning a cursor, so no
  // caller could close it, and the stray child held `npm test` open for good.
  const pidFile = join(mkdtempSync(join(tmpdir(), 'cofi-shim-')), 'pid');
  let pid;
  try {
    await assert.rejects(() => openCursor(() => {}, {
      ...fakeShim(`
        require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
        process.stdin.resume();
      `),
      timeoutMs: 100,
      readyTimeoutMs: 300,
    }));
    assert.ok(await until(() => existsSync(pidFile)), 'the fake shim never started');
    pid = Number(readFileSync(pidFile, 'utf8'));
    assert.ok(await until(() => !alive(pid)), `shim pid ${pid} is still running`);
  } finally {
    if (pid && alive(pid)) process.kill(pid, 'SIGKILL');   // never leak it from the test either
  }
});

test('starting up is not held to the per-command timeout', async () => {
  // A shim slower to launch than one click is allowed to take is not stuck.
  // node -e alone took over 80ms here, which is how the queue test hung.
  const cursor = await openCursor(() => {}, {
    ...fakeShim(`
      process.stdin.resume();
      setTimeout(() => process.stdout.write('ok ready\\n'), 250);
      process.stdin.on('data', (d) => {
        if (String(d).includes('quit')) { process.exit(0); return; }
        process.stdout.write('ok here\\n');
      });
    `),
    timeoutMs: 80,
  });
  try {
    assert.equal(await cursor.position(), 'here');
  } finally {
    cursor.close();
  }
});

test('a shim that never starts says so, instead of blaming a stuck mouse event', async () => {
  const err = await openCursor(() => {}, {
    ...fakeShim('process.stdin.resume();'),
    readyTimeoutMs: 300,
  }).catch((e) => e);
  assert.ok(err instanceof Error);
  assert.match(err.message, /did not start/);
  assert.doesNotMatch(err.message, /"null"|mouse event/);
});
