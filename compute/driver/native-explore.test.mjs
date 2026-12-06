// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Touring a native ImGui application, which has no URL to navigate to.
 *
 * The browser explorer knows it moved because `page.url()` changed and knows
 * how to go back because `page.goto()` exists. Neither is true here: the bridge
 * reports a FLAT list of whatever is on screen this frame, so a menu's contents
 * simply do not exist until the menu is open. Navigation is "press something
 * and look again", and home is recovered by pressing Escape.
 *
 * Every test drives a fake surface — probe/press/escape over plain objects —
 * because that is the whole point of the seam. The rules below hold without an
 * app, without a window server and without swiftc.
 *
 *   node --test compute/driver/native-explore.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exploreNative, idsOf } from './native-explore.mjs';

/* ── Building fake applications ───────────────────────────────────────────── */

/** One control, in the shape probeFromBridge produces. */
const ctl = (id, text, extra = {}) => ({
  selector: `imgui:${id}`, id, text, disabled: false,
  rect: { x: 0, y: 0, w: 40, h: 18 }, screen: { x: 0, y: 0 }, ...extra,
});

/** A probe carrying these buttons, with every kind the planners read present. */
const probeOf = (buttons, checkboxes = []) => ({
  url: null, ready: null, viewport: { width: 1400, height: 868 },
  window: { x: 0, y: 0, w: 1400, h: 868 },
  copy: { title: null, brand: null, h1: [], h2: [], h3: [], description: null, text: buttons.map((b) => b.text) },
  buttons, checkboxes,
  tabs: [], inputs: [], radios: [], selects: [], ports: [], scrollables: [], landmarks: [],
});

/**
 * An app as a map from "what is open" to the controls visible then.
 *
 * `opens` says which control reveals which state; anything else pressed is a
 * control that does not navigate. Escape always returns to home, unless the
 * fixture says the app is stuck.
 */
function fakeApp({ home, stuck = false, escapeWorks = true, ...opens }) {
  let state = 'home';
  const pressed = [];
  const states = { home, ...opens };
  return {
    pressed,
    surface: {
      async probe() { return probeOf(states[state] || []); },
      async press(control) {
        pressed.push(control.text);
        // Pressing the control that opened the current state closes it again —
        // how an ImGui menu bar actually behaves, and the only thing that
        // closed a stuck menu in aigui.
        // `stuck` means nothing gets back — not Escape, not the opener.
        if (!stuck && states[state]?.opener === control.text) { state = 'home'; return; }
        const next = Object.entries(opens).find(([, ctls]) => ctls.opener === control.text);
        state = next ? next[0] : state;
      },
      async escape() { if (!stuck && escapeWorks) state = 'home'; },
    },
  };
}

/** Sugar: a revealed state, tagged with the control that reveals it. */
const revealedBy = (opener, controls) => Object.assign(controls, { opener });

/* ── What the tour must refuse ────────────────────────────────────────────── */
// First, and deliberately so: a menu bar is the densest concentration of
// refused verbs in any interface. File holds Quit, Edit holds Delete, and both
// sit one press from the home screen of almost every native application.

test('Quit in a menu is refused — it would end the session mid-tour', async () => {
  const app = fakeApp({
    home: [ctl(1, 'File')],
    File: revealedBy('File', [ctl(2, 'Open'), ctl(3, 'Quit')]),
  });
  const out = await exploreNative(app.surface, {});
  assert.ok(!app.pressed.includes('Quit'), 'Quit must never be pressed');
  assert.match(out.skipped.join('\n'), /Quit/);
});

test('Delete in a menu is refused — later beats were planned against what it removes', async () => {
  const app = fakeApp({
    home: [ctl(1, 'Edit')],
    Edit: revealedBy('Edit', [ctl(2, 'Copy'), ctl(3, 'Delete Workspace')]),
  });
  const out = await exploreNative(app.surface, {});
  assert.ok(!app.pressed.includes('Delete Workspace'));
  assert.match(out.skipped.join('\n'), /Delete Workspace/);
});

