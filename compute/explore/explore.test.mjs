// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { signature, screenName, needsHome, preferDirected, skipSiblingPicker, targetKey, targetQueue,
  ownStep, routeTo, needsReplay, routeKey } from './explore.mjs';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judgeTarget, isAdvance, isPlaceName, pickExclusiveMember, pickAdvance, isCardCopy } from './explore-nav.mjs';

/**
 * `signature()` is the dedupe key for the whole tour: explore.mjs,
 * explore-walk.mjs and explore-llm.mjs all decide "have I been here?" with it.
 *
 * Its failure mode is SILENT and one-directional. Too coarse and two different
 * screens collapse — the tour reports "pressing it changed nothing on the
 * page", exits 0, and films a video of one screen. Too fine and a screen is
 * merely toured twice, which is visible and cheap. So these tests pin the
 * coarse direction hard.
 */

/** A probe, with only the fields signature() has any business reading. */
const probe = ({ title = 'Console', h1 = 'Console', h2, h3, buttons = 2,
  inputs = 0, checkboxes = 0, radios = 0, selects = 0, ports = 0,
  selectValue, overlay = null, covered = 0 } = {}) => ({
  copy: {
    title,
    h1: h1 ? [h1] : [],
    h2: h2 ? [h2] : [],
    h3: h3 ? [h3] : [],
  },
  // `covered` buttons are the ones the page UNDERNEATH an overlay still
  // offers; probePage reports every control on the document, overlay or not.
  buttons: [
    ...Array.from({ length: buttons }, (_, i) => ({ text: `b${i}`, covered: false })),
    ...Array.from({ length: covered }, (_, i) => ({ text: `under${i}`, covered: true })),
  ],
  inputs: Array.from({ length: inputs }, (_, i) => ({ selector: `#i${i}` })),
  checkboxes: Array.from({ length: checkboxes }, (_, i) => ({ selector: `#c${i}` })),
  radios: Array.from({ length: radios }, (_, i) => ({ selector: `#r${i}` })),
  selects: Array.from({ length: selects }, (_, i) => ({
    selector: `#s${i}`,
    value: selectValue ?? null,
  })),
  ports: Array.from({ length: ports }, (_, i) => ({ selector: `#p${i}` })),
  overlay,
});

// ── the refusal: two different screens must never share a key ────────────────

test('two tab panels that differ only in their h3 are not the same screen', () => {
  // The exact shape of a Gradio app: the name is rendered ABOVE the tab strip,
  // so <title> and h1 are frozen, there are no h2s, and the only heading that
  // moves is the h3 inside the panel. Every tab hashed identically and six of
  // seven screens were dropped as "pressing it changed nothing on the page".
  const overview = probe({ h3: 'Cluster Health' });
  const datasets = probe({ h3: 'Corpus Sources' });
  assert.notEqual(signature(overview), signature(datasets));
});

test('two screens that differ only in how many controls they carry are not the same screen', () => {
  // Live measurement of the same app: the tabs carried 5, 6, 2, 7, 7, 2 and 0
  // inputs. The button count — the only tally signature() read — never moved,
  // because the buttons are the tab strip itself.
  const sparse = probe({ inputs: 1 });
  const dense = probe({ inputs: 7 });
  assert.notEqual(signature(sparse), signature(dense));
});

test('two graphs that share the chrome but not the picker value are not the same screen', () => {
  // A graph dropdown keeps title, headings and control *counts* identical;
  // only the selected option changes. That used to hash as "nothing happened"
  // and every graph after the first was dropped.
  const a = probe({ selects: 1, selectValue: 'pipeline-a' });
  const b = probe({ selects: 1, selectValue: 'pipeline-b' });
  assert.notEqual(signature(a), signature(b));
});

test('two graphs that differ only in how many ports they expose are not the same screen', () => {
  assert.notEqual(signature(probe({ ports: 0 })), signature(probe({ ports: 4 })));
});

test('a screen of checkboxes and a screen of radios are not the same screen', () => {
  // Counting all controls as one total would let 3 checkboxes and 3 radios
  // collide. They are different screens and a tour must visit both.
  assert.notEqual(signature(probe({ checkboxes: 3 })), signature(probe({ radios: 3 })));
});

test('a heading appearing where there was none changes the screen', () => {
  // The empty-to-populated transition is a real screen change — an async panel
  // that has finished rendering — and joining undefined must not erase it.
  assert.notEqual(signature(probe({ h3: undefined })), signature(probe({ h3: 'Optimiser' })));
});

// ── an overlay owns the page, so the overlay is the screen ───────────────────

