// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pickSelector, looksGenerated, resolveSelectors, RANK, isSpecific,
} from './selector-rank.mjs';

const cand = (how, token, selector) => ({ how, token, selector });

/* ── Refusals ─────────────────────────────────────────────────────────────── */

test('nothing to anchor to means nothing is returned, not something plausible', () => {
  // A beat that cannot be anchored is skipped and reported. Inventing a
  // selector here would produce a beat that can only ever fail at capture.
  assert.equal(pickSelector([]), null);
  assert.equal(pickSelector(null), null);
  assert.equal(pickSelector(undefined), null);
});

test('it can only return a selector it was handed', () => {
  const given = [cand('path', null, 'div:nth-child(2) > button:nth-child(1)')];
  assert.equal(pickSelector(given), 'div:nth-child(2) > button:nth-child(1)');
});

test('a candidate with no selector string is not a candidate', () => {
  assert.equal(pickSelector([cand('testid', 'save', null), cand('path', null, '#a > b')]),
    '#a > b');
  assert.equal(pickSelector([cand('testid', 'save', '')]), null);
});

test('an unknown strategy loses to every known one but is still usable', () => {
  // A collector adding a strategy the ranker has not been taught about must not
  // silently outrank the ones it has — but it must not be dropped either, or a
  // new strategy would make elements unreachable instead of merely unpreferred.
  assert.equal(pickSelector([cand('wildcard', null, '#new'), cand('aria', 'Save', '[aria-label="Save"]')]),
    '[aria-label="Save"]');
  assert.equal(pickSelector([cand('wildcard', null, '#new')]), '#new');
});

/* ── The two bugs this exists for ─────────────────────────────────────────── */

test('a name Gradio regenerates loses to a testid on the labelling ancestor', () => {
  // profiles/distill, 2026-08-10: `input[name="radio-8"][value="MiniLLM"]` was
  // UNIQUE and therefore accepted, and was dead by capture time — clicking an
  // earlier radio renumbered the group to radio-14. 6 of 25 failed beats.
  const picked = pickSelector([
    cand('name-value', 'radio-8', 'input[name="radio-8"][value="MiniLLM"]'),
    cand('ancestor-testid', 'MiniLLM-radio-label', 'label[data-testid="MiniLLM-radio-label"] input'),
  ]);
  assert.equal(picked, 'label[data-testid="MiniLLM-radio-label"] input');
});

test('a NiceGUI component id loses even though ids normally win', () => {
  // `id="c123"` is a component index assigned at creation. It survives the page
  // but not the next session — so a selector scaffolded in `tour` can match a
  // DIFFERENT element at capture time, which fails silently rather than loudly.
  const picked = pickSelector([
    cand('id', 'c123', '#c123'),
    cand('path', null, 'div:nth-child(3) > button:nth-child(1)'),
  ]);
  assert.equal(picked, 'div:nth-child(3) > button:nth-child(1)');
});

test('a real id still beats a structural path', () => {
  // The demotion above is about generated tokens, not about ids. Demoting every
  // id would trade one brittleness for a worse one.
  const picked = pickSelector([
    cand('id', 'teacher-model', '#teacher-model'),
    cand('path', null, 'div:nth-child(3) > input:nth-child(1)'),
  ]);
  assert.equal(picked, '#teacher-model');
});

/* ── The ranking itself ───────────────────────────────────────────────────── */

test('an author-supplied name outranks a library-supplied one outranks a position', () => {
  const order = ['testid', 'ancestor-testid', 'port-attr', 'id', 'aria', 'name-value', 'class', 'path'];
  for (let i = 0; i < order.length - 1; i += 1) {
    assert.ok(RANK[order[i]] < RANK[order[i + 1]],
      `${order[i]} should outrank ${order[i + 1]}`);
  }
});

test('order of arrival does not decide the winner', () => {
  const a = cand('testid', 'save-button', '[data-testid="save-button"]');
  const b = cand('path', null, 'div:nth-child(1)');
  assert.equal(pickSelector([a, b]), pickSelector([b, a]));
});

test('a graph port attribute outranks a class every handle shares', () => {
  // CLAUDE.md: four React Flow handles all answered `div.react-flow__handle`.
  // The class route is unique here only by accident of there being one handle;
  // preferring the attribute keeps it working when a second appears.
  const picked = pickSelector([
    cand('class', 'react-flow__handle', 'div.react-flow__handle'),
    cand('port-attr', 'out-1', '[data-handleid="out-1"]'),
  ]);
  assert.equal(picked, '[data-handleid="out-1"]');
});

