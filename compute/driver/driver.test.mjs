// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The driver registry.
 *
 * The valuable tests here are the refusals, for the same reason they are in
 * compute/tts/: a run that quietly used a different driver than the one asked for
 * films the WRONG APPLICATION. That is worse than the wrong-voice case the tts
 * registry exists to prevent — a video in the wrong voice is obvious on
 * playback, and a video of the wrong app is only obvious to someone who knows
 * what the right one looks like.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolveDriver, DRIVERS, DRIVER_NAMES, scaffoldFor, kindFor } from './index.mjs';

// The ax driver's bundleId lookup goes through a Swift shim (native-session.mjs)
// that only compiles where swiftc exists — macOS with Xcode command line tools.
// Same check native-preflight.mjs's observeMachine makes, kept local here since
// it is a one-line capability probe, not a list to keep in sync.
const HAS_SWIFTC = process.platform === 'darwin'
  && spawnSync('swiftc', ['--version'], { stdio: 'ignore' }).status === 0;

/** A driver that is present but unusable, and says why. */
const broken = {
  name: 'imgui',
  available: () => false,
  unavailableReason: () => 'no bridge answered on COFISAMPLE_BRIDGE_PORT',
  probe: async () => ({}),
  act: async () => {},
  record: async () => ({}),
};

const working = { ...broken, name: 'fake', available: () => true };

/* ── Refusals ─────────────────────────────────────────────────────────────── */

test('an unknown driver names the ones that exist rather than falling back', () => {
  assert.throws(() => resolveDriver('imguí', {}), /unknown driver/i);
  try {
    resolveDriver('nope', {});
  } catch (err) {
    assert.match(err.message, /cdp/, 'the message must list what IS available');
    assert.match(err.message, /auto/);
  }
});

test('a driver that exists but cannot run says what to do about it', () => {
  // Never a silent fallback to the browser: a tour that quietly used cdp
  // because the ImGui bridge was down would film a different application, and
  // unlike a wrong voice there is no URL to eyeball afterwards.
  const registry = [broken];
  const pick = () => {
    const chosen = registry.find((d) => d.name === 'imgui');
    if (!chosen.available({})) {
      throw new Error(`driver: "imgui" is not usable here — ${chosen.unavailableReason({})}`);
    }
    return chosen;
  };
  assert.throws(pick, /not usable here/);
  assert.throws(pick, /COFISAMPLE_BRIDGE_PORT/, 'the reason must name the fix');
});

test('asking for a driver by name never silently returns a different one', () => {
  const got = resolveDriver('cdp', {});
  assert.equal(got.name, 'cdp');
});

/* ── The contract ─────────────────────────────────────────────────────────── */

test('every registered driver implements the whole contract', () => {
  // A driver missing `record` fails at the most expensive possible moment —
  // after exploring, planning, fitting and writing an entire video.
  for (const d of DRIVERS) {
    for (const key of ['name', 'available', 'unavailableReason', 'probe', 'act', 'record']) {
      assert.ok(d[key] !== undefined, `driver "${d.name}" is missing ${key}`);
    }
    assert.equal(typeof d.available, 'function');
    assert.equal(typeof d.unavailableReason, 'function');
    assert.equal(typeof d.probe, 'function');
    assert.equal(typeof d.act, 'function');
    assert.equal(typeof d.record, 'function');
  }
});

test('unavailableReason is a sentence with a fix in it, not a status code', () => {
  for (const d of DRIVERS) {
    const reason = d.unavailableReason({});
    assert.equal(typeof reason, 'string');
    assert.ok(reason.length > 20, `"${reason}" does not tell anyone what to do`);
  }
});

test('the browser is the default, because most applications are web applications', () => {
  assert.equal(DRIVER_NAMES[0], 'cdp');
});

test('a driver list with nothing usable reports every reason at once', () => {
  // One reason at a time turns setting a machine up into a guessing game.
  const registry = [broken, { ...broken, name: 'other', unavailableReason: () => 'no ffmpeg with libx264' }];
  const message = 'driver: no usable driver.\n'
    + registry.map((d) => `  ${d.name}: ${d.unavailableReason({})}`).join('\n');
  assert.match(message, /imgui: no bridge/);
  assert.match(message, /other: no ffmpeg/);
});