/**
 * A modal does not replace the page, it sits ON TOP of it — so the probe
 * underneath it still carries the title and headings of wherever it was opened
 * from. Bootstrap's search overlay was opened from four screens and hashed four
 * ways, and the tour recorded four screens that are one shot: press Search,
 * film the overlay. Each one's following beat then scrolled the sidebar of the
 * page BENEATH the overlay.
 *
 * When something fixed and viewport-sized owns the page, that thing is the
 * screen and the page under it is not part of its identity. See `covered()` in
 * compute/explore/page-helpers.mjs, which asks the same question of one control.
 */

test('one overlay opened from two screens is one screen', () => {
  const fromHome = probe({ title: 'Bootstrap', h1: 'Bootstrap', overlay: 'div.DocSearch-Container' });
  const fromAlerts = probe({ title: 'Alerts · Bootstrap', h1: 'Alerts', overlay: 'div.DocSearch-Container' });
  assert.equal(signature(fromHome), signature(fromAlerts));
});

test('an overlay is identified by what is inside it, not by the page it was opened over', () => {
  // The half that made the fix a no-op when it was first run against the live
  // site. The overlay key was right — `div.DocSearch` on all four — and the
  // four screens survived anyway, because probePage collects the WHOLE
  // document: the tallies still counted the buttons of Forms, of Alerts, of
  // Examples. What a modal covers is not part of the screen the modal is.
  const overFrontPage = probe({ overlay: 'div.DocSearch', buttons: 3, covered: 40 });
  const overAlerts = probe({ overlay: 'div.DocSearch', buttons: 3, covered: 17 });
  assert.equal(signature(overFrontPage), signature(overAlerts));
});

test('with no overlay, a covered control still counts toward the screen', () => {
  // Covered is transient — a control behind a tooltip, or below a sticky
  // element at this scroll position. Dropping those from every signature would
  // make a screen hash two ways depending on where it happened to be scrolled,
  // which is the FINE direction but for no gain. Only an overlay changes the
  // question, because only an overlay replaces what the screen is.
  assert.notEqual(signature(probe({ buttons: 3, covered: 0 })),
    signature(probe({ buttons: 3, covered: 4 })));
});

test('two different overlays are two different screens', () => {
  // The coarse direction is the expensive one everywhere else in this file, and
  // it is here too: collapsing every modal into "a modal" would tour the first
  // one and report every other as already seen.
  const search = probe({ overlay: 'div.DocSearch-Container' });
  const settings = probe({ overlay: 'div.modal-dialog' });
  assert.notEqual(signature(search), signature(settings));
});

test('a screen with an overlay over it is not the screen without one', () => {
  assert.notEqual(signature(probe({ overlay: null })),
    signature(probe({ overlay: 'div.DocSearch-Container' })));
});

test('what the overlay contains still tells two of them apart', () => {
  // An overlay is a screen, so it dedupes on its own controls the way any other
  // screen does — a search overlay showing results is not the empty one.
  assert.notEqual(signature(probe({ overlay: 'div.DocSearch-Container', buttons: 2 })),
    signature(probe({ overlay: 'div.DocSearch-Container', buttons: 9 })));
});

// ── the other direction: the same screen must still dedupe ───────────────────

test('the same screen probed twice keeps the same key', () => {
  // Without this the tour never dedupes at all: every screen looks new, the
  // walk revisits forever and --max-screens becomes the only thing stopping it.
  assert.equal(signature(probe({ h3: 'Optimiser', inputs: 3 })),
    signature(probe({ h3: 'Optimiser', inputs: 3 })));
});

test('a screen is identified by its own content, not by the order fields arrive in', () => {
  const a = signature(probe({ title: 'X', h1: 'Y', h3: 'Z', inputs: 2 }));
  const b = signature(probe({ inputs: 2, h3: 'Z', h1: 'Y', title: 'X' }));
  assert.equal(a, b);
});

// ── it runs against whatever the page actually gave us ───────────────────────

test('a probe missing every optional field still produces a key', () => {
  // probePage() omits a collection entirely when the page has none of that
  // control, so signature() is handed sparse objects routinely.
  assert.equal(typeof signature({}), 'string');
  assert.equal(typeof signature({ copy: {} }), 'string');
  assert.equal(typeof signature({ copy: { h1: [] }, buttons: [] }), 'string');
});

test('two empty probes agree with each other', () => {
  assert.equal(signature({}), signature({ copy: {} }));
});

// ── screenName: a screen's name becomes a CHAPTER ────────────────────────────

/**
 * Each toured screen names a chapter in the finished video, and the app picker
 * counts screens by distinct name. An h1 is the best name a screen has — right
 * up until the application renders one h1 above everything, at which point
 * preferring it names every chapter the same thing and reports "1 screen".
 */

test('a screen takes its h1, which is the best name it has', () => {
  assert.equal(screenName({ copy: { h1: ['Corpus Sources'] } }, { text: 'Datasets' }, new Set()),
    'Corpus Sources');
});

