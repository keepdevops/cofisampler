// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * One descriptor schema, and nobody inventing keys either side of the wall.
 *
 * The collectors run inside `page.evaluate`, so nothing here can execute them —
 * that is the whole reason this file reaches for source text and for the pure
 * helpers instead. What it pins is the contract that replaced the drift:
 *
 *   compute/explore/descriptor.mjs  owns the field list
 *   the collectors       receive it and write every key
 *   compute/plan/refusals.mjs    reads only keys that are in it
 *   assertComplete       proves the trip out of the page kept them
 *
 * The failure this exists for is not a crash. A descriptor missing half its
 * keys is a valid object, the structured clone at the boundary copies it
 * happily, and the rules then read `undefined` — indistinguishable from "this
 * element does not have that attribute". Missing read as NO, no selected a
 * branch, and a lead-capture form was pressed for being called "Search homes
 * near me" while a disclosure was refused for being view-only. 1481 tests
 * passed throughout, because the rules were never wrong about what they saw.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DESCRIPTOR_ATTRS, DESCRIPTOR_KEYS, assertComplete, isComplete, describeControl,
  readControl, READ_CONTROL_SRC, collectorArgs, operable,
} from './descriptor.mjs';
import {
  VISIBLE_SRC, DISABLED_SRC, DEEP_QUERY_SRC, IS_TAB_SRC, TAB_CANDIDATES,
  deepQueryAll, scopeOf, isTab, disabled, visible, covered,
  overlayOwner, OVERLAY_OWNER_SRC,
} from './page-helpers.mjs';
import { mayOperate } from '../plan/refusals.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
// By file name, wherever it lives: the in-page files are spread across
// compute/explore, compute/pipeline and compute/plan, and a name that stopped
// being unique would make this test read the wrong file without a word.
const REPO = join(HERE, '..', '..');
const SOURCES = ['ui', 'compute', 'data'].flatMap((top) =>
  readdirSync(join(REPO, top), { recursive: true }).map((f) => join(REPO, top, f)));
const read = (f) => {
  const hits = SOURCES.filter((p) => p.endsWith(`/${f}`));
  if (hits.length !== 1) throw new Error(`collectors.test: ${f} matches ${hits.length} files`);
  return readFileSync(hits[0], 'utf8');
};

/**
 * Files that build a control descriptor inside the page.
 *
 * FOUR, not three. explore-llm.mjs has its own collector — the one whose output
 * the model chooses from — and it was missed by the first pass at this, so on a
 * site cofisample does not own every control the navigator proposed reached
 * mayOperate as `{ label, kind, tag }` and was judged by the verb list. That is
 * the polarity flip again, on the one path where a model does the proposing.
 * If you add a fifth, add it here.
 */
const COLLECTORS = ['probe.mjs', 'probe-controls.mjs', 'explore-nav.mjs', 'explore-llm.mjs'];

/**
 * Every file with a body that is serialised into the page.
 *
 * Wider than COLLECTORS: consent walls, dialog buttons and the page's own
 * copy are collected too, and they were carrying their own visible() as well.
 */
// explore-press.mjs holds pressAdvance's in-page collector, which lived in
// explore-walk.mjs until the presses were split from the walks.
const IN_PAGE = [...COLLECTORS, 'capture-effects.mjs', 'consent.mjs', 'dialog.mjs', 'evidence.mjs', 'explore-press.mjs'];

/** A descriptor with every key present, for the assertions below. */
const whole = () => Object.fromEntries(DESCRIPTOR_KEYS.map((k) => [k, null]));

// ── the schema is single-sourced ────────────────────────────────────────────

test('the attribute list and the key list cannot drift apart', () => {
  // Pairs, not two parallel arrays: `aria-expanded` → `ariaExpanded` is exactly
  // the mapping that gets retyped wrong once and silently disables one rule.
  for (const [attr, key] of DESCRIPTOR_ATTRS) {
    assert.ok(attr && key, 'every entry is an [attribute, key] pair');
    assert.ok(DESCRIPTOR_KEYS.includes(key), `${key} is read but never declared`);
  }
});