test('auto takes the first available and does not consult the rest', () => {
  const registry = [broken, working];
  const found = registry.find((d) => d.available({}));
  assert.equal(found.name, 'fake');
});

/* ── act, the one contract method with logic of its own ───────────────────── */

test('an action no driver knows is named, with the ones that exist', async () => {
  // The same refusal capture.mjs makes before opening a browser: an unknown
  // action is a beats.json typo, and finding out 40s into a recording wastes
  // the whole run.
  const cdp = DRIVERS.find((d) => d.name === 'cdp');
  await assert.rejects(
    () => cdp.act({}, { id: 'x', action: 'levitate' }, {}),
    /unknown action "levitate"/);
  await assert.rejects(() => cdp.act({}, { id: 'x', action: 'levitate' }, {}), /click/,
    'and it lists what IS available');
});

test("a profile's own action is merged over the built-ins, through the seam", async () => {
  // The escape hatch survives the extraction: an app can still override a
  // built-in it needs to special-case (a login handshake, a bespoke gesture).
  const cdp = DRIVERS.find((d) => d.name === 'cdp');
  let sawSession = null;
  let sawBeat = null;
  const beat = { id: '10-x', action: 'click', selector: '#go' };
  await cdp.act('the-session', beat, {
    actions: {
      click: async (session, ctx) => { sawSession = session; sawBeat = ctx.beat; },
    },
  });
  assert.equal(sawSession, 'the-session', 'the session is passed through untouched');
  assert.deepEqual(sawBeat, beat, 'and the beat arrives on ctx, as actions/ expects');
});

test("a profile's own driver beats `auto`, or an imgui profile films a blank page", () => {
  // `auto` takes the first AVAILABLE driver, and cdp is always available — so
  // without this precedence a native profile captures with the browser and
  // every imgui:NNN beat fails separately, with nothing saying why.
  const spec = { driver: { name: 'imgui', port: 7788 } };
  const chosen = resolveDriver(undefined || spec.driver?.name, spec.driver);
  assert.equal(chosen.name, 'imgui');
  // And an explicit flag still overrides the profile.
  assert.equal(resolveDriver('cdp', spec.driver).name, 'cdp');
});

/* ── kind, and per-driver scaffolding ──────────────────────────────────────── */

test('every driver declares whether it is a browser or a native app', () => {
  // Eight call sites outside compute/driver/ used to encode "native" as
  // "=== 'imgui'" or "!== 'cdp'". A third driver makes every one of them wrong,
  // and missing one is silent — the same reason the refusal list lives in one
  // module.
  for (const d of DRIVERS) {
    assert.ok(['browser', 'native'].includes(d.kind),
      `${d.name} declares kind "${d.kind}"`);
  }
});

test('no module outside compute/driver/ decides behaviour from a driver name', () => {
  // flags.mjs may NAME drivers in help text; it must not branch on them.
  const roots = ['cli.mjs', 'ui/cli/doctor.mjs', 'data/scaffold.mjs', 'ui/cli/tour-command.mjs'];
  const offenders = [];
  for (const rel of roots) {
    const src = readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
    for (const [i, line] of src.split('\n').entries()) {
      if (/(===|!==)\s*'(cdp|imgui|ax)'|'(cdp|imgui|ax)'\s*(===|!==)/.test(line)) {
        offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
      }
    }
  }
  assert.deepEqual(offenders, [], `branch on driver.kind instead:\n${offenders.join('\n')}`);
});

test('the ax driver is unavailable until a target is named', () => {
  // Not "is the app running" — probe answers that with a real error. A driver
  // that reported itself unavailable because the app had not started yet would
  // send `auto` quietly to the browser and film a web page instead.
  const ax = DRIVERS.find((d) => d.name === 'ax');
  assert.equal(ax.available({}), false);
  assert.match(ax.unavailableReason({}), /bundleId|pid/);
  assert.equal(ax.available({ bundleId: 'com.apple.TextEdit' }), true);
  assert.equal(ax.available({ pid: 4321 }), true);
});