test('a screen whose h1 repeats one already used is named by the control that opened it', () => {
  // The Gradio case: <h1> is the APP name, rendered above the tab strip, so all
  // seven tabs offered "Distillation Launcher". Eight screens were toured and
  // the picker read "1 screen" because every chapter carried one name.
  const taken = new Set(['Distillation Launcher']);
  assert.equal(
    screenName({ copy: { h1: ['Distillation Launcher'] } }, { text: 'Data Prep' }, taken),
    'Data Prep');
});

test('a screen with no h1 at all is named by the control that opened it', () => {
  assert.equal(screenName({ copy: {} }, { text: 'Live Logs' }, new Set()), 'Live Logs');
  assert.equal(screenName({}, { text: 'Live Logs' }, new Set()), 'Live Logs');
});

test('a repeated h1 with no label to fall back on still yields a usable name', () => {
  // Never return empty: the name reaches a chapter title and an app-picker row.
  const name = screenName({ copy: { h1: ['Console'] } }, { text: '' }, new Set(['Console']));
  assert.equal(typeof name, 'string');
  assert.ok(name.length > 0, `expected a non-empty name, got ${JSON.stringify(name)}`);
});

// ── needsHome: every target was collected from the front door ────────────────

/**
 * exploreApp probes for targets ONCE, on the home screen, then works through
 * them. So a target's selector describes the home DOM, and anything that left
 * home has to go back before the next one is tried — or the click lands on a
 * page where that control is not rendered and burns the 8s actionability
 * budget saying "could not open".
 *
 * The exception is a tab, which lives ON the screen it switches: returning home
 * would undo the tab just opened, and the strip is still there anyway.
 */

test('a card is sent home first, because it led away from the picker', () => {
  assert.equal(needsHome({ kind: 'card' }, { atHome: false }), true);
});

test('a dropdown option collected at home is sent home first', () => {
  // Same as a card: the selector describes the home picker, and trying it from
  // a tab where that picker is gone burns 8s saying "could not open".
  assert.equal(needsHome({ kind: 'option' }, { atHome: false }), true);
});

test('a lone forward button is sent home first, for exactly the same reason', () => {
  // This was the gap. Only `card` was sent home, so "Stop" and "Settings" —
  // collected from the first tab — were clicked while the tour sat on the last
  // tab, where they are not rendered. Two 8s timeouts and a misleading
  // "could not open" for buttons that click fine from home.
  assert.equal(needsHome({ kind: 'forward' }, { atHome: false }), true);
});

test('a tab is never sent home — that would undo the tab before it', () => {
  assert.equal(needsHome({ kind: 'tab' }, { atHome: false }), false);
  assert.equal(needsHome({ kind: 'tab' }, { atHome: true }), false);
});

test('a goto is never sent home — it navigates itself', () => {
  assert.equal(needsHome({ kind: 'goto' }, { atHome: false }), false);
});

test('nothing is sent home when the page never left', () => {
  assert.equal(needsHome({ kind: 'card' }, { atHome: true }), false);
  assert.equal(needsHome({ kind: 'forward' }, { atHome: true }), false);
});

test('a target re-scanned from the current screen is never sent home', () => {
  assert.equal(needsHome({ kind: 'forward', fromHere: true }, { atHome: false }), false);
  assert.equal(needsHome({ kind: 'card', fromHere: true }, { atHome: false }), false);
});

test('leaving home is not measured by the URL alone', () => {
  // The old guard was `page.url() !== url`. A tabbed application never changes
  // its URL, so after touring six tabs the page was plainly not home and the
  // guard still said it was. `atHome` is set by what was DONE, not by the bar.
  assert.equal(needsHome({ kind: 'card' }, { atHome: false, url: 'http://x/', home: 'http://x/' }),
    true);
});

test('a screen whose h1 AND label are both taken still gets a name nobody else has', () => {
  // Two routes can reach one screen and still probe differently enough to miss
  // the dedupe — a tab reached from the strip and the same tab reached from
  // home did exactly that. Whatever the walk decides, the CHAPTERS it produces
  // must not collide: a video with two chapters called "Eval" has no usable
  // chapter list, and the app picker counts screens by distinct name.
  const taken = new Set(['Distillation Launcher', 'Eval']);
  const name = screenName({ copy: { h1: ['Distillation Launcher'] } }, { text: 'Eval' }, taken);
  assert.ok(!taken.has(name), `expected a fresh name, got ${JSON.stringify(name)}`);
  assert.ok(name.includes('Eval'), `expected it to still say Eval, got ${JSON.stringify(name)}`);
});

test('naming does not mutate the set of names already used', () => {
  // exploreApp decides whether a screen is kept AFTER naming it; a name that
  // registered itself early would make the next screen rename off a phantom.
  const taken = new Set(['Console']);
  screenName({ copy: { h1: ['Corpus'] } }, { text: 'Datasets' }, taken);
  assert.deepEqual([...taken], ['Console']);
});