for (const file of COLLECTORS) {
  test(`${file} is handed the reader rather than carrying one`, () => {
    const src = read(file);
    assert.match(
      src, /readerSrc/,
      `${file} does not accept readerSrc. The reader arrives as source and is `
      + 'rebuilt in one line; a collector that defines its own is a second copy, '
      + 'and there were four.',
    );
    assert.match(
      src, /new Function\(`return \(\$\{readerSrc\}\)`\)\(\)/,
      `${file} does not rebuild the shared reader.`,
    );
    assert.match(
      src, /\.\.\.readControl\(/,
      `${file} builds a descriptor without the shared reader, so some of its `
      + 'controls will be missing keys that compute/plan/refusals.mjs rules on.',
    );
  });

  test(`${file} does not write its own field loop`, () => {
    // The inverted guard, and the one that matters. Every previous fix here was
    // "make the copies agree"; the copies then disagreed again. This asserts
    // there is nothing to disagree WITH — the loop over DESCRIPTOR_ATTRS exists
    // in exactly one file, and it is not this one.
    const src = read(file);
    assert.doesNotMatch(
      src, /for \(const \[attr, key\] of/,
      `${file} has grown its own copy of the schema loop. That loop belongs in `
      + 'compute/explore/descriptor.mjs and is shipped here as source — four hand-kept '
      + 'copies is exactly how the third-party press policy came to be inverted.',
    );
  });
}

test('the reader is defined once, and only in the schema module', () => {
  const owner = read('descriptor.mjs');
  assert.match(owner, /for \(const \[attr, key\] of attrs\)/, 'descriptor.mjs owns the loop');
  // Stringified and shipped, so it may close over nothing. A reference to
  // anything outside the function is a ReferenceError inside the page, forty
  // seconds into a recording, and no test but this one would see it coming.
  const body = READ_CONTROL_SRC;
  for (const name of ['DESCRIPTOR_ATTRS', 'DESCRIPTOR_KEYS', 'assertComplete', 'isComplete']) {
    assert.ok(
      !body.includes(name),
      `readControl closes over ${name}. It is serialised into a realm where that `
      + 'does not exist — pass it as a parameter instead.',
    );
  }
});

test('the reader survives the round trip through source', () => {
  // What every collector actually does with it.
  const rebuilt = new Function(`return (${READ_CONTROL_SRC})`)();
  assert.equal(typeof rebuilt, 'function');
  assert.equal(rebuilt.length, readControl.length, 'same arity after the trip');
});

test('collectorArgs hands over every half at once', () => {
  // A call site that passed attrs without the reader would produce descriptors
  // with no structure at all — which is the original defect, restored. The same
  // goes for `visible`: a collector without it reports nothing at all.
  const args = collectorArgs({ maxPerKind: 24 });
  assert.deepEqual(Object.keys(args).sort(),
    ['attrs', 'coveredSrc', 'deepQuerySrc', 'disabledSrc', 'isTabSrc', 'maxPerKind',
      'readerSrc', 'scopeSrc', 'tabCandidates', 'visibleSrc']);
  assert.ok(args.attrs.length > 0);
  assert.ok(args.readerSrc.includes('getAttribute'));
  assert.ok(args.visibleSrc.includes('aria-hidden'));
  // Added when the navigation path turned out to have no idea a control could
  // be disabled, while the press planner did. It travels with the others so a
  // collector cannot be handed the schema and left without the guard.
  assert.ok(args.disabledSrc.includes('aria-disabled'));
  // Added when a Panel dashboard probed as a page with nothing on it: every
  // Bokeh 3 widget sits inside an open shadow root, so a collector without
  // this finds a genuinely empty light DOM and reports no error.
  assert.ok(args.deepQuerySrc.includes('shadowRoot'));
  assert.ok(args.scopeSrc.includes('getRootNode'));
  // One tab vocabulary, not one per collector. `.tab` alone knew no
  // toolkit's answer but its own, and a Bokeh strip matches none of it.
  assert.match(args.tabCandidates, /role="tab"/);
  assert.ok(args.isTabSrc.includes('className'));
});

test('every in-page file rebuilds visible() rather than writing one', () => {
  // The inverted guard again, for the helper that gates what is collected AT
  // ALL. Eight copies had drifted into three variants — and the two that had
  // quietly lost the aria-hidden check are the ones that click things, so a
  // decoy the page marked hidden could still eat the full 8s actionability
  // budget. There is one body now, and it lives in compute/explore/page-helpers.mjs.
  for (const file of IN_PAGE) {
    const src = read(file);
    assert.doesNotMatch(
      src, /const visible = \(el\) => \{/,
      `${file} has grown its own visible(). That definition belongs in `
      + 'compute/explore/page-helpers.mjs and is shipped here as source — the copies drifted '
      + 'last time, and the two that lost the aria-hidden guard lost it silently.',
    );
    assert.match(
      src, /new Function\(`return \(\$\{visibleSrc\}\)`\)\(\)/,
      `${file} does not rebuild the shared visible().`,
    );
  }
});

test('every in-page file that judges a control rebuilds disabled() rather than writing one', () => {
  // The same inverted guard, one predicate later. This one had a single copy,
  // in compute/explore/probe.mjs — which is worse than drift, because the navigation path
  // simply had none: cofi's "Configure Agents" was collected as a place to look
  // while the app had it switched off, and every attempt spent the whole 8s
  // actionability budget and reported "could not open".
  // probe-controls.mjs joined the list late, and had drifted exactly as
  // predicted: its own copy asked three of the five questions — no readOnly,
  // and, once the shared one learned it, no `:disabled`. That is the collector
  // behind every checkbox, radio and select offer, so a control inside a
  // disabled fieldset was offered to the planner as usable.
  for (const file of ['probe.mjs', 'explore-nav.mjs', 'probe-controls.mjs']) {
    const src = read(file);
    assert.doesNotMatch(
      src, /const disabled = \(el\) =>/,
      `${file} has grown its own disabled(). It belongs in compute/explore/page-helpers.mjs.`,
    );
    assert.match(
      src, /new Function\(`return \(\$\{disabledSrc\}\)`\)\(\)/,
      `${file} does not rebuild the shared disabled().`,
    );
  }
});

test('every in-page file that judges reachability rebuilds covered() rather than writing one', () => {
  // The third predicate, pinned the same way as the first two and for the same
  // reason: eight copies of visible() in three variants, and disabled() with a
  // copy that asked three of five questions. covered() is newer than both, so
  // this is the cheap moment to stop it happening a third time.
  // explore-press.mjs (then explore-walk.mjs) joined the list when a tour of Bootstrap chained forward
  // through the page under an open search overlay: its pressAdvance collector
  // asked `visible(el) && !el.disabled` and nothing else, so five clicks were
  // planned that Playwright refused for 15s each.
  for (const file of ['probe.mjs', 'probe-controls.mjs', 'explore-nav.mjs', 'explore-llm.mjs',
    'explore-press.mjs']) {
    const src = read(file);
    assert.doesNotMatch(
      src, /(const|function) covered\s*=?\s*\(el\) =>/,
      `${file} has grown its own covered(). It belongs in compute/explore/page-helpers.mjs.`,
    );
    assert.match(
      src, /new Function\(`return \(\$\{coveredSrc\}\)`\)\(\)/,
      `${file} does not rebuild the shared covered().`,
    );
  }
});

test('graph ports may be opacity 0 until hover', () => {
  // Shared visible() treats opacity <= 0.05 as hidden. Node editors fade
  // handles in on hover; that must not drop them from the probe.
  const src = read('probe-controls.mjs');
  assert.match(src, /portShown/, 'ports need their own visibility, not visible()');
});

test('an unlabeled graph node still owns its ports', () => {
  // node.innerText is often empty (icon-only boxes). Treating that as
  // "no node" dropped every [class*=handle] that was not a named library
  // class, so proposeBeam never saw a wire.
  const src = read('probe-controls.mjs');
  assert.match(src, /node@\$\{/,
    'nodeOf must name an unlabeled node by position, not return null');
});

test('probe.mjs reports what owns the page, because signature() cannot ask the browser', () => {
  // The one wiring in this change that `npm test` cannot execute: probePage
  // needs a browser. Pinned as text the way the collectors above are, because
  // the failure without it is the silent kind — every probe simply carries no
  // `overlay`, signature() falls back to the title, and the four screens come
  // back with no error anywhere.
  const src = read('probe.mjs');
  assert.match(src, /OVERLAY_OWNER_SRC/,
    'probe.mjs does not read overlayOwner(); signature() will never see an overlay.');
  assert.match(src, /overlay,?\n/,
    'probe.mjs reads the overlay but does not return it on the probe.');
});

test('a control is unreachable for two separate reasons, and one predicate reads both', () => {
  // The list this replaced was about to be fourteen `!c.disabled` filters, each
  // needing `&& !c.covered` added by hand. That is exactly how the refusal list
  // reached three copies with only one carrying the consequential verbs.
  assert.equal(operable({ disabled: false, covered: false }), true);
  assert.equal(operable({ disabled: true, covered: false }), false);
  assert.equal(operable({ disabled: false, covered: true }), false);
  assert.equal(operable(null), false);
});

test('every path that presses a control asks operable() whether it can be', () => {
  // The other half of the same defect. `covered` was collected on every nav
  // target and read by neither press path: pressForward gates on mayOperate,
  // which is a POLICY function about labels and whose site it is, and
  // pressAdvance built its own candidates in the page. Neither asked the one
  // predicate that exists for this — which is how a chain kept walking forward
  // under an overlay that intercepts every click.
  // Both press paths live in explore-press.mjs since the split from explore-walk.mjs.
  const src = read('explore-press.mjs');
  assert.match(src, /import \{[^}]*\boperable\b[^}]*\} from '\.\/descriptor\.mjs'/,
    'explore-press.mjs does not import operable()');
  assert.match(src, /operable\(t\)/,
    'pressForward does not ask whether its chosen target can be pressed at all');
});

test('every in-page file queries through deepQueryAll rather than the document', () => {
  // The third inverted guard, and the one with the widest blast radius: a
  // `document.querySelectorAll` finds nothing at all inside a shadow root and
  // says so with an empty array, which is what a page with no controls also
  // looks like. Bokeh 3 attaches an open root to EVERY widget view, so every
  // Panel dashboard probed as a bare `body` — profiles/w-search scaffolded two
  // hold beats and filmed a title card over a working application.
  for (const file of IN_PAGE) {
    const src = read(file)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1');
    assert.doesNotMatch(
      src, /document\.querySelectorAll\(/,
      `${file} queries the document directly. That stops at every shadow `
      + 'boundary — use deepQueryAll from compute/explore/page-helpers.mjs, which is '
      + 'shipped in as source by pageHelpers().',
    );
    assert.match(
      src, /new Function\(`return \(\$\{deepQuerySrc\}\)`\)\(\)/,
      `${file} does not rebuild the shared deepQueryAll().`,
    );
  }
});

test('deepQueryAll survives the trip through source, name and all', () => {
  // It recurses BY NAME, so an anonymised round trip is a ReferenceError in the
  // page — forty seconds into a recording, and no other test would see it.
  const rebuilt = new Function(`return (${DEEP_QUERY_SRC})`)();
  assert.equal(rebuilt.name, 'deepQueryAll', 'the name the recursion calls');
  assert.equal(rebuilt.length, deepQueryAll.length);
  for (const name of ['DESCRIPTOR_ATTRS', 'pageHelpers', 'visible', 'VISIBLE_SRC']) {
    assert.ok(!DEEP_QUERY_SRC.includes(name), `deepQueryAll closes over ${name}`);
  }
});

test('deepQueryAll walks open roots, and its count is the proof sel() needs', () => {
  // A stand-in for the browser: enough of the shape that the walk exercises the
  // recursion, the ordering, and the counting rule the uniqueness proof rests
  // on. Matching is by class only, which is all these assertions ask of it.
  const node = (cls, kids = []) => {
    const self = {
      cls,
      kids,
      querySelectorAll: (sel) => (sel === '*' ? self.kids
        : self.kids.filter((k) => k.cls === sel.replace(/^[a-z]*\./, ''))),
    };
    return self;
  };
  const inner = node('bk-tab');
  const other = node('bk-tab');
  const host = node('bk-Tabs');
  host.shadowRoot = node(null, [inner, other]);
  const doc = node(null, [host]);

  // The light DOM alone sees nothing — which is exactly what a Panel page looks
  // like, and is indistinguishable from a page with no tabs on it.
  assert.equal(doc.querySelectorAll('.bk-tab').length, 0);
  // TWO is the answer that makes sel() reject `div.bk-tab` as non-unique, and
  // rejecting it is what stops two tabs collapsing into one beat.
  assert.deepEqual(deepQueryAll(doc, '.bk-tab'), [inner, other]);
});

test('scopeOf hands back the tree an id is actually scoped to', () => {
  const root = { querySelector: () => null, getElementById: () => null };
  assert.equal(scopeOf({ getRootNode: () => root }), root);
  // A detached node, whose root answers nothing usable, falls back to the
  // document rather than throwing inside the page mid-capture. `document` is
  // the page's, not this runner's — stood in here for the one assertion.
  const had = 'document' in globalThis;
  const fallback = { querySelector: () => null };
  globalThis.document = fallback;
  try {
    assert.equal(scopeOf({ getRootNode: () => null }), fallback);
  } finally {
    if (!had) delete globalThis.document;
  }
});

test('isTab tells one tab from the strip around it and from a data table', () => {
  const el = (className, role = null) => ({ className, getAttribute: () => role });
  // Every one of these is on the same Panel dashboard, and `[class*="tab"]`
  // matches all of them. Three are not tabs, and the middle one is a grid whose
  // every cell would otherwise be collected as a screen to tour.
  assert.ok(isTab(el('bk-tab bk-active')), 'Bokeh, so every Panel app');
  assert.ok(isTab(el('bk-tab')));
  assert.ok(!isTab(el('bk-panel-models-tabs-Tabs')), 'the strip, not a tab');
  assert.ok(!isTab(el('bk-panel-models-tabulator-DataTabulator')), 'a data table');
  assert.ok(!isTab(el('pnx-tabulator')), 'the same table again');
  // The toolkits that suffix the label rather than ending on the word.
  assert.ok(isTab(el('mat-tab-label')));
  assert.ok(!isTab(el('mat-tab-group')), 'the container');
  // role is the author speaking, and it wins in both directions.
  assert.ok(isTab(el('anything', 'tab')));
  assert.ok(!isTab(el('bk-tab', 'tablist')));
  // The coarse net has to catch everything the predicate then judges.
  assert.match(TAB_CANDIDATES, /class\*="tab"/);
});

test('isTab and deepQueryAll close over nothing', () => {
  for (const [name, src] of [['isTab', IS_TAB_SRC], ['deepQueryAll', DEEP_QUERY_SRC]]) {
    for (const outside of ['TAB_CANDIDATES', 'pageHelpers', 'visible']) {
      assert.ok(!src.includes(outside), `${name} closes over ${outside}`);
    }
  }
});

test('disabled() reads aria-disabled as a value, not as a presence', () => {
  // aria-disabled="false" is an author saying ENABLED. A presence test here
  // would make the new guard eat live controls, which is a worse failure than
  // the one it was written for: it would be silent and it would shrink tours.
  assert.match(DISABLED_SRC, /getAttribute\('aria-disabled'\) === 'true'/);
  assert.match(DISABLED_SRC, /hasAttribute\('disabled'\)/);
  for (const name of ['DESCRIPTOR_ATTRS', 'pageHelpers', 'readControl']) {
    assert.ok(!DISABLED_SRC.includes(name), `disabled() closes over ${name}`);
  }
});

test('disabled() sees a control switched off by an ancestor <fieldset disabled>', () => {
  // The four questions disabled() used to ask are all about the element ITSELF,
  // and none of them is how a form is usually switched off. `<fieldset disabled>`
  // disables every control inside it without touching one of them: the IDL
  // property reflects only the element's own attribute, so `el.disabled` is
  // false, `hasAttribute('disabled')` is false, and a control the browser will
  // never let anyone touch reported as usable.
  //
  // A tour of Bootstrap's forms page planned a `type` beat on #disabledTextInput
  // and a press on the Submit button beside it — both inside one disabled
  // fieldset — and spent Playwright's whole actionability budget on each before
  // failing the run. `:disabled` is the browser's own answer to the question,
  // inheritance included, so ask it that.
  const off = {
    tagName: 'INPUT', disabled: false, readOnly: false,
    getAttribute: () => null, hasAttribute: () => false,
    matches: (s) => s === ':disabled',
  };
  assert.equal(disabled(off), true);

  // And the other direction, which is the expensive half to get wrong: a live
  // control read as disabled is dropped from the tour silently.
  const live = { ...off, matches: () => false };
  assert.equal(disabled(live), false);

  // A node with no `matches` at all — a stubbed DOM, or a non-Element — must
  // fall through to the four original questions rather than throw inside the
  // page, forty seconds into a recording.
  const bare = {
    tagName: 'DIV', getAttribute: () => 'true', hasAttribute: () => false,
  };
  assert.equal(disabled(bare), true);
});

/**
 * `visible()` reaches for two page globals (getComputedStyle, and the viewport
 * through ownerDocument). Node has neither, so a caller has to lend them —
 * which is also the only way to state what an element under a modal looks like.
 */
function element({ box, topAt = null, viewport = { innerWidth: 1600, innerHeight: 900 } }) {
  const el = {
    tagName: 'BUTTON',
    getBoundingClientRect: () => box,
    closest: () => null,
    contains: (other) => other === el,
    getRootNode: () => null,
    ownerDocument: {
      defaultView: viewport,
      elementFromPoint: () => topAt,
    },
  };
  return el;
}

const withStyle = (fn) => {
  const had = globalThis.getComputedStyle;
  // `position` comes off the node, so a test can stand an overlay up.
  globalThis.getComputedStyle = (n) => ({
    visibility: 'visible', display: 'block', opacity: '1', position: n?.position || 'static',
  });
  try { return fn(); } finally { globalThis.getComputedStyle = had; }
};

/**
 * `overlayOwner()` answers `covered()`'s second question of the WHOLE page
 * rather than of one control: is something fixed and viewport-sized on top of
 * everything, and if so, what is it?
 *
 * The walk needs the answer as an identity, not a boolean. A modal does not
 * replace the page underneath, so the probe of "search overlay over Alerts" and
 * "search overlay over Download" differ in title and headings — the fields that
 * belong to what is BEHIND it. Bootstrap's search overlay was opened from four
 * screens, hashed four ways, and a tour recorded four screens that are one
 * shot. See `signature()` in compute/explore/explore.mjs.
 */

/** A document, with only what overlayOwner reaches for. */
function documentWith(top, viewport = { innerWidth: 1600, innerHeight: 900 }) {
  return { defaultView: viewport, elementFromPoint: () => top };
}

/** Something fixed, filling the viewport — a modal. */
const modal = (over = {}) => ({
  tagName: 'DIV',
  position: 'fixed',
  parentElement: null,
  className: 'DocSearch-Container',
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 1600, height: 900 }),
  // covered() asks whether the control it is judging is INSIDE the overlay;
  // here it never is, which is the case that makes the two agree on `true`.
  contains: () => false,
  ...over,
});

test('overlayOwner() names the fixed, viewport-sized thing that owns the page', () => {
  withStyle(() => {
    assert.equal(overlayOwner(documentWith(modal())), 'div.DocSearch-Container');
  });
});

test('overlayOwner() gives two different modals two different names', () => {
  // The coarse direction is the expensive one, exactly as in signature(): one
  // name for every modal would tour the first and report the rest as seen.
  withStyle(() => {
    assert.notEqual(
      overlayOwner(documentWith(modal())),
      overlayOwner(documentWith(modal({ className: 'modal-dialog' }))),
    );
  });
});

test('overlayOwner() names an overlay that has no class at all', () => {
  // A name is what the walk dedupes on, so "no class" must still produce one
  // rather than a null that reads as "no overlay" and restores the bug.
  withStyle(() => {
    assert.equal(overlayOwner(documentWith(modal({ className: '', id: 'search' }))), 'div#search');
    assert.equal(overlayOwner(documentWith(modal({ className: '' }))), 'div');
  });
});

test('overlayOwner() ignores the generated half of a class list', () => {
  // The same filter explore-nav.mjs groups cards by: a state class and a hashed
  // one both change without the overlay changing, and either would make the
  // same modal hash two ways.
  withStyle(() => {
    assert.equal(
      overlayOwner(documentWith(modal({ className: 'is-open DocSearch-Container css-1749283' }))),
      'div.DocSearch-Container',
    );
  });
});

test('overlayOwner() says nothing about a sticky header or an ordinary page', () => {
  // The whole page under a sticky header is reachable, and refusing it would
  // empty every tour of every site that has one. Pinned here as well as on
  // covered() because this is the copy the WALK reads.
  withStyle(() => {
    const header = modal({
      tagName: 'HEADER',
      className: 'navbar',
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1600, height: 64 }),
    });
    assert.equal(overlayOwner(documentWith(header)), null);

    const content = modal({ tagName: 'SECTION', position: 'static', className: 'bd-content' });
    assert.equal(overlayOwner(documentWith(content)), null);

    assert.equal(overlayOwner(documentWith(null)), null);
  });
});

