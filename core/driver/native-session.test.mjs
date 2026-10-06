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
 *   node --test core/driver/native-session.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCursor } from './native-session.mjs';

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

test('a shim that refuses the greeting is killed, not left running', async () => {
  // openCursor throws before the caller holds a handle to close, so a shim it
  // leaves alive outlives the run. In this file that was a hang: the test that
  // spawned it could never exit.
  const pidFile = join(mkdtempSync(join(tmpdir(), 'cursor-shim-')), 'pid');
  await assert.rejects(() => openCursor(() => {}, fakeShim(`
    require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
    process.stdin.resume();
    process.stdout.write('err not trusted\\n');
  `)), /not trusted/);
  const pid = Number(readFileSync(pidFile, 'utf8'));
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let i = 0; i < 40 && alive(); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(alive(), false, `shim ${pid} is still running after the greeting failed`);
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
    timeoutMs: 500,
  });
  try {
    await assert.rejects(() => cursor.click(1, 2), /did not answer/);
    const pos = await cursor.position();
    assert.equal(pos, 'whatever');
  } finally {
    cursor.close();
  }
});