/* ── the caller's refusal list reaches the breadth pass ─────────────────── */

const link = (text) => ({ kind: 'card', text, selector: 'button' });

test('a refused label is not a place to look', () => {
  const j = judgeTarget(link('Rebuild Index'), 'http://x/', { followButtons: true, refuse: ['Rebuild Index'] });
  assert.equal(j.ok, false);
  assert.match(j.reason, /left alone/);
});

test('the refusal list is a substring match, as --refuse has always been', () => {
  assert.equal(judgeTarget(link('Debug Log'), 'http://x/', { followButtons: true, refuse: ['Debug'] }).ok, false);
});

test('an unrefused label is still a place to look', () => {
  assert.equal(judgeTarget(link('Reports'), 'http://x/', { followButtons: true, refuse: ['Rebuild Index'] }).ok, true);
});

test('no refusal list means nothing extra is refused', () => {
  assert.equal(judgeTarget(link('Rebuild Index'), 'http://x/', { followButtons: true }).ok, true);
});

test('a destructive label is refused whether or not a list was given', () => {
  // The shared list from compute/plan/refusals.mjs, not the caller's — this is the half
  // that already worked, and it must keep working with refuse absent.
  assert.equal(judgeTarget(link('Delete workspace'), 'http://x/', { followButtons: true }).ok, false);
});

/* ── a control the application has switched off ────────────────────────── */

test('a disabled control is not a place to look', () => {
  // Real, on cofi: "Configure Agents" is the only door out of the front door,
  // and it is disabled until a coordinator card is chosen. The walk collected
  // it from the home screen, returned home before trying it — which cleared the
  // selection — then spent Playwright's whole 8s actionability budget on a
  // button that could never become clickable, and reported "could not open".
  // Two screens were toured out of five and nothing said why.
  const j = judgeTarget(
    { kind: 'forward', text: 'Configure Agents', selector: 'button.cf-btn', disabled: '' },
    'http://x/', { followButtons: true },
  );
  assert.equal(j.ok, false);
  assert.match(j.reason, /disabled/);
});

test('aria-disabled counts, because a div-button cannot carry the real attribute', () => {
  const j = judgeTarget(
    { kind: 'card', text: 'Continue', selector: 'div.card', ariaDisabled: 'true' },
    'http://x/', { followButtons: true },
  );
  assert.equal(j.ok, false);
  assert.match(j.reason, /disabled/);
});

test('aria-disabled="false" is the author saying it is ENABLED', () => {
  // The tri-state matters here the way it does in the descriptor: absent and
  // "false" both mean go, and only presence-with-true means stop.
  assert.equal(judgeTarget(
    { kind: 'card', text: 'Continue', selector: 'div.card', ariaDisabled: 'false' },
    'http://x/', { followButtons: true },
  ).ok, true);
});

test('a control that is not disabled is still a place to look', () => {
  assert.equal(judgeTarget(
    { kind: 'forward', text: 'Configure Agents', selector: 'button.cf-btn', disabled: null },
    'http://x/', { followButtons: true },
  ).ok, true);
});

test('the next screen on THIS page is tried before going back to the picker', () => {
  // After Configure Agents, Workspace Prompt is fromHere. Sibling coordinator
  // cards are still in the queue at a better rank. Sorting by rank alone goes
  // home and clicks another card, undoing the directed walk.
  const card = { t: { kind: 'card', text: 'Hierarchical' }, rank: 1 };
  const next = { t: { kind: 'forward', text: 'Workspace Prompt', fromHere: true }, rank: 3 };
  const q = [card, next].sort(preferDirected);
  assert.equal(q[0].t.text, 'Workspace Prompt');
});

test('a second picker card is skipped once one card is already a screen', () => {
  const screens = [{ kind: 'card', name: 'Fan-Out' }];
  assert.equal(skipSiblingPicker({ kind: 'card', text: 'Hierarchical' }, screens), true);
  assert.equal(skipSiblingPicker({ kind: 'forward', text: 'Workspace Prompt' }, screens), false);
  assert.equal(skipSiblingPicker({ kind: 'card', text: 'Fan-Out' }, []), false);
  assert.equal(
    skipSiblingPicker({ kind: 'card', text: 'Workspace Prompt', fromHere: true }, screens),
    false,
    'the next step on this page is not another picker sibling',
  );
});

test('a toolbar sharing btn class is not a card; a title plus a blurb is', () => {
  assert.equal(isCardCopy('Workspace Prompt\n→'), false);
  assert.equal(isCardCopy('Auto-tune to fit budget'), false);
  assert.equal(isCardCopy('Orchestrator\nCentral manager that decomposes goals and delegates.'), true);
});