test('overlayOwner() and covered() agree about who owns the page', () => {
  // They ask the same question and cannot share an implementation: both are
  // stringified into the page, where a helper may close over nothing, so
  // covered() keeps its own copy of this walk. This is the pin that stops the
  // two drifting — the way the three collectors are pinned above.
  const view = { innerWidth: 1600, innerHeight: 900 };
  const belowTheFold = { left: 100, top: 4000, width: 80, height: 40 };
  for (const [top, owned] of [[modal(), true], [null, false],
    [modal({ tagName: 'HEADER', getBoundingClientRect: () => ({ left: 0, top: 0, width: 1600, height: 64 }) }), false],
    [modal({ position: 'static' }), false]]) {
    withStyle(() => {
      const el = element({ box: belowTheFold, viewport: view });
      el.ownerDocument.elementFromPoint = () => top;
      assert.equal(covered(el), owned, `covered() disagrees about ${top?.tagName}`);
      assert.equal(overlayOwner(documentWith(top, view)) !== null, owned,
        `overlayOwner() disagrees about ${top?.tagName}`);
    });
  }
});

test('overlayOwner() is self-contained, like every other helper shipped as source', () => {
  // It is stringified into a realm with no modules. A reference to anything
  // outside it is a ReferenceError forty seconds into a recording, not a build
  // error.
  for (const name of ['DESCRIPTOR_ATTRS', 'pageHelpers', 'readControl', 'covered']) {
    assert.ok(!OVERLAY_OWNER_SRC.includes(name), `overlayOwner() closes over ${name}`);
  }
});