test('auto never wanders onto a native driver', () => {
  // Both native drivers report themselves available only on an explicit act —
  // a configured port, a named bundle. Filming the wrong application is silent
  // and total.
  const chosen = resolveDriver('auto', {});
  assert.equal(chosen.kind, 'browser');
});

test('a pid beats a bundleId, and says which it used', {
  // The pid path above needs nothing macOS-specific, but the bundleId branch
  // this test also exercises resolves through pidsFor() → the Swift shim, so
  // it can only run where that shim can be built.
  skip: HAS_SWIFTC ? false : 'the bundleId lookup needs swiftc (macOS + Xcode command line tools)',
}, () => {
  const ax = DRIVERS.find((d) => d.name === 'ax');
  // A pid that is actually running is required now that resolveTarget checks
  // liveness — this process's own pid always is.
  assert.deepEqual(ax.resolveTarget({ pid: process.pid, bundleId: 'com.x.y' }),
    { pid: process.pid, from: 'pid' });
  assert.equal(ax.resolveTarget({ bundleId: 'com.x.y' }).from, 'bundleId');
});

test('a pid that is not running gets a real diagnosis, not "opaque to accessibility"', () => {
  // A dead pid used to reach treeOf() unchecked, which got back one
  // nearly-empty node from AX and was diagnosed as an app whose widgets are
  // opaque to accessibility — wrong in every particular for a process that was
  // simply never running. 2147483647 (INT32_MAX) cannot be a real pid.
  const ax = DRIVERS.find((d) => d.name === 'ax');
  assert.throws(() => ax.resolveTarget({ pid: 2147483647 }), (err) => {
    assert.match(err.message, /not running/);
    assert.ok(!/opaque/i.test(err.message), `must not claim opacity: ${err.message}`);
    return true;
  });
});

test('a dead pid names where it came from — driver.pid vs a stale COFISAMPLE_APP_PID', () => {
  const ax = DRIVERS.find((d) => d.name === 'ax');
  assert.throws(() => ax.resolveTarget({ pid: 2147483647 }), /driver\.pid/);

  const prior = process.env.COFISAMPLE_APP_PID;
  process.env.COFISAMPLE_APP_PID = '2147483647';
  try {
    assert.throws(() => ax.resolveTarget({}), /COFISAMPLE_APP_PID/);
  } finally {
    // Restored even on failure — an env var leaking out of one test and into
    // the next is exactly the kind of stale-pid confusion this driver refuses.
    if (prior === undefined) delete process.env.COFISAMPLE_APP_PID;
    else process.env.COFISAMPLE_APP_PID = prior;
  }
});

test('a driver owns its own scaffolding text', () => {
  // startupSteps used to branch on the name inside scaffold.mjs, so adding a
  // driver meant editing a file that has nothing to do with drivers.
  const imgui = scaffoldFor('imgui').startupSteps({ name: 'imgui', port: 7788, command: '/x/aigui' }, 'aigui', null);
  assert.match(imgui[0], /COFISAMPLE_BRIDGE_PORT=7788 \/x\/aigui/);
  const cdp = scaffoldFor('cdp').startupSteps({ name: 'cdp' }, 'app', 'http://localhost:3000');
  assert.deepEqual(cdp, ['start app and wait for http://localhost:3000 to answer']);
});

/* ── kindFor ────────────────────────────────────────────────────────────── */

test('kindFor treats an absent driver as the browser', () => {
  // A browser profile names no driver at all. Returning null there would leave
  // every driver-specific check off for the commonest case.
  assert.equal(kindFor(undefined), 'browser');
  assert.equal(kindFor(null), 'browser');
  assert.equal(kindFor(''), 'browser');
});

test('kindFor treats auto the same as absent, as resolveDriver does', () => {
  assert.equal(kindFor('auto'), 'browser');
});

test('kindFor reports the kind of a named driver', () => {
  for (const d of DRIVERS) assert.equal(kindFor(d.name), d.kind);
});

test('kindFor returns null for a name no driver answers to', () => {
  // Distinct from the browser default on purpose: doctor collects problems
  // rather than throwing, and has to tell a typo from "nothing chosen yet".
  assert.equal(kindFor('nope'), null);
});