test('Restore Defaults is refused, though it destroys nothing named', async () => {
  // The one that reads harmless and undoes every configuration beat filmed
  // before it. CLAUDE.md records a real tour that pressed one and then
  // demonstrated adding an agent to an emptied workspace.
  const app = fakeApp({
    home: [ctl(1, 'View')],
    View: revealedBy('View', [ctl(2, 'Restore Defaults')]),
  });
  const out = await exploreNative(app.surface, {});
  assert.ok(!app.pressed.includes('Restore Defaults'));
});

test('a leading icon cannot sneak Quit past the refusal rules', async () => {
  // /^quit/ never matches "⏻ Quit", and that gap once let the most
  // consequential control on a screen through. bareLabel closes it, and this
  // test exists so nobody matches on the raw label here either.
  const app = fakeApp({ home: [ctl(1, '⏻ Quit')] });
  const out = await exploreNative(app.surface, {});
  assert.ok(!app.pressed.includes('⏻ Quit'));
  assert.match(out.skipped.join('\n'), /Quit/);
});

test('--refuse is honoured on a native app exactly as in the browser', async () => {
  const app = fakeApp({ home: [ctl(1, 'Build')] });
  const out = await exploreNative(app.surface, { refuse: ['build'] });
  assert.ok(!app.pressed.includes('Build'));
  assert.match(out.skipped.join('\n'), /Build/);
});

test('a disabled control is not pressed, because a press that does nothing films as nothing', async () => {
  const app = fakeApp({ home: [ctl(1, 'Run', { disabled: true })] });
  await exploreNative(app.surface, {});
  assert.ok(!app.pressed.includes('Run'));
});

/* ── Identity: the bug that count-based signatures would reintroduce ──────── */

test('two menus holding the same number of items are two screens, not one', async () => {
  // signature() in explore.mjs is counts — n('buttons'), n('checkboxes') — so
  // View and Help below produce the SAME signature and the second is discarded
  // as "nowhere new". Identity here is the set of ImGuiIDs, which are unique by
  // construction, so the collision cannot happen.
  const app = fakeApp({
    home: [ctl(1, 'View'), ctl(2, 'Help')],
    View: revealedBy('View', [ctl(10, 'Zoom In'), ctl(11, 'Zoom Out')]),
    Help: revealedBy('Help', [ctl(20, 'Docs'), ctl(21, 'About')]),
  });
  const out = await exploreNative(app.surface, {});
  const names = out.screens.map((s) => s.name);
  assert.ok(names.includes('View'), `View missing from ${names.join(', ')}`);
  assert.ok(names.includes('Help'), `Help missing from ${names.join(', ')}`);
});

test('idsOf reads every kind of control, not just buttons', async () => {
  // A checkbox appearing is a screen changing. Counting only buttons would miss
  // a menu whose entire contents are toggles — which is most View menus.
  const ids = idsOf(probeOf([ctl(1, 'File')], [ctl(2, 'Word Wrap', { checked: false })]));
  assert.deepEqual([...ids].sort(), ['imgui:1', 'imgui:2']);
});

test('a control that reveals nothing is not a screen', async () => {
  // Pressing is cheap; claiming a screen that has nothing new on it is not. It
  // would spend a beat filming the same frame twice.
  const app = fakeApp({ home: [ctl(1, 'Simple')] });
  const out = await exploreNative(app.surface, {});
  assert.equal(out.screens.length, 1, 'only home');
});

/* ── The walk's bounds ────────────────────────────────────────────────────── */

test('the walk stops at the depth cap rather than descending forever', async () => {
  const app = fakeApp({
    home: [ctl(1, 'File')],
    File: revealedBy('File', [ctl(2, 'Recent')]),
    Recent: revealedBy('Recent', [ctl(3, 'project.json')]),
    Deeper: revealedBy('project.json', [ctl(4, 'Never Reached')]),
  });
  const out = await exploreNative(app.surface, { maxDepth: 2 });
  assert.ok(!app.pressed.includes('project.json'),
    'depth 2 means File then Recent — the third press is past the cap');
});

test('an app that will not return home stops the walk and reports what it got', async () => {
  // The conservative call, and the same reasoning that makes logout a refusal:
  // exploring on from an unknown state means every later beat films the wrong
  // thing and reports success. A short tour is recoverable; a wrong one looks
  // fine until someone watches it.
  const app = fakeApp({
    home: [ctl(1, 'File'), ctl(2, 'Help')],
    File: revealedBy('File', [ctl(10, 'Open')]),
    stuck: true,
  });
  const out = await exploreNative(app.surface, {});
  assert.ok(out.screens.length >= 1, 'what was found is kept');
  assert.match(out.skipped.join('\n'), /home|stopped/i,
    'and the reason the tour is short is stated');
  assert.ok(!app.pressed.includes('Help'), 'nothing was explored from the unknown state');
});