/* ── What counts as generated ─────────────────────────────────────────────── */

test('a token ending in a counter is generated', () => {
  for (const t of ['radio-8', 'radio-15', 'component-42', 'checkbox-3', 'mui-4823', ':r1:']) {
    assert.equal(looksGenerated(t), true, t);
  }
});

test('a short prefix followed by a run of digits is generated', () => {
  for (const t of ['c123', 'el4821', 'q9007']) {
    assert.equal(looksGenerated(t), true, t);
  }
});

test('a name someone chose is not generated, even with a digit in it', () => {
  for (const t of ['teacher-model', 'MiniLLM-radio-label', '4-radio-label', 'save', 'h1',
    'qwen2-config', 'step-two', 'sha256']) {
    assert.equal(looksGenerated(t), false, t);
  }
});

test('a name written for automation is trusted even when it ends in a number', () => {
  // A testid and a graph port id are not render artifacts — an author wrote
  // them down so a machine could find the thing. `out-1` is the port's
  // identity; demoting it below a structural path would defeat the strategy
  // that exists precisely so two ports stay distinguishable, which is the
  // difference between filming a connection and never planning one.
  assert.equal(pickSelector([
    cand('path', null, 'div:nth-child(9)'),
    cand('port-attr', 'out-1', '[data-handleid="out-1"]'),
  ]), '[data-handleid="out-1"]');

  assert.equal(pickSelector([
    cand('path', null, 'div:nth-child(9)'),
    cand('testid', 'row-2', '[data-testid="row-2"]'),
  ]), '[data-testid="row-2"]');

  // But an id or a form name gets no such benefit of the doubt: those are
  // where both observed failures came from.
  assert.equal(pickSelector([
    cand('path', null, 'div:nth-child(9)'),
    cand('id', 'row-2', '#row-2'),
  ]), 'div:nth-child(9)');
});

test('a missing token is not evidence of anything', () => {
  // `path` and `class` candidates carry no token. Treating absent as generated
  // would demote every structural selector below itself.
  assert.equal(looksGenerated(null), false);
  assert.equal(looksGenerated(undefined), false);
  assert.equal(looksGenerated(''), false);
});

/* ── Applying the ranking to a whole probe ────────────────────────────────── */

test('every element the probe reported candidates for gets one selector', () => {
  const probe = resolveSelectors({
    buttons: [{
      text: 'Launch',
      selectors: [
        { how: 'name-value', token: 'btn-3', selector: '[name="btn-3"]' },
        { how: 'testid', token: 'launch', selector: '[data-testid="launch"]' },
      ],
    }],
    radios: [{
      text: 'MiniLLM',
      selectors: [{ how: 'ancestor-testid', token: 'MiniLLM-radio-label', selector: 'label[data-testid="MiniLLM-radio-label"] input' }],
    }],
  });
  assert.equal(probe.buttons[0].selector, '[data-testid="launch"]');
  assert.equal(probe.radios[0].selector, 'label[data-testid="MiniLLM-radio-label"] input');
  assert.ok(!('selectors' in probe.buttons[0]), 'the candidate list is spent, not carried downstream');
});

test('an element nothing could anchor keeps a null selector rather than vanishing', () => {
  // probe.mjs already contracts to report `selector: null` for an element with
  // no stable handle — a caller decides what to do about it. Dropping the
  // element here would turn "we could not name this" into "this is not there".
  const probe = resolveSelectors({ buttons: [{ text: 'Launch', selectors: [] }] });
  assert.equal(probe.buttons.length, 1);
  assert.equal(probe.buttons[0].selector, null);
});

test('an element that already carries a selector is left alone', () => {
  // A driver that does its own picking — or an older probe — must still pass
  // through untouched, or resolving becomes mandatory for every driver.
  const probe = resolveSelectors({ buttons: [{ text: 'Launch', selector: '#launch' }] });
  assert.equal(probe.buttons[0].selector, '#launch');
});

test('candidates are resolved however deeply the probe nests them', () => {
  // Frames nest a whole probe inside the parent one, and controls arrive under
  // their own kind. A resolver that only knew the top level would silently skip
  // exactly the controls this change exists to fix.
  const probe = resolveSelectors({
    frames: [{
      controls: {
        checkboxes: [{ selectors: [{ how: 'id', token: 'c412', selector: '#c412' },
          { how: 'path', token: null, selector: 'div:nth-child(2)' }] }],
      },
    }],
  });
  assert.equal(probe.frames[0].controls.checkboxes[0].selector, 'div:nth-child(2)');
});