test('covered() reports a control something else is on top of', () => {
  // The third way a control that "is there" cannot be operated, after hidden
  // and disabled — and the one the collectors could not see at all. A tour of
  // Bootstrap pressed Search, which opens the DocSearch modal, and the screen's
  // probe then collected the buttons on the page UNDERNEATH it. Playwright
  // found the Dropdown button visible, enabled and stable, and spent the whole
  // 15s budget on it:
  //
  //   <div class="DocSearch-Container" …> intercepts pointer events
  //
  // This is Playwright's own actionability question, asked at probe time: is
  // this element the one that would receive a click at its own centre?
  const box = { left: 100, top: 100, width: 80, height: 40 };
  withStyle(() => {
    const overlay = { tagName: 'DIV', contains: () => false };
    assert.equal(covered(element({ box, topAt: overlay })), true);

    // Clear at its centre: the ordinary case, and the expensive one to get
    // wrong — a false positive here silently shrinks every tour.
    assert.equal(covered(element({ box, topAt: null })), false);
  });
});

test('covered() only asks who is on top where it can see the answer', () => {
  // elementFromPoint is VIEWPORT space and returns null for a point outside it.
  // Read as "covered", that would refuse every control below the fold — which
  // is most of them, on a documentation page — and no error would say so. A
  // point it cannot judge is unknown, and unknown is not a refusal here.
  const below = { left: 100, top: 4000, width: 80, height: 40 };
  withStyle(() => {
    assert.equal(covered(element({ box: below, topAt: null })), false);
  });

  // The topmost element at a control's centre is routinely INSIDE it — the
  // label span of a button — or the label wrapping it. Neither is a cover.
  withStyle(() => {
    const box = { left: 100, top: 100, width: 80, height: 40 };
    const el = element({ box });
    const child = { tagName: 'SPAN', contains: () => false };
    el.contains = (other) => other === el || other === child;
    el.ownerDocument.elementFromPoint = () => child;
    assert.equal(covered(el), false);

    const wrapper = { tagName: 'LABEL', contains: (other) => other === el };
    el.ownerDocument.elementFromPoint = () => wrapper;
    assert.equal(covered(el), false);
  });
});