test('a listing card is a title plus any detail — a price is enough for a link', () => {
  // A link grid needed the button grid's 12-character blurb, and a listing's
  // detail line is a price: "$425,000" is 8. Every listing on a listings site
  // failed the test, so the site toured as one screen and skipped nothing.
  assert.equal(isCardCopy('1234 Elm St\n$425,000', { link: true }), true);
  // A button grid keeps the higher bar: that is what tells it from a toolbar.
  assert.equal(isCardCopy('1234 Elm St\n$425,000'), false);
  // A row of one-line links — a footer, a breadcrumb — is still not a grid.
  assert.equal(isCardCopy('Privacy', { link: true }), false);
  assert.equal(isCardCopy('Next step\n→', { link: true }), false);
});

test('the in-page card test and isCardCopy keep the same thresholds', () => {
  // collectNav cannot import isCardCopy — it is serialised into the page — so
  // it carries a copy. Pin both numbers so the copy cannot drift from the rule.
  const src = readFileSync(join(coreDir, 'explore-nav.mjs'), 'utf8');
  const exported = src.slice(src.indexOf('export function isCardCopy'), src.indexOf('export function isCardCopy') + 600);
  const inPage = src.slice(src.indexOf('const cardCopy = '), src.indexOf('const cardCopy = ') + 600);
  for (const body of [exported, inPage]) {
    assert.match(body, /link \? 1 : 12/, 'both copies must read "link ? 1 : 12"');
  }
});

test('a trailing arrow is the corridor; Save and Launch are work on this screen', () => {
  assert.equal(isAdvance('Configure Agents →'), true);
  assert.equal(isAdvance('Workspace Prompt →'), true);
  assert.equal(isAdvance('Continue'), true);
  assert.equal(isAdvance('💾 Save…'), false);
  assert.equal(isAdvance('Launch Agent Swarm'), false);
});

test('Choose Coordinator is a verb, not the next place after the graph', () => {
  // pressForward used to click the first destination-shaped button. That label
  // is the picker heading and undoes Configure Agents before Workspace Prompt.
  assert.equal(isPlaceName('Choose Coordinator'), false);
  assert.equal(isPlaceName('Choose Agent'), false);
  assert.equal(isPlaceName('Workspace Prompt'), true);
  assert.equal(isPlaceName('Workspace Prompt →'), true);
});

test('Edit is a form opener, not a destination', () => {
  assert.equal(isPlaceName('Edit'), false);
  assert.equal(isPlaceName('Edit Agent'), false);
  assert.equal(isPlaceName('Save changes'), false);
});

// ── what a chain must not walk through ───────────────────────────────────────

/**
 * A tour of Bootstrap pressed Search, filmed the overlay — correctly — and then
 * kept chaining forward through the page UNDERNEATH it. Five clicks, each
 * refused by Playwright for the full 15s actionability budget:
 *
 *   <div class="DocSearch DocSearch-Container" …> intercepts pointer events
 *
 * and three more beats lost downstream to a dropdown that never opened and a
 * sidebar that was never visible. Eight beats, two minutes of capture, one
 * cause: nothing closes the overlay, and nothing refused to walk under it.
 *
 * `covered` was collected on every one of those targets and read by neither
 * press path. The decision belongs HERE, in Node, for the reason `covered()`
 * itself is only reported by the page: the DOM answers what is on top, and
 * Node decides what may be driven.
 */

test('an advance control under an overlay is not the way forward', () => {
  // Reachability, not vocabulary: "Next" is a perfectly good advance verb and
  // this one still cannot be clicked.
  assert.equal(pickAdvance([{ text: 'Next', covered: true }]), null);
});

test('a covered advance control is skipped for one that can be pressed', () => {
  // Inside an open overlay is where the screen IS — those controls are not
  // covered, and they are exactly what the walk should press.
  const hit = pickAdvance([
    { text: 'Continue', covered: true },
    { text: 'Next', covered: false },
  ]);
  assert.equal(hit?.text, 'Next');
});

test('a disabled advance control is not the way forward either', () => {
  // The in-page collector used to drop these before Node ever saw them. Moving
  // the judgement out of the page means this predicate has to make it, or a
  // disabled "Continue" becomes the step and burns the same budget.
  assert.equal(pickAdvance([{ text: 'Continue', disabled: true }]), null);
});

test('a candidate that says nothing about reachability is still pressable', () => {
  // Every other caller of pickAdvance passes bare {text}. Absent is not
  // "covered" here — this predicate is about a fact the page reported, and no
  // report means the ordinary case, not a refusal.
  assert.equal(pickAdvance([{ text: 'Continue' }])?.text, 'Continue');
});