test('when Escape does not close a menu, the opener is pressed again to close it', async () => {
  // Measured against aigui: System Events key 53 does not close an open ImGui
  // menu there — three Escapes left all four LLM items on screen. Clicking the
  // menu bar item a second time closed it immediately.
  //
  // Without this fallback the walk stops at the FIRST menu on such an app, so
  // the tour is one screen long and the reason looks like a cofisample bug.
  const app = fakeApp({
    escapeWorks: false,
    home: [ctl(1, 'File'), ctl(2, 'View')],
    File: revealedBy('File', [ctl(10, 'Open')]),
    View: revealedBy('View', [ctl(20, 'Zoom')]),
  });
  const out = await exploreNative(app.surface, {});
  const names = out.screens.map((s) => s.name);
  assert.ok(names.includes('File') && names.includes('View'),
    `both menus reached without Escape; got ${names.join(', ')}`);
});

test('an app that neither Escape nor the opener can clear still stops the walk', async () => {
  // The fallback must not become a way to keep going regardless. `stuck` here
  // means nothing returns home, and the rule is unchanged: stop and say so.
  const app = fakeApp({
    stuck: true, escapeWorks: false,
    home: [ctl(1, 'File'), ctl(2, 'View')],
    File: revealedBy('File', [ctl(10, 'Open')]),
  });
  const out = await exploreNative(app.surface, {});
  assert.match(out.skipped.join('\n'), /home|stopped/i);
});

test('maxScreens bounds a large app', async () => {
  const app = fakeApp({
    home: [ctl(1, 'A'), ctl(2, 'B'), ctl(3, 'C')],
    A: revealedBy('A', [ctl(10, 'a1')]),
    B: revealedBy('B', [ctl(20, 'b1')]),
    C: revealedBy('C', [ctl(30, 'c1')]),
  });
  const out = await exploreNative(app.surface, { maxScreens: 2 });
  assert.equal(out.screens.length, 2);
});

/* ── The shape plan.mjs already reads ─────────────────────────────────────── */

test('a screen carries what planTour reads: name, probe, digest, selector', async () => {
  // planTour reaches for screens[0].digest and s.probe by name. A screen that
  // is missing either crashes deep inside plan-controls, a long way from here.
  const app = fakeApp({
    home: [ctl(1, 'View')],
    View: revealedBy('View', [ctl(10, 'Zoom In')]),
  });
  const out = await exploreNative(app.surface, {});
  for (const s of out.screens) {
    assert.ok(s.name, 'named');
    assert.ok(s.probe, 'carries its probe');
    assert.ok(s.digest, 'carries its digest');
    assert.ok('selector' in s, 'says what was pressed to reach it');
    assert.equal(s.url, null, 'a native screen has no URL, and says so');
  }
  assert.equal(out.screens[0].kind, 'home');
  assert.equal(out.screens[1].selector, 'imgui:1', 'the menu that opened it');
});

test('a screen says how it was reached, or its beats film a menu that is shut', async () => {
  // Found by running it. plan-screen.mjs treats a screen with no `url` as
  // "same place as home, no navigation needed" — so with url: null and no
  // steps, the File menu's beats were planned with NOTHING that opens the File
  // menu. 26 of 29 beats could only fail, and the tour reported success.
  //
  // `steps` is the mechanism that already exists for this: "STEPS WIN over a
  // URL", used by every single-page app, where the clicks that got you there
  // are the navigation.
  const app = fakeApp({
    home: [ctl(1, 'File')],
    File: revealedBy('File', [ctl(10, 'Open')]),
  });
  const out = await exploreNative(app.surface, {});
  const file = out.screens[1];
  assert.equal(file.steps.length, 1, 'the press that opened the menu has to survive into the plan');
  assert.equal(file.steps[0].selector, 'imgui:1');
  assert.equal(file.steps[0].text, 'File');
  // The rect travels too, and is load-bearing rather than incidental: plan.mjs
  // uses it to tell that a screen's press is the SAME PHYSICAL CONTROL as the
  // step that reached it. One control can present two identities — macOS
  // Calculator's clear key is "Clear" with input and "All Clear" without, each
  // with its own accessibility id — so matching on the label alone missed it and
  // the press was a guaranteed no-op that failed verification on a real capture.
  assert.ok(file.steps[0].rect, 'the step must carry the rect plan.mjs dedupes on');
});