test('covered(): a fixed overlay across the viewport owns the page, fold or no fold', () => {
  // The half the centre test cannot reach, and the one that actually shipped.
  // Bootstrap's Dropdown example sits near the bottom of a long homepage, so at
  // probe time its centre is BELOW THE FOLD — which the centre test answers
  // "unknown" for, on purpose. Playwright then scrolls it into view at capture,
  // where the fixed DocSearch overlay is waiting on top of it, and the press
  // burned the whole 15s budget.
  //
  // A modal does not cover one control, it covers the viewport. So ask what is
  // on top at the CENTRE OF THE VIEWPORT, a point that always exists: if that
  // sits in something fixed and viewport-sized, nothing outside it can be
  // pressed, wherever it happens to be scrolled.
  const view = { innerWidth: 1600, innerHeight: 900 };
  const overlay = {
    tagName: 'DIV',
    position: 'fixed',
    parentElement: null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1600, height: 900 }),
    contains: () => false,
  };
  const belowTheFold = { left: 100, top: 4000, width: 80, height: 40 };
  withStyle(() => {
    const el = element({ box: belowTheFold, viewport: view });
    el.ownerDocument.elementFromPoint = () => overlay;
    assert.equal(covered(el), true);

    // Inside the overlay is where the screen now IS — the search field and its
    // results are exactly what this screen should film.
    const mine = element({ box: belowTheFold, viewport: view });
    mine.ownerDocument.elementFromPoint = () => ({ ...overlay, contains: () => true });
    assert.equal(covered(mine), false);
  });

  // Not every fixed thing is a modal. A sticky header is fixed and covers the
  // top of the viewport; refusing the whole page under one would empty every
  // tour of every site that has one.
  withStyle(() => {
    const header = {
      tagName: 'HEADER',
      position: 'fixed',
      parentElement: null,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1600, height: 64 }),
      contains: () => false,
    };
    const el = element({ box: belowTheFold, viewport: view });
    el.ownerDocument.elementFromPoint = () => header;
    assert.equal(covered(el), false);
  });

  // And an ordinary page: whatever is at the middle of the viewport is just
  // content, and it speaks for nothing but itself.
  withStyle(() => {
    const content = {
      tagName: 'SECTION',
      position: 'static',
      parentElement: null,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1600, height: 900 }),
      contains: () => false,
    };
    const el = element({ box: belowTheFold, viewport: view });
    el.ownerDocument.elementFromPoint = () => content;
    assert.equal(covered(el), false);
  });
});