test('the current step is not pressed again as the way forward', () => {
  const next = pickAdvance(
    [
      { text: 'Configure Agents' },
      { text: 'Workspace Prompt →' },
    ],
    ['Fan-Out / Map-Reduce', 'Configure Agents'],
  );
  assert.equal(next.text, 'Workspace Prompt →');
});

test('an exclusive grid contributes one card, not every sibling', () => {
  // Choose Coordinator: eight radios, one choice. Visiting Orchestrator then
  // Hierarchical then Router is the same screen eight times; pick one unselected
  // member and advance.
  const grid = [
    { text: 'Orchestrator', checked: true },
    { text: 'Fan-Out / Map-Reduce', checked: false },
    { text: 'Hierarchical', checked: false },
  ];
  assert.equal(pickExclusiveMember(grid).text, 'Fan-Out / Map-Reduce');
  assert.equal(pickExclusiveMember(grid.filter((m) => !m.checked)).text, 'Fan-Out / Map-Reduce');
  assert.equal(pickExclusiveMember([{ text: 'Only' }]).text, 'Only');
  assert.equal(pickExclusiveMember([]), null);
});

// ── a characterisation test, not an endorsement ────────────────────────────
//
// isAdvance's second parameter is an ALLOW list: a label in it wins over every
// rule below, which is how someone says "yes, I know what this does, film it".
// compute/explore/explore-walk.mjs calls it as `isAdvance(label, refuse)` — passing the
// --refuse list into the allow slot. So on the route-walking path, a label the
// operator asked cofisample to LEAVE ALONE is treated as explicitly PERMITTED:
// the refusal channel is inverted into a permission one.
//
// This test pins the behaviour as it actually is today. It is deliberately not
// a fix: the path is own-app behaviour, no current test constrains it, and
// changing it would alter existing tours. It exists so the defect is visible
// and so a future fix has to be a deliberate act that turns this test red,
// rather than an accident nobody notices either way.
//
// See compute/plan/refusals.mjs on why one inverted refusal channel is expensive: the
// same class of drift is what made the refusal list singular in the first place.

test('KNOWN DEFECT: a --refuse label reaches isAdvance in the allow slot', () => {
  // "Save" is not advance vocabulary and would normally be refused here.
  assert.equal(isAdvance('Save'), false);
  // Named on --refuse, it becomes advance-APPROVED, which is backwards.
  assert.equal(isAdvance('Save', ['Save']), true);
  // And the label the operator most wants left alone is the one most likely to
  // be passed here, which is what makes it worth pinning.
  assert.equal(isAdvance('Continue', ['Continue']), true);
});

test('KNOWN DEFECT: the allow slot short-circuits BEFORE every later guard', () => {
  // The allow list returns at the top of isAdvance — ahead of FORBIDDEN and
  // ahead of the third-party gate added when the press policy was threaded. So
  // a label arriving there is approved without either being consulted.
  assert.equal(
    isAdvance('Continue', ['Continue'], { refuse: ['Continue'], kind: 'third-party' }),
    true,
  );
  // Which means it also outranks the destructive vocabulary.
  assert.equal(isAdvance('Delete workspace'), false);
  assert.equal(isAdvance('Delete workspace', ['Delete workspace']), true);
});

test('the blast radius: only the --path walker passes refuse into that slot', () => {
  // What keeps this narrow. The breadth pass goes through pickAdvance, which
  // passes an EMPTY allow list, so the main tour is unaffected — the inversion
  // reaches only compute/explore/explore-walk.mjs's walkRoute, which runs when the
  // operator typed an explicit --path. Reaching it therefore takes --path and
  // --refuse naming the same label, which is contradictory input rather than an
  // ordinary run. That is why this is pinned rather than fixed here.
  assert.equal(pickAdvance([{ text: 'Save' }], [], { kind: 'third-party' }), null);
});

// ── the queue the breadth pass walks ───────────────────────────────────────

const at = (text, extra = {}) => ({ t: { kind: 'card', text, selector: `#${text}`, ...extra }, rank: 1 });

test('a target found on a screen is tried, not lost behind ones already tried', () => {
  // The queue was walked by index and re-sorted WHOLE on every offer, so a
  // fromHere target sorted in front of the cursor: [A, B] → visit A → offer C
  // → [C, A, B] with the cursor at 1, which visited A twice and never C.
  const q = targetQueue();
  q.offer([at('A'), at('B', { rank: 2 })]);
  assert.equal(q.next().t.text, 'A');
  q.offer([{ ...at('C'), t: { ...at('C').t, fromHere: true } }]);
  const order = [];
  for (let e = q.next(); e; e = q.next()) order.push(e.t.text);
  assert.deepEqual(order, ['C', 'B']);
  assert.deepEqual(q.tried().map((e) => e.t.text), ['A', 'C', 'B']);
});