test('native screens are a forward journey, so no beat navigates to a URL', async () => {
  // planTour turns `sequential` on only when every screen past home is 'route'
  // or 'deep'. Any other kind makes it emit a "back to the start" goto beat —
  // and `action: goto` with no url throws at capture time, on an application
  // that has no URL to go back to in the first place.
  const app = fakeApp({
    home: [ctl(1, 'File'), ctl(2, 'View')],
    File: revealedBy('File', [ctl(10, 'Open')]),
    View: revealedBy('View', [ctl(20, 'Zoom')]),
  });
  const out = await exploreNative(app.surface, {});
  for (const s of out.screens.slice(1)) {
    assert.equal(s.kind, 'route', `${s.name} must not make planTour go home by URL`);
  }
});

/* ── What the walk learned ────────────────────────────────────────────────── */

test('a control that cost the walk its place is reported as a lesson', async () => {
  // The tour used to know "pressing Debug is unrecoverable" and throw it away,
  // so the next run stopped in the same place and the operator retyped
  // --refuse "Debug" for ever. `lessons` is that knowledge in a shape
  // learned.mjs can fold into a store.
  const app = fakeApp({
    stuck: true, escapeWorks: false,
    home: [ctl(1, 'Debug'), ctl(2, 'View')],
    Debug: revealedBy('Debug', [ctl(10, 'Metrics')]),
  });
  const out = await exploreNative(app.surface, {});
  const hit = out.lessons.find((l) => l.label === 'Debug');
  assert.ok(hit, `Debug missing from ${JSON.stringify(out.lessons)}`);
  assert.equal(hit.outcome, 'unrecoverable');
  assert.equal(hit.selector, 'imgui:1', 'the evidence a human reads');
});

test('a press that changed nothing is reported as inert, not as a trap', async () => {
  // The distinction the refusal rule rests on: inert is ranked, never refused,
  // because "Run" can start a background job and look identical for a second.
  const app = fakeApp({ home: [ctl(1, 'Simple')] });
  const out = await exploreNative(app.surface, {});
  assert.equal(out.lessons.find((l) => l.label === 'Simple')?.outcome, 'inert');
});

test('a control that opened a screen is reported as ok, which clears a streak', async () => {
  // Without an `ok` the store could only ever accumulate failures, and the
  // "success between two failures" rule would have nothing to observe.
  const app = fakeApp({
    home: [ctl(1, 'View')],
    View: revealedBy('View', [ctl(10, 'Zoom')]),
  });
  const out = await exploreNative(app.surface, {});
  assert.equal(out.lessons.find((l) => l.label === 'View')?.outcome, 'ok');
});

test('a refused control is not reported as a lesson', async () => {
  // It was never pressed, so there is nothing to have learned. Recording it
  // would let a refusal reinforce itself into permanence.
  const app = fakeApp({ home: [ctl(1, 'Quit')] });
  const out = await exploreNative(app.surface, {});
  assert.equal(out.lessons.find((l) => l.label === 'Quit'), undefined);
});

test('a tail is returned, because planTour reads one from every explorer', async () => {
  // exploreApp returns { screens, skipped, tail }. planTour guards with
  // `opts.tail || []`, so omitting it happens to work — and a contract that
  // holds by accident is the kind that breaks when the guard is tidied away.
  const app = fakeApp({ home: [ctl(1, 'Simple')] });
  const out = await exploreNative(app.surface, {});
  assert.deepEqual(out.tail, [], 'a native walk has no forward flow to film yet');
});

test('home is always the first screen, even when nothing else is found', async () => {
  const app = fakeApp({ home: [ctl(1, 'Simple')] });
  const out = await exploreNative(app.surface, {});
  assert.equal(out.screens[0].kind, 'home');
});