test('visible() closes over nothing, and keeps the guard that was lost twice', () => {
  const body = VISIBLE_SRC;
  assert.match(body, /aria-hidden/, 'the guard the two weak copies had dropped');
  assert.match(body, /inert/);
  assert.match(body, /getBoundingClientRect/);
  for (const name of ['DESCRIPTOR_ATTRS', 'pageHelpers', 'readControl']) {
    assert.ok(!body.includes(name), `visible() closes over ${name}`);
  }
});

// ── refusals.mjs does not invent keys ──────────────────────────────────────

test('every field the refusal rules read is in the schema', () => {
  // The coupling that matters, and the one no type checker is here to enforce.
  // A rule that reaches for `control.ariaHidden` compiles, runs, reads
  // undefined on every control forever, and reports nothing.
  // Comments stripped first. This file's own prose talks *about* `control.x`,
  // and a test that fails on documentation would teach people to stop writing
  // it — which is the opposite of what the rules in there need.
  const src = read('refusals.mjs')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
  const ignore = new Set([
    // Not descriptor fields: mayOperate's own plumbing and the caller's list.
    'text', 'kind', 'refuse', 'ok', 'reason', 'length', 'label', 'selector',
    'disabled', 'checked', 'node', 'side', 'options', 'value',
  ]);
  const reached = new Set();
  for (const m of src.matchAll(/\bcontrol\.([A-Za-z_$][\w$]*)/g)) reached.add(m[1]);
  for (const field of reached) {
    if (ignore.has(field)) continue;
    assert.ok(
      DESCRIPTOR_KEYS.includes(field),
      `compute/plan/refusals.mjs reads control.${field}, which no collector writes. `
      + `Add it to DESCRIPTOR_ATTRS in compute/explore/descriptor.mjs, or stop reading it — `
      + 'a field nothing writes is permanently undefined, and undefined reads as "no".',
    );
  }
});