test('the queue still orders what is left: directed exits first, then rank', () => {
  const q = targetQueue();
  q.offer([{ ...at('far'), rank: 9 }, { ...at('near'), rank: 1 }]);
  q.offer([{ ...at('here'), rank: 5, t: { ...at('here').t, fromHere: true } }]);
  assert.deepEqual([q.next(), q.next(), q.next()].map((e) => e.t.text), ['here', 'near', 'far']);
  assert.equal(q.next(), undefined);
});

// ── which targets count as the same one ────────────────────────────────────

test('the same label on two different controls is two targets', () => {
  // Keyed on kind + text alone, "Edit" on a later screen was the "Edit" from
  // home, and was never offered — silently, with no skip line to explain it.
  assert.notEqual(
    targetKey({ kind: 'card', text: 'Edit', selector: '#home-edit' }),
    targetKey({ kind: 'card', text: 'Edit', selector: '#cards-edit' }),
  );
});

test('one control seen from two screens is still one target', () => {
  const sidebar = { kind: 'forward', text: 'Reports', selector: 'nav button.reports' };
  assert.equal(targetKey(sidebar), targetKey({ ...sidebar }));
  assert.equal(targetKey({ kind: 'goto', text: 'Docs', href: '/a' }),
    targetKey({ kind: 'goto', text: 'Documentation', href: '/a' }));
});

// ── the press policy reaches every forward press ───────────────────────────

const coreDir = dirname(fileURLToPath(import.meta.url));
const REPO = join(coreDir, '..', '..');
const callsOf = (src, fn) => {
  const out = [];
  const re = new RegExp(`(?<!function )\\b${fn}\\(`, 'g');
  for (let m = re.exec(src); m; m = re.exec(src)) {
    let depth = 0;
    let args = 1;
    for (let i = m.index + m[0].length - 1; i < src.length; i += 1) {
      const c = src[i];
      if ('([{'.includes(c)) depth += 1;
      else if (')]}'.includes(c)) { depth -= 1; if (depth === 0) break; }
      else if (c === ',' && depth === 1) args += 1;
    }
    out.push(args);
  }
  return out;
};

test('every pressAdvance call passes the press policy', () => {
  // Without it isAdvance skips its third-party check, and "Continue" / "Get
  // started" in a stranger's signup funnel is pressed without the allowlist.
  // explore.mjs's select-then-advance call was the one that left it off.
  // Every source module, wherever it lives: a caller outside explore/ must pass the policy too.
  const files = ['ui', 'compute', 'data'].flatMap((top) => readdirSync(join(REPO, top), { recursive: true })
    .filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs')).map((f) => join(top, f)));
  let seen = 0;
  for (const f of files) {
    for (const args of callsOf(readFileSync(join(REPO, f), 'utf8'), 'pressAdvance')) {
      seen += 1;
      assert.equal(args, 5, `${f}: pressAdvance called with ${args} argument(s) — the policy is the 5th`);
    }
  }
  assert.ok(seen >= 2, 'expected the explore.mjs and explore-walk.mjs calls');
});

test('every return from exploreApp carries tail, lessons and help', () => {
  // An early return after --path dropped all three, so the route's closing
  // press ("Launch") left the video without a word.
  const src = readFileSync(join(coreDir, 'explore.mjs'), 'utf8');
  const body = src.slice(src.indexOf('export async function exploreApp'));
  const returns = body.match(/return \{[^}]*\}/g) || [];
  assert.ok(returns.length >= 2);
  for (const r of returns) {
    for (const key of ['screens', 'skipped', 'tail', 'lessons', 'help']) {
      assert.ok(new RegExp(`\\b${key}\\b`).test(r), `${r} is missing ${key}`);
    }
  }
});

// ── every walker names screens the same way ────────────────────────────────

