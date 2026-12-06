// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * An overlay nothing dismissed is the most expensive silent failure in capture.
 *
 * A tour of getbootstrap.com clicked Search, filmed the DocSearch modal — the
 * shot it wanted — and then never closed it. Eleven consecutive beats resolved
 * their element, passed every actionability check, and spent 15s each being
 * told `.DocSearch-Container intercepts pointer events`. The run exited 1 with
 * eleven missing scenes and no clue which of them was the first domino.
 *
 *   node --test compute/pipeline/click-cover.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describeCover, clearCover } from './click-cover.mjs';

/**
 * @param covers  what the hit test finds, once per call. `null` = clear.
 */
const fake = (covers) => {
  const seen = [];
  const page = {
    keyboard: { press: async (k) => seen.push(`press:${k}`) },
    waitForTimeout: async () => {},
  };
  let i = 0;
  const loc = {
    scrollIntoViewIfNeeded: async () => {},
    evaluate: async () => {
      const c = covers[Math.min(i, covers.length - 1)];
      i += 1;
      seen.push(`peek:${c ? c.what : 'clear'}`);
      return c;
    },
  };
  return { page, loc, seen, logged: [] };
};

test('nothing on top: the click is left alone and Escape is never pressed', async () => {
  const f = fake([null]);
  const got = await clearCover(f.page, f.loc, { log: (m) => f.logged.push(m) });
  assert.equal(got, null);
  assert.deepEqual(f.seen, ['peek:clear']);
});

test('a covered target is uncovered by one Escape, and the log names the overlay', async () => {
  const f = fake([{ what: 'div.DocSearch-Container', position: 'fixed' }, null]);
  const got = await clearCover(f.page, f.loc, {
    beat: { id: '40-to-3-3', label: 'Home' }, log: (m) => f.logged.push(m),
  });
  assert.equal(got, null, 'the target ended up clickable, so nothing is returned');
  assert.deepEqual(f.seen, ['peek:div.DocSearch-Container', 'press:Escape', 'peek:clear']);
  assert.match(f.logged.join('\n'), /DocSearch-Container/);
  assert.match(f.logged.join('\n'), /Home/);
});

test('Escape is pressed once, not in a loop, when it does not clear the overlay', async () => {
  const cover = { what: 'div.cookie-wall', position: 'fixed' };
  const f = fake([cover, cover]);
  const got = await clearCover(f.page, f.loc, {
    beat: { id: '40-to-3-3', label: 'Home' }, log: (m) => f.logged.push(m),
  });
  assert.deepEqual(got, cover, 'the caller is told what is still in the way');
  assert.equal(f.seen.filter((s) => s === 'press:Escape').length, 1);
});

test('an overlay Escape cannot shift is reported loudly, before the 15s timeout is spent', async () => {
  const cover = { what: 'div.cookie-wall', position: 'fixed' };
  const f = fake([cover, cover]);
  await clearCover(f.page, f.loc, {
    beat: { id: '40-to-3-3', label: 'Home' }, log: (m) => f.logged.push(m),
  });
  const said = f.logged.join('\n');
  assert.match(said, /cookie-wall/);
  assert.match(said, /40-to-3-3/);
  // Name the fix, not just the fault — this is the message a person reads when
  // eleven beats went missing.
  assert.match(said, /--refuse|refuse|dismiss|Escape/i);
});

/**
 * A hit test that throws must not take the beat down with it. The page can
 * navigate out from under `evaluate` — that is a lost hit test, not a lost
 * beat, and the click that follows is what decides.
 */
test('a hit test that throws is logged and treated as clear', async () => {
  const logged = [];
  const loc = {
    scrollIntoViewIfNeeded: async () => {},
    evaluate: async () => { throw new Error('Execution context was destroyed'); },
  };
  const page = { keyboard: { press: async () => { throw new Error('unreachable'); } },
    waitForTimeout: async () => {} };
  const got = await clearCover(page, loc, { beat: { id: 'x' }, log: (m) => logged.push(m) });
  assert.equal(got, null);
  assert.match(logged.join('\n'), /Execution context was destroyed/);
});

/**
 * describeCover is serialised into the browser by `locator.evaluate`, where
 * module scope does not exist. A module-level constant referenced inside is a
 * ReferenceError at capture time and a build error nowhere.
 */
test('describeCover is self-contained — it names nothing from module scope', () => {
  const src = describeCover.toString();
  const file = readFileSync(new URL('./click-cover.mjs', import.meta.url), 'utf8');
  for (const name of file.matchAll(/^(?:export\s+)?const\s+([A-Z_][A-Z0-9_]*)\s*=/gm)) {
    assert.ok(!new RegExp(`\\b${name[1]}\\b`).test(src),
      `describeCover references module-level ${name[1]}; declare it inside the function`);
  }
});