test('a shared class narrowed by its label still beats a positional path', () => {
  // probe.mjs:118-129 chose this deliberately and said why: a path is captured
  // now and clicked later, and an app that rebuilds its DOM in between (Gradio
  // does, on every tab switch) invalidates the nth-child indices — the click
  // then lands on whatever moved into that slot. Ranking must not undo that.
  assert.ok(RANK['class-text'] < RANK.path, 'class+text should outrank path');
  assert.ok(RANK['class-role'] < RANK.path, 'class+role should outrank path');
  assert.equal(pickSelector([
    cand('path', null, 'div:nth-child(4) > button:nth-child(2)'),
    cand('class-text', null, 'button.tab-nav'),
  ]), 'button.tab-nav');
});

/* ── evidence beats the prior ───────────────────────────────────────────── */

test('a strategy this app has broken with twice loses to an intact one', () => {
  // The whole point of recording rot. `testid` is the best prior there is, and
  // on an app that regenerates its test ids it is still the wrong answer.
  const cs = [cand('testid', 'go', '[data-testid=go]'), cand('path', null, 'div > button')];
  assert.equal(pickSelector(cs), '[data-testid=go]');
  assert.equal(pickSelector(cs, { rotted: { testid: 2 } }), 'div > button');
});

test('one break is not enough to overturn the prior', () => {
  const cs = [cand('testid', 'go', '[data-testid=go]'), cand('path', null, 'div > button')];
  assert.equal(pickSelector(cs, { rotted: { testid: 1 } }), '[data-testid=go]');
});

test('a rotted strategy still beats one nothing has been taught', () => {
  // Measured failure is worse than a good prior and better than no information.
  const cs = [cand('testid', 'go', '[data-testid=go]'), cand('telepathy', null, '???')];
  assert.equal(pickSelector(cs, { rotted: { testid: 3 } }), '[data-testid=go]');
});

test('a rotted strategy still beats a generated token', () => {
  const cs = [cand('id', 'go', '#go'), cand('id', 'c1234', '#c1234')];
  assert.equal(pickSelector(cs, { rotted: { id: 5 } }), '#go');
});

test('rot demotes a port anchor too, and a port keeps a unique selector', () => {
  // TOKEN_IS_IDENTITY exempts ports from being demoted for LOOKING counted-out
  // — a suspicion. Having watched it break twice is not a suspicion, and the
  // path is still one selector per port, which is what pickConnection needs.
  const cs = [cand('port-attr', 'out-1', '[data-handleid=out-1]'), cand('path', null, '.n:nth-child(2) .h')];
  assert.equal(pickSelector(cs, { rotted: { 'port-attr': 2 } }), '.n:nth-child(2) .h');
});

test('rot on a strategy nothing offered changes nothing', () => {
  const cs = [cand('id', 'go', '#go'), cand('path', null, 'div > button')];
  assert.equal(pickSelector(cs, { rotted: { class: 9 } }), '#go');
});

test('resolveSelectors carries the evidence into a nested probe', () => {
  const probe = { buttons: [{ selectors: [cand('testid', 'a', '[data-testid=a]'), cand('path', null, 'main > b')] }] };
  resolveSelectors(probe, { rotted: { testid: 2 } });
  assert.equal(probe.buttons[0].selector, 'main > b');
});

test('resolveSelectors keeps the strategy that produced the selector', () => {
  const probe = { buttons: [{ selectors: [cand('testid', 'a', '[data-testid=a]'), cand('path', null, 'main > b')] }] };
  resolveSelectors(probe);
  assert.equal(probe.buttons[0].selector, '[data-testid=a]');
  assert.equal(probe.buttons[0].selectorHow, 'testid');
});

test('an element nothing could name carries no strategy either', () => {
  const probe = { buttons: [{ selectors: [] }] };
  resolveSelectors(probe);
  assert.equal(probe.buttons[0].selector, null);
  assert.ok(!('selectorHow' in probe.buttons[0]));
});

test('a real id is specific; a path that merely starts at #root is not', () => {
  // Treating `#root > header > button:nth-child(3)` as an id dropped the
  // label filter, so capture clicked whatever currently sat in that child
  // index. Graph and Fix filmed as success and changed nothing.
  assert.equal(isSpecific('#save'), true);
  assert.equal(isSpecific('[data-testid="go"]'), true);
  assert.equal(isSpecific('[aria-label="Open"]'), true);
  assert.equal(isSpecific('#root > div:nth-child(1) > header > button:nth-child(3)'), false);
  assert.equal(isSpecific('button.auto-btn'), false);
});