test('no walker names a screen without checking the names already taken', () => {
  // followForward, walkRoute and walkWithLLM named screens `h1 || label`
  // directly. On an app whose h1 sits above the region it switches, every
  // deeper screen got the page's h1 and the chapters read "Alpha, Alpha,
  // Alpha". screenName is the one place that knows what is already taken.
  for (const f of ['explore-walk.mjs', 'explore-llm.mjs']) {
    const src = readFileSync(join(coreDir, f), 'utf8');
    assert.doesNotMatch(src, /name:\s*probe\.copy\?\.h1/, `${f} names a screen from its h1 directly`);
    assert.match(src, /screenName\(/, `${f} should name screens through screenName`);
  }
});

// ── getting back to where a target was found ───────────────────────────────
//
// A target found away from the front door — on a screen the deeper walk
// reached, or on any arrived screen once something else has moved the page —
// carries `via`: where its route starts and the clicks that reach it. The loop
// replays that before pressing, instead of pressing on whatever page is up.

const HOME = 'http://app.test/';

test('a link is its own way back; a click is a step', () => {
  assert.equal(ownStep({ kind: 'goto', href: '/x', text: 'X' }), null);
  assert.deepEqual(ownStep({ kind: 'tab', selector: '#t', text: 'Details' }), { selector: '#t', text: 'Details' });
  assert.deepEqual(ownStep({ kind: 'option', selector: 'select#s', text: 'Monthly' }),
    { selector: 'select#s', text: 'Monthly', action: 'selectOption', option: 'Monthly' });
});

test('the route to a screen starts where its target was found', () => {
  // From the front door: one click.
  assert.deepEqual(routeTo({ kind: 'card', selector: '#c', text: 'Orchestrator' }, { homeUrl: HOME, arrivedUrl: HOME }),
    { from: HOME, steps: [{ selector: '#c', text: 'Orchestrator' }] });
  // Found three clicks deep: those clicks, then its own.
  const via = { from: HOME, steps: [{ selector: '#c', text: 'Orchestrator' }, { selector: '#n', text: 'Next →' }] };
  assert.deepEqual(routeTo({ kind: 'tab', selector: '#t', text: 'Details', via }, { homeUrl: HOME, arrivedUrl: HOME }),
    { from: HOME, steps: [...via.steps, { selector: '#t', text: 'Details' }] });
  // A link navigates by itself, wherever it was found.
  assert.deepEqual(routeTo({ kind: 'goto', href: 'http://app.test/h', text: 'History', via }, { homeUrl: HOME, arrivedUrl: 'http://app.test/h' }),
    { from: 'http://app.test/h', steps: [] });
});

test('a target is replayed to only when the page is not already there', () => {
  const via = { from: HOME, steps: [{ selector: '#n', text: 'Next →' }] };
  const t = { kind: 'tab', selector: '#t', text: 'Details', via };
  assert.equal(needsReplay(t, null), true);
  assert.equal(needsReplay(t, routeKey({ from: HOME, steps: [] })), true);
  assert.equal(needsReplay(t, routeKey(via)), false);
  // A link needs no replay; a target found at the front door has no route.
  assert.equal(needsReplay({ kind: 'goto', href: '/h', text: 'History', via }, null), false);
  assert.equal(needsReplay({ kind: 'card', selector: '#c', text: 'C' }, null), false);
});

test('the deeper walk offers what it finds through readNav, and exploreApp listens', () => {
  // The hook existed and was never connected. Connected as written it would
  // have thrown: it ran collectNav without collectorArgs(), which collectNav
  // refuses, and skipped readNav's completeness check.
  const walk = readFileSync(join(coreDir, 'explore-walk.mjs'), 'utf8');
  const follow = walk.slice(walk.indexOf('export async function followForward'), walk.indexOf('export async function walkRoute'));
  assert.doesNotMatch(follow, /page\.evaluate\(collectNav/);
  assert.match(follow, /opts\.offerFrom\(/);
  // The breadth loop moved to explore-breadth.mjs when explore.mjs was split.
  const explore = readFileSync(join(coreDir, 'explore-breadth.mjs'), 'utf8');
  assert.ok(explore.includes('await followForward(page, arrived'), 'followForward call not found');
  const call = explore.slice(explore.indexOf('await followForward(page, arrived'));
  assert.match(call.slice(0, 1200), /offerFrom/);
});

test('one element collected as two kinds is one target', () => {
  // collectNav's tab pass and its lone-forward pass both report a place-named
  // tab, so "Details" was queued twice — and with targets found deeper now
  // replayed before pressing, every duplicate cost a full replay.
  assert.equal(
    targetKey({ kind: 'tab', selector: 'button[data-p="det"]', text: 'Details' }),
    targetKey({ kind: 'forward', selector: 'button[data-p="det"]', text: 'Details' }),
  );
});

test('a screen the forward walk reaches knows its parent, as breadth screens do', () => {
  // films' spotlight follows the `from` chain; a deeper screen without one is
  // cut off from the feature it belongs to.
  const walk = readFileSync(join(coreDir, 'explore-walk.mjs'), 'utf8');
  const deep = walk.slice(walk.indexOf("kind: 'deep'") - 200, walk.indexOf("kind: 'deep'") + 200);
  assert.match(deep, /from: base\.name/);
});

test('every picker sibling is visited when the walk asks for it', () => {
  const breadth = readFileSync(join(coreDir, 'explore-breadth.mjs'), 'utf8');
  assert.match(breadth, /!opts\.allSiblings && skipSiblingPicker\(t, screens\)/);
  const tour = readFileSync(join(REPO, 'ui', 'cli', 'tour-command.mjs'), 'utf8');
  const browser = tour.slice(tour.indexOf('function walkBrowser'));
  assert.match(browser.slice(0, 3000), /allSiblings: !!flags\['all-siblings'\]/);
});