// ── the boundary check is the type system the isolate does not have ────────

test('a descriptor missing one key is caught, and the message names it', () => {
  const short = whole();
  delete short.rel;
  short.text = 'Next page';
  assert.throws(
    () => assertComplete([short], 'collectNav()'),
    (err) => {
      assert.match(err.message, /collectNav\(\)/, 'names the collector to fix');
      assert.match(err.message, /"rel"/, 'names the dropped field');
      assert.match(err.message, /Next page/, 'names the control it came from');
      return true;
    },
  );
});

test('a complete descriptor passes and is handed straight back', () => {
  const items = [whole()];
  assert.equal(assertComplete(items, 'probe()'), items);
});

test('a null value is complete; an absent key is not', () => {
  // The distinction the whole schema exists to preserve. `null` is the element
  // saying "I do not have this"; absent is the collector saying nothing at all,
  // and only one of those should stop a tour.
  const present = whole();
  assert.equal(isComplete(present), true);
  const absent = whole();
  delete absent.ariaExpanded;
  assert.equal(isComplete(absent), false);
});

test('anything that is not an object is refused before it reaches a rule', () => {
  assert.throws(() => assertComplete(['Search'], 'collectNav()'), /instead of a control descriptor/);
  assert.throws(() => assertComplete([null], 'collectNav()'), /instead of a control descriptor/);
});

// ── the log shows the structure, not the label ─────────────────────────────

test('a refusal logs the fields that decided it', () => {
  // The run that exposed the polarity flip printed `skipped Search homes near
  // me` — the bare-label view, which is exactly the view that was wrong.
  const lead = { ...whole(), text: 'Search homes near me', tag: 'button', type: 'submit', inForm: true, formInputTypes: ['text', 'email', 'tel'] };
  const line = describeControl(lead);
  assert.match(line, /Search homes near me/);
  assert.match(line, /email/, 'the form composition is what refused it');
  assert.match(line, /inForm/);
});

test('an incomplete descriptor says so in the log', () => {
  const bare = { text: 'Neighborhood' };
  assert.match(describeControl(bare), /INCOMPLETE/);
});

test('a plain control logs short', () => {
  // Every field is optional in the OUTPUT even though none is optional in the
  // descriptor — a button with no structure should not print nine nulls.
  const plain = { ...whole(), text: 'Save', tag: 'button' };
  const line = describeControl(plain);
  assert.match(line, /"Save"/);
  assert.ok(!line.includes('null,'), `expected no null fields, got ${line}`);
  assert.ok(!line.includes('INCOMPLETE'), 'a full descriptor is not incomplete');
});

// ── the reader itself, now that Node can reach it ──────────────────────────
//
// It ran only inside the browser until it moved here, so nothing in the suite
// had ever executed a line of it. These use a hand-rolled stand-in for an
// Element rather than a DOM library: the reader touches exactly four things —
// tagName, getAttribute, closest and querySelectorAll — and a fake that
// provides those is a smaller dependency than jsdom and pins the contract just
// as well.

/** The narrowest thing that behaves like the element readControl expects. */
const el = (tag, attrs = {}, form = null) => ({
  tagName: tag.toUpperCase(),
  getAttribute: (a) => (Object.hasOwn(attrs, a) ? attrs[a] : null),
  closest: (sel) => (sel === 'form' ? form : null),
});

const formOf = (...inputs) => ({
  querySelectorAll: () => inputs,
});
const input = (tag, type) => ({
  tagName: tag.toUpperCase(),
  getAttribute: (a) => (a === 'type' ? type : null),
});

test('an absent attribute is null, and null is not absent', () => {
  // The distinction the whole schema rests on. Every key present; the ones the
  // element does not have are null, so `undefined` downstream can only ever
  // mean the collector is broken.
  const d = readControl(el('button'), DESCRIPTOR_ATTRS);
  for (const key of DESCRIPTOR_KEYS) {
    assert.ok(Object.hasOwn(d, key), `${key} must be written even when absent`);
  }
  assert.equal(d.rel, null);
  assert.equal(isComplete(d), true);
});

test('aria-expanded stays tri-state', () => {
  // 'false' is a closed disclosure and must not coalesce to null, which would
  // read as "this is not a disclosure at all" — and a disclosure is one of the
  // few things third-party mode is allowed to press.
  assert.equal(readControl(el('button', { 'aria-expanded': 'false' }), DESCRIPTOR_ATTRS).ariaExpanded, 'false');
  assert.equal(readControl(el('button', { 'aria-expanded': 'true' }), DESCRIPTOR_ATTRS).ariaExpanded, 'true');
  assert.equal(readControl(el('button'), DESCRIPTOR_ATTRS).ariaExpanded, null);
});

test('placeholder is collected as a hint, not omitted', () => {
  // Absent from the schema, two inputs that share a class look identical and
  // pickTypeInput cannot prefer a prompt over a search.
  assert.equal(readControl(el('input', { placeholder: 'Search…' }), DESCRIPTOR_ATTRS).placeholder, 'Search…');
  assert.equal(readControl(el('input'), DESCRIPTOR_ATTRS).placeholder, null);
});

test('a control outside a form says so, rather than saying nothing', () => {
  const d = readControl(el('button'), DESCRIPTOR_ATTRS);
  assert.equal(d.inForm, false);
  assert.deepEqual(d.formInputTypes, []);
});

test('the form around a control is what refuses the lead form', () => {
  // The case the verb list gets backwards: a button called "Search homes near
  // me" over an email field.
  const lead = formOf(input('input', 'text'), input('input', 'email'), input('input', 'tel'));
  const d = readControl(el('button', { type: 'submit' }, lead), DESCRIPTOR_ATTRS, { text: 'Search homes near me' });
  assert.equal(d.inForm, true);
  assert.deepEqual(d.formInputTypes.sort(), ['email', 'tel', 'text']);
  assert.equal(mayOperate(d, { kind: 'third-party' }).ok, false);
});

test('a search form of plain inputs is not a lead form', () => {
  const search = formOf(input('input', 'search'), input('select', null));
  const d = readControl(el('button', { type: 'submit' }, search), DESCRIPTOR_ATTRS, { text: 'Search' });
  assert.deepEqual(d.formInputTypes.sort(), ['search', 'select']);
  assert.equal(mayOperate(d, { kind: 'third-party' }).ok, true);
});

test('an input with no type attribute counts as text', () => {
  // A bare <input> is a text field; reading it as null would drop it out of
  // both the contact and the query classification.
  const f = formOf(input('input', null));
  assert.deepEqual(readControl(el('button', {}, f), DESCRIPTOR_ATTRS).formInputTypes, ['text']);
});

test('tag is lowercased and text comes from the caller', () => {
  // Each collector labels differently — a checkbox in a table is named by its
  // row — so `text` is the one field the reader is told rather than reads.
  const d = readControl(el('A', { href: '/austin' }), DESCRIPTOR_ATTRS, { text: '1234 Elm St' });
  assert.equal(d.tag, 'a');
  assert.equal(d.text, '1234 Elm St');
  assert.equal(readControl(el('A'), DESCRIPTOR_ATTRS).text, null);
});

// ── the type ladder does not slide back down ───────────────────────────────

test('every module on the policy path is opted in to type checking', () => {
  // `tsconfig.json` has `checkJs: false`, so a file is checked only while it
  // carries `// @ts-check`. That makes the comment load-bearing: deleting one
  // line silences a whole file's worth of errors, which is a tempting way to
  // make `npm run typecheck` green and the exact opposite of what it is for.
  //
  // These are the modules that read a Descriptor or ask the policy a question.
  // If you widen the ladder, add the file here too.
  const OPTED_IN = [
    'descriptor.mjs', 'refusals.mjs',
    'explore-nav.mjs', 'explore-walk.mjs', 'plan.mjs', 'plan-controls.mjs',
    'navigate.mjs', 'scaffold.mjs', 'type-sample.mjs',
    // Split out of the files above; the descriptor and policy code went with them.
    'explore-press.mjs', 'plan-pick.mjs', 'plan-press.mjs',
    // The breadth loop and the per-target try judge targets and press under the
    // policy. Typecheck is what caught a variable stranded by that split.
    'explore-breadth.mjs', 'explore-target.mjs',
    // The saved walk, and the films cut from it.
    'walk-file.mjs', 'films.mjs', 'films-command.mjs',
    // The films agent and its writing team.
    'writing-team.mjs', 'team-pass.mjs', 'scripts-report.mjs',
    'film-state.mjs', 'films-agent.mjs',
  ];
  for (const file of OPTED_IN) {
    assert.match(
      read(file).slice(0, 200), /^\/\/ @ts-check/,
      `${file} lost its // @ts-check. With checkJs:false that silences the file `
      + 'entirely — npm run typecheck goes green while nothing is checked.',
    );
  }
});
