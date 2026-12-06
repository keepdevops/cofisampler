// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planTour } from './plan.mjs';
import { judgeTarget } from '../explore/explore.mjs';
import { fitToTarget } from './fit.mjs';
import { AGENT_RESULT_TIMEOUT } from './plan-controls.mjs';
import { DESCRIPTOR_KEYS } from '../explore/descriptor.mjs';

const screen = (name, over = {}) => ({
  name,
  kind: 'goto',
  url: `http://app.test/${name.toLowerCase()}`,
  digest: { title: name },
  probe: {
    ready: '#root',
    landmarks: [{ selector: 'main', tag: 'main', text: name }],
    buttons: [{ text: 'New invoice', selector: '#new', disabled: false }],
    inputs: [],
    scrollables: [],
    ...over,
  },
});

const home = (over = {}) => ({ ...screen('Home', over), kind: 'home', url: 'http://app.test/' });

// ── what the explorer will and will not visit ──────────────────────────────

test('a link inside the app is visited', () => {
  const j = judgeTarget({ kind: 'goto', text: 'Invoices', href: 'http://app.test/invoices' },
    'http://app.test/');
  assert.equal(j.ok, true);
});

test('the same host on another port is still the same application', () => {
  // A UI on :3000 linking to a console on :3001 is one app. Which ports things
  // were started on must not decide what the tour can see.
  const j = judgeTarget({ kind: 'goto', text: 'Console', href: 'http://app.test:3001/console' },
    'http://app.test:3000/');
  assert.equal(j.ok, true);
});

test('a link off the application is not followed', () => {
  const j = judgeTarget({ kind: 'goto', text: 'Docs', href: 'https://elsewhere.test/docs' },
    'http://app.test/');
  assert.equal(j.ok, false);
  assert.match(j.reason, /leaves the application/);
});

test('logging out is never pressed — it would end the tour', () => {
  for (const text of ['Log out', 'Sign Out', 'Delete project', 'Reset everything']) {
    const j = judgeTarget({ kind: 'goto', text, href: 'http://app.test/x' }, 'http://app.test/');
    assert.equal(j.ok, false, `${text} should not be visited`);
    assert.match(j.reason, /destructive or terminal/);
  }
});

test('mailto and javascript hrefs are not pages', () => {
  for (const href of ['mailto:a@b.test', 'javascript:void(0)']) {
    assert.equal(judgeTarget({ kind: 'goto', text: 'Contact', href }, 'http://app.test/').ok, false);
  }
});

test('an anchor on the same page is not another screen', () => {
  const j = judgeTarget({ kind: 'goto', text: 'Top', href: 'http://app.test/#top' },
    'http://app.test/');
  assert.equal(j.ok, false);
  assert.match(j.reason, /anchor/);
});

test('settings and billing rank below the real screens', () => {
  const real = judgeTarget({ kind: 'goto', text: 'Invoices', href: 'http://app.test/i' }, 'http://app.test/');
  const chrome = judgeTarget({ kind: 'goto', text: 'Billing', href: 'http://app.test/b' }, 'http://app.test/');
  assert.ok(real.rank < chrome.rank);
});

test('buttons are followed when asked, and --no-follow-buttons turns it off', () => {
  // The CLI passes followButtons: !flags['no-follow-buttons'], so this is ON in
  // every real run. The parameter still defaults off here because judgeTarget is
  // a rule, and a rule that assumes its own caller is one refactor from a hole.
  for (const kind of ['card', 'forward']) {
    const t = { kind, text: 'Router', selector: 'button.card' };
    assert.equal(judgeTarget(t, 'http://app.test/').ok, false, kind);
    assert.equal(judgeTarget(t, 'http://app.test/', { followButtons: true }).ok, true, kind);
  }
});

test('a dropdown option is a place to look even when following buttons is off', () => {
  // It is not a button. Turning --no-follow-buttons off must not hide graphs
  // that live behind a <select>.
  const t = { kind: 'option', text: 'alpha', selector: '#graph' };
  assert.equal(judgeTarget(t, 'http://app.test/').ok, true);
  assert.equal(judgeTarget(t, 'http://app.test/', { followButtons: false }).ok, true);
});

test('a lone forward button ranks below a link, so surer routes go first', () => {
  const link = judgeTarget({ kind: 'goto', text: 'Invoices', href: 'http://app.test/i' },
    'http://app.test/', { followButtons: true });
  const card = judgeTarget({ kind: 'card', text: 'Router', selector: 'b.c' },
    'http://app.test/', { followButtons: true });
  const fwd = judgeTarget({ kind: 'forward', text: 'Workspace Prompt', selector: '#wp' },
    'http://app.test/', { followButtons: true });
  assert.ok(link.rank < fwd.rank && card.rank < fwd.rank,
    'a lone button is the loosest signal and is tried last');
});

test('a destructive lone button is refused however it is reached', () => {
  const t = { kind: 'forward', text: 'Delete workspace', selector: '#rm' };
  assert.equal(judgeTarget(t, 'http://app.test/', { followButtons: true }).ok, false);
});

test('a destructive card stays refused even with --follow-buttons', () => {
  const card = { kind: 'card', text: 'Delete workspace', selector: 'button.card' };
  assert.equal(judgeTarget(card, 'http://app.test/', { followButtons: true }).ok, false);
});

// ── the plan ───────────────────────────────────────────────────────────────

test('a tour opens on the product and closes on it', () => {
  const { beats } = planTour({ screens: [home(), screen('Invoices')], name: 'ledgerly' });
  assert.equal(beats[0].id, '01-open');
  assert.equal(beats.at(-1).id, '99-outro');
});

test('each later screen gets a beat that navigates to it', () => {
  const { beats } = planTour({ screens: [home(), screen('Invoices')], name: 'ledgerly' });
  const nav = beats.find((b) => b.action === 'goto');
  assert.equal(nav.url, 'http://app.test/invoices');
});

test('a card screen is reached by returning home and pressing the card', () => {
  const card = { ...screen('Router'), kind: 'card', text: 'Router', selector: 'button.cf-card' };
  const { beats } = planTour({ screens: [home(), card], name: 'cofi' });
  const back = beats.find((b) => b.id.includes('-back-'));
  // The click that REACHES the card screen — the first one after the return leg.
  // Not simply the first click in the video: every screen now contributes a
  // press of its own, and the home screen's lands before this one.
  const press = beats.slice(beats.indexOf(back)).find((b) => b.action === 'click');
  assert.equal(back.action, 'goto');
  assert.equal(back.url, 'http://app.test/');
  assert.equal(press.selector, 'button.cf-card');
  assert.equal(press.text, 'Router');
  // The return leg must come first, or the click has nothing to press.
  assert.ok(beats.indexOf(back) < beats.indexOf(press));
});

test('a tour presses buttons by default — that is the demonstration', () => {
  const { beats } = planTour({ screens: [home()], name: 'ledgerly' });
  assert.equal(beats.some((b) => b.action === 'click'), true);
});

test('--no-press films navigation only', () => {
  const { beats, notes } = planTour({ screens: [home()], name: 'ledgerly', press: false });
  assert.equal(beats.some((b) => b.action === 'click'), false);
  assert.match(notes.join('\n'), /--no-press/);
});

test('every press is followed by a beat that films what it produced', () => {
  // A click with no awaitResult films a cursor moving and a spinner. The result
  // IS the demonstration, so the two are planned as a pair.
  const { beats } = planTour({ screens: [home()], name: 'ledgerly' });
  const i = beats.findIndex((b) => b.action === 'click');
  assert.ok(i >= 0, 'expected a click beat');
  assert.equal(beats[i + 1].action, 'awaitResult');
});

/* ── the button that does the agent's work ─────────────────────────────────── */

test('the control that runs the product outranks the one that configures it', () => {
  // A hero video of an agent platform that films "Configure Agents" and never
  // the swarm is a tour of a settings page. DOM order and the multi-word bonus
  // both favour the wrong one here, so the boost has to beat them together.
  const screens = [home({
    buttons: [
      { text: 'Configure Agents', selector: '#cfg', disabled: false },
      { text: '🚀 Launch Agent Swarm', selector: '#go', disabled: false },
    ],
  })];
  const { beats } = planTour({ screens, name: 'app' });
  assert.equal(beats.find((b) => b.action === 'click').selector, '#go');
});

test('agent work outranks ordinary work, which still outranks furniture', () => {
  const best = (labels) => {
    const screens = [home({
      buttons: labels.map((text, i) => ({ text, selector: `#b${i}`, disabled: false })),
    })];
    return planTour({ screens, name: 'app' }).beats.find((b) => b.action === 'click').label;
  };
  assert.equal(best(['Submit expenses', 'Orchestrate the crew']), 'Orchestrate the crew');
  assert.equal(best(['Export to CSV', 'Run analysis']), 'Run analysis');
  // "Create"/"Configure" are promoted by their OBJECT, never on their own —
  // otherwise every "Create account" button becomes the hero shot.
  assert.equal(best(['Create account', 'Create Agent']), 'Create Agent');
  assert.equal(best(['Save changes', 'Configure Agents']), 'Configure Agents');
});

test('a press that leaves the page is filmed after every other press on its screen', () => {
  // Every press on a screen is anchored to ONE probe of it. The first press
  // that follows a link throws that page away, and every later press then aims
  // a selector at a document that is no longer loaded. A tour of Bootstrap
  // pressed "Read the docs" and then failed on #home-tab and #profile-tab —
  // two controls that exist, on the page the tour had just left.
  //
  // Ordering, not refusing: the link is still pressed, last, where it can only
  // cost beats that have already been filmed.
  const screens = [home({
    buttons: [
      { text: 'Read the docs', selector: 'a.btn', href: 'http://app.test/docs', disabled: false },
      { text: 'Run analysis', selector: '#run', href: null, disabled: false },
      { text: 'Export to CSV', selector: '#csv', href: null, disabled: false },
    ],
  })];
  const clicks = planTour({ screens, name: 'app' }).beats
    .filter((b) => b.action === 'click').map((b) => b.label);
  assert.deepEqual(clicks.slice(-1), ['Read the docs']);
  assert.ok(clicks.includes('Run analysis') && clicks.includes('Export to CSV'), clicks.join(', '));
});

test('a second link press is filmed from a page that is back on screen', () => {
  // Deferring the leavers to the end of the block fixes the beats in FRONT of
  // them and nothing else: the first link still navigates, and the second link
  // press is then aimed at a document the browser has left. Bootstrap's
  // Download page plans four of them in a row — three guaranteed failures.
  //
  // Every one is still pressed. What goes between them is a goto back to the
  // screen, which is the same rule the tour already follows between screens,
  // and it needs no guess about whether a given href actually navigated.
  const screens = [{
    ...home({
      buttons: [
        { text: 'Download source', selector: '#a', href: 'http://app.test/a.zip', disabled: false },
        { text: 'Download examples', selector: '#b', href: 'http://app.test/b.zip', disabled: false },
        { text: 'View in Marketplace', selector: '#c', href: 'http://vs.test/x', disabled: false },
      ],
    }),
    url: 'http://app.test/download',
  }];
  const { beats } = planTour({ screens, name: 'app' });
  const tail = beats.filter((b) => b.action === 'click' || b.action === 'goto')
    .map((b) => `${b.action}:${b.label || b.url}`);
  // No return before the FIRST one: the screen is already on camera. One after
  // the LAST one, though — the next screen is often reached by pressing
  // something ON this one, and that route step is planned from this page.
  assert.deepEqual(tail, [
    'click:Download source',
    'goto:http://app.test/download',
    'click:Download examples',
    'goto:http://app.test/download',
    'click:View in Marketplace',
    'goto:http://app.test/download',
  ]);

  // And the chain, because fit drops by weight and these are the lightest beats
  // in the cut: a press that needs a reload to be reachable must say so, or fit
  // takes the reload and leaves the press to fail on the wrong page.
  const byId = new Map(beats.map((b) => [b.id, b]));
  const returns = beats.filter((b) => b.action === 'goto' && /-back-/.test(b.id));
  assert.equal(returns.length, 3);
  // Silent. These are plumbing — a 1.6s reload nobody asked for — and they
  // inherit the screen's name as their caption, which the narrator then reads
  // aloud: "Build fast, responsive sites with Bootstrap" is six words and ran
  // 0.37s past its window even at 1.35x. The caption stays; it re-announces
  // the screen for a reader, and costs no time.
  for (const back of returns) assert.equal(back.narration, false, back.id);
  for (const press of beats.filter((b) => b.action === 'click' && b.needs)) {
    assert.ok(byId.has(press.needs), `${press.id} needs a beat that is not in the cut`);
  }
  const afterReturn = beats.filter((b) => b.action === 'click')
    .filter((b) => byId.get(b.needs)?.action === 'goto');
  assert.equal(afterReturn.length, 2, 'each press after a return is anchored to it');
});

test('an in-page link is not treated as leaving', () => {
  // `#section` and javascript: go nowhere. Reordering on those would shuffle a
  // screen's presses for no reason, and the order they are in is the ranking.
  const screens = [home({
    buttons: [
      { text: 'Run analysis', selector: '#run', href: '#results', disabled: false },
      { text: 'Export to CSV', selector: '#csv', href: null, disabled: false },
    ],
  })];
  const clicks = planTour({ screens, name: 'app' }).beats
    .filter((b) => b.action === 'click').map((b) => b.label);
  assert.deepEqual(clicks, ['Run analysis', 'Export to CSV']);
});

test('a second press on a screen is filmed from a page that is back on screen', () => {
  // The href rule above catches a link. It cannot catch a <button> that
  // navigates by script, which has no href to read — and a tour of Devin
  // planned three of them on one screen: "Continue with GitHub" left for an
  // OAuth page, and the two behind it failed with "nothing matches
  // button.relative" — controls that exist, on the page just abandoned.
  //
  // Guessing which buttons navigate is what the href rule already refuses to
  // do. The invariant is the same either way: a press is anchored to a probe of
  // ONE screen, and arrival guarantees that screen is up for the FIRST press
  // only. Everything after it needs a return.
  const screens = [{
    ...home({
      buttons: [
        { text: 'Continue with GitHub', selector: 'button.a', disabled: false },
        { text: 'Continue with Windsurf', selector: 'button.b', disabled: false },
        { text: 'Continue with Google', selector: 'button.c', disabled: false },
      ],
    }),
    url: 'http://app.test/welcome',
  }];
  const { beats } = planTour({ screens, name: 'app' });
  const tail = beats.filter((b) => b.action === 'click' || b.action === 'goto')
    .map((b) => `${b.action}:${b.label || b.url}`);
  // Between, not after: a lone press on a screen is the common case and has
  // never been seen to strand a block, so it does not pay 1.6s for a reload.
  // A link still gets its trailing return — that rule is not weakened here.
  assert.deepEqual(tail, [
    'click:Continue with GitHub',
    'goto:http://app.test/welcome',
    'click:Continue with Windsurf',
    'goto:http://app.test/welcome',
    'click:Continue with Google',
  ]);
  const byId = new Map(beats.map((b) => [b.id, b]));
  const returns = beats.filter((b) => b.action === 'goto' && /-back-/.test(b.id));
  assert.equal(returns.length, 2);
  for (const back of returns) assert.equal(back.narration, false, back.id);
  // fit drops by weight, and a press that needs a reload to be reachable must
  // say so or fit takes the reload and leaves the press to fail.
  const afterReturn = beats.filter((b) => b.action === 'click')
    .filter((b) => byId.get(b.needs)?.action === 'goto');
  assert.equal(afterReturn.length, 2, 'each press after a return is anchored to it');
});

test('a screen with no URL of its own presses once and says what that costs', () => {
  // Reached by pressing through a flow, so there is nothing to reload. Same
  // answer the link path gives: press the first, and name the rest in the notes
  // rather than filming a beat that can only fail.
  const screens = [{
    ...home({
      buttons: [
        { text: 'Continue with GitHub', selector: 'button.a', disabled: false },
        { text: 'Continue with Windsurf', selector: 'button.b', disabled: false },
      ],
    }),
    url: null,
  }];
  const { beats, notes } = planTour({ screens, name: 'app' });
  const clicks = beats.filter((b) => b.action === 'click').map((b) => b.label);
  assert.deepEqual(clicks, ['Continue with GitHub']);
  assert.ok(notes.some((n) => /Continue with Windsurf/.test(n) && /no URL of its own/.test(n)),
    notes.join('\n'));
});

test('a form arc is never interrupted by a return', () => {
  // open → type → save is one arc across three beats, and a reload between them
  // throws away the state the arc exists to show. The rule is about presses
  // anchored to the same probe, not about every press.
  const screens = [home({
    buttons: [
      { text: 'Edit invoice', selector: '#edit', disabled: false },
      { text: 'Save', selector: '#save', disabled: false },
    ],
    inputs: [{ selector: '#title', type: 'text', label: 'Title' }],
  })];
  const { beats } = planTour({ screens, name: 'app' });
  assert.equal(beats.filter((b) => /-back-/.test(b.id)).length, 0);
});

test('the ranking is a boost, never a refusal', () => {
  // Nothing here may narrow what cofisample presses: a screen whose only button is
  // ordinary still gets pressed.
  const screens = [home({ buttons: [{ text: 'Export to CSV', selector: '#x', disabled: false }] })];
  const { beats } = planTour({ screens, name: 'app' });
  assert.equal(beats.find((b) => b.action === 'click').selector, '#x');
});

test('agent work is given time to answer; a page load is not', () => {
  // Launching a swarm is still thinking well after 30s, and the default gives
  // up and films the spinner. Only that press pays the longer wait.
  const resultFor = (text) => {
    const screens = [home({ buttons: [{ text, selector: '#b', disabled: false }] })];
    return planTour({ screens, name: 'app' }).beats.find((b) => b.action === 'awaitResult');
  };
  assert.equal(resultFor('🚀 Launch Agent Swarm').timeout, AGENT_RESULT_TIMEOUT);
  assert.ok(resultFor('Export to CSV').timeout < AGENT_RESULT_TIMEOUT);
});

test('a long wait is still dropped with the press that produces it', () => {
  // "A beat is never dropped alone." fit removes dependants transitively, and a
  // result waiting two minutes for a press that was cut is the worst version.
  const screens = [home({ buttons: [{ text: 'Launch Agent Swarm', selector: '#go', disabled: false }] })];
  const { beats } = planTour({ screens, name: 'app' });
  const press = beats.find((b) => b.action === 'click');
  const result = beats.find((b) => b.action === 'awaitResult');
  assert.equal(result.needs, press.id);
});

test('a press sits inside its own screen, not at the end of the video', () => {
  // Three of four presses failed on a real application because every press was
  // appended after all navigation: each was anchored to a different screen's
  // probe, so by the time it ran the browser was on the last screen. A press
  // must be adjacent to the beats of the screen it was planned from.
  const withButton = (n) => {
    const s = screen(n);
    return { ...s, probe: { ...s.probe, buttons: [{ text: `Run ${n}`, selector: `#r${n}`, disabled: false }] } };
  };
  const { beats } = planTour({ screens: [home(), withButton('A'), withButton('B')], name: 'x' });
  const at = (id) => beats.findIndex((b) => b.id === id);
  const pressA = beats.findIndex((b) => b.label === 'Run A');
  const pressB = beats.findIndex((b) => b.label === 'Run B');
  assert.ok(pressA >= 0 && pressB >= 0, 'both screens contribute a press');
  // Screen B's own beats all come after screen A's press.
  assert.ok(pressA < pressB, 'presses follow screen order');
  assert.ok(pressA < at('30-back-2') || at('30-back-2') === -1,
    "screen A's press precedes the navigation away from it");
});

test('a press is planned per screen, not once for the whole video', () => {
  const withButton = (n) => {
    const s = screen(n);
    return { ...s, probe: { ...s.probe, buttons: [{ text: `Run ${n}`, selector: `#r${n}`, disabled: false }] } };
  };
  const { beats } = planTour({ screens: [home(), withButton('A'), withButton('B')], name: 'x' });
  assert.ok(beats.filter((b) => b.action === 'click').length >= 3,
    'each screen with a button contributes a press');
});

test('a destructive button is never the one clicked', () => {
  const h = home();
  h.probe.buttons = [{ text: 'Delete everything', selector: '#rm', disabled: false }];
  const { beats, notes } = planTour({ screens: [h], name: 'x' });
  assert.equal(beats.some((b) => b.action === 'click'), false);
  assert.match(notes.join('\n'), /destroys/);
});

test('Cancel is pressed — it is a dialog action, not chrome', () => {
  // UTILITY used to penalise Cancel below the score floor, so a dialog whose
  // way out is Cancel never got a click beat. Close/Dismiss stay utility.
  const only = home();
  only.probe.buttons = [{ text: 'Cancel', selector: '#c', disabled: false }];
  const { beats } = planTour({ screens: [only], name: 'x' });
  assert.equal(beats.find((b) => b.action === 'click')?.label, 'Cancel');

  const mixed = home();
  mixed.probe.buttons = [
    { text: 'Cancel', selector: '#c', disabled: false },
    { text: 'Launch Agent Swarm', selector: '#go', disabled: false },
  ];
  const labels = planTour({ screens: [mixed], name: 'x' })
    .beats.filter((b) => b.action === 'click').map((b) => b.label);
  assert.ok(labels.includes('Cancel'), `Cancel missing from ${labels}`);
  assert.ok(labels.includes('Launch Agent Swarm'));
});

test('a button that DOES the work is exactly what gets pressed', () => {
  const h = home();
  h.probe.buttons = [
    { text: 'Settings', selector: '#s', disabled: false },
    { text: 'Launch Agent Swarm', selector: '#go', disabled: false },
  ];
  const { beats } = planTour({ screens: [h], name: 'x' });
  const click = beats.find((b) => b.action === 'click');
  assert.equal(click.label, 'Launch Agent Swarm', 'the verb outranks the utility control');
});

test('--refuse holds back a named button without stopping the rest', () => {
  const h = home();
  h.probe.buttons = [
    { text: 'Reindex everything', selector: '#ri', disabled: false },
    { text: 'Run report', selector: '#rr', disabled: false },
  ];
  const { beats, notes } = planTour({ screens: [h], name: 'x', refuse: ['Reindex everything'] });
  const clicks = beats.filter((b) => b.action === 'click');
  assert.equal(clicks.length, 1);
  assert.equal(clicks[0].label, 'Run report');
  assert.match(notes.join('\n'), /left alone/);
});

test('only one screen gets a typing beat, however many have inputs', () => {
  const withInput = (n) => ({
    ...screen(n),
    probe: { ...screen(n).probe, inputs: [{ selector: 'input', tag: 'input', disabled: false }] },
  });
  const { beats } = planTour({ screens: [home(), withInput('A'), withInput('B')], name: 'x' });
  assert.equal(beats.filter((b) => b.action === 'type').length, 1);
});

test('a scrollable screen is filmed by scrolling it, not holding on it', () => {
  const s = screen('Long');
  s.probe.scrollables = [{ selector: '.list', tag: 'div' }];
  const { beats } = planTour({ screens: [home(), s], name: 'x' });
  assert.ok(beats.some((b) => b.action === 'scroll' && b.selector === '.list'));
});

// ── the two halves together ────────────────────────────────────────────────

test('shortening a tour drops the last screens first, keeping the first', () => {
  const screens = [home(), screen('Two'), screen('Three'), screen('Four'), screen('Five')];
  const { beats } = planTour({ screens, name: 'x' });
  const pacing = { settle: 0.45, typeDelay: 45 };

  const short = fitToTarget({ beats, pacing, target: 20 });
  const survives = (name) => short.beats.some((b) => b.chapter === name);
  assert.equal(survives('Home'), true, 'the home screen must survive a short cut');
  assert.equal(survives('Five'), false, 'the last screen should be the first to go');
});

test('a longer target keeps screens a shorter one dropped', () => {
  const screens = [home(), screen('Two'), screen('Three'), screen('Four'), screen('Five')];
  const { beats } = planTour({ screens, name: 'x' });
  const pacing = { settle: 0.45, typeDelay: 45 };
  const short = fitToTarget({ beats, pacing, target: 20 }).beats.length;
  const long = fitToTarget({ beats, pacing, target: 90 }).beats.length;
  assert.ok(long > short, `90s kept ${long} beats, 20s kept ${short}`);
});

test('planning nothing is an error, not an empty video', () => {
  assert.throws(() => planTour({ screens: [], name: 'x' }), /no screens/);
});

test('every card branch replays its own card, not just the shared last step', () => {
  // The bug: screens 2..4 are siblings off the front door, each [its card,
  // "Configure Agents"]. Trimming to "new" steps dropped each card click and
  // left the capture pressing a button the app keeps disabled until one is
  // picked. Three beats failed in a real run.
  const branch = (card) => ({
    ...screen(card),
    kind: 'card',
    url: 'http://app.test/',
    steps: [{ selector: 'button.card', text: card }, { selector: 'button', text: 'Configure' }],
  });
  const { beats } = planTour({
    screens: [home(), branch('Orchestrator'), branch('Hierarchical'), branch('Router')],
    name: 'x',
  });
  for (const card of ['Orchestrator', 'Hierarchical', 'Router']) {
    assert.ok(
      beats.some((b) => b.action === 'click' && b.text === card),
      `${card} is never clicked — its screen is unreachable`);
  }
  // and the shared step is pressed once per branch, after its own card
  const order = beats.filter((b) => b.action === 'click').map((b) => b.text);
  for (const card of ['Orchestrator', 'Hierarchical', 'Router']) {
    assert.ok(order.indexOf(card) < order.indexOf('Configure', order.indexOf(card)),
      `${card} must be clicked before Configure`);
  }
});

test('one card then a corridor is not replayed from the front door', () => {
  // sequential used to require every screen after home to be route|deep.
  // A picker card is kind `card`, so Configure Agents + Workspace Prompt
  // replayed Fan-Out and Configure Agents before every later chapter.
  const card = {
    ...screen('Picked'),
    kind: 'card',
    url: 'http://app.test/',
    steps: [
      { selector: 'button.card', text: 'Fan-Out' },
      { selector: 'button', text: 'Configure Agents' },
    ],
  };
  const deep = {
    ...screen('Workspace'),
    kind: 'deep',
    url: 'http://app.test/',
    steps: [
      { selector: 'button.card', text: 'Fan-Out' },
      { selector: 'button', text: 'Configure Agents' },
      { selector: 'button', text: 'Workspace Prompt' },
    ],
  };
  const { beats } = planTour({ screens: [home(), card, deep], name: 'x' });
  const clicks = beats.filter((b) => b.action === 'click' || b.action === 'choose')
    .map((b) => b.text || b.label);
  assert.equal(clicks.filter((t) => t === 'Configure Agents').length, 1);
  assert.equal(clicks.filter((t) => t === 'Workspace Prompt').length, 1);
  assert.ok(clicks.includes('Fan-Out'));
});

test('the button that RUNS the product outranks the one that configures it', () => {
  // The point of an application is to run it. cofisample scored on length, word
  // count and DOM order, so given "Configure Agents" first and "Launch Agent
  // Swarm" second it filmed the configuration screen and never the swarm.
  const h = home();
  h.probe.buttons = [
    { text: 'Configure Agents', selector: '#c', disabled: false },
    { text: '🚀 Launch Agent Swarm', selector: '#go', disabled: false },
  ];
  const { beats } = planTour({ screens: [h], name: 'x' });
  assert.equal(beats.find((b) => b.action === 'click').label, '🚀 Launch Agent Swarm');
});

test('the decoration on an action verb does not hide it', () => {
  // Anchored patterns never match a string starting with a rocket, and this is
  // the exact label that motivated bareLabel() in the first place.
  const h = home();
  h.probe.buttons = [
    { text: 'Workspace Prompt', selector: '#w', disabled: false },
    { text: '▶ Run pipeline', selector: '#r', disabled: false },
  ];
  const { beats } = planTour({ screens: [h], name: 'x' });
  assert.equal(beats.find((b) => b.action === 'click').label, '▶ Run pipeline');
});

test('with no action verb, ordinary scoring still decides', () => {
  const h = home();
  h.probe.buttons = [
    { text: 'Configure Agents', selector: '#c', disabled: false },
    { text: 'Workspace Prompt', selector: '#w', disabled: false },
  ];
  const { beats } = planTour({ screens: [h], name: 'x' });
  assert.equal(beats.find((b) => b.action === 'click').label, 'Configure Agents');
});

test('one physical control is pressed once, even when it renames itself', () => {
  // macOS Calculator's clear key reports itself as "Clear" while there is input
  // and "All Clear" once there is none, with a different accessibility id for
  // each. The label rule sees two buttons; the screen has one. Filming both
  // means the second press is a guaranteed no-op — it fails verification and
  // films as a broken take, which is what happened on a real capture.
  const at = (x, y) => ({ x, y, w: 48, h: 48 });
  // Two screens, as the real tour produced: the step that REACHES the second
  // one presses the key while it reads "Clear", and that screen's own press
  // beat then finds the same key reading "All Clear".
  const screens = [
    home({ buttons: [{ text: '7', selector: 'ax:Seven', disabled: false, rect: at(452, 746) }] }),
    {
      ...screen('Cleared', {
        buttons: [{ text: 'All Clear', selector: 'ax:AllClear', disabled: false, rect: at(530, 716) }],
      }),
      kind: 'route',
      url: null,
      steps: [{ selector: 'ax:Clear', text: 'Clear', rect: at(530, 716) }],
    },
  ];
  const { beats, notes } = planTour({ screens, name: 'calculator' });
  const clears = beats
    .filter((b) => b.action === 'click')
    .filter((b) => b.selector === 'ax:Clear' || b.selector === 'ax:AllClear');
  assert.equal(clears.length, 1, `the same key was filmed twice: ${clears.map((b) => b.selector)}`);
  assert.ok(notes.some((n) => /same control as one already filmed/.test(n)),
    `held back silently — indistinguishable from a control cofisample never saw:\n${notes.join('\n')}`);
});

test('two controls at different positions are both still pressable', () => {
  // The position rule must not collapse a screen down to a single press.
  const screens = [
    home({ buttons: [{ text: 'Run', selector: '#run', disabled: false, rect: { x: 0, y: 0, w: 40, h: 20 } }] }),
    screen('Reports', { buttons: [{ text: 'Export', selector: '#exp', disabled: false, rect: { x: 60, y: 0, w: 40, h: 20 } }] }),
  ];
  const { beats } = planTour({ screens, name: 'app' });
  const pressed = beats.filter((b) => b.action === 'click').map((b) => b.selector);
  assert.ok(pressed.includes('#run') && pressed.includes('#exp'),
    `expected both presses, got ${pressed.join(', ')}`);
});

test('a probe with no rects is unaffected by the position rule', () => {
  // It never invents an identity that was not measured. The browser probe does
  // carry rects, but a hand-written profile need not.
  const screens = [home({ buttons: [{ text: 'Run', selector: '#run', disabled: false }] })];
  const { beats } = planTour({ screens, name: 'app' });
  assert.ok(beats.some((b) => b.action === 'click' && b.selector === '#run'));
});

test('a control the tour watched do nothing is not the shot', () => {
  // The tour records an `inert` outcome for a control it pressed and saw change
  // nothing. That evidence existed for macOS Calculator's "All Clear" and
  // "Change Sign" and never reached the planner, which chose them anyway — so
  // the beat could only fail verification and film as a broken take.
  const screens = [home({
    buttons: [
      { text: 'All Clear', selector: 'ax:AllClear', disabled: false, rect: { x: 0, y: 0, w: 40, h: 20 } },
      { text: 'Add Widget', selector: 'ax:Add', disabled: false, rect: { x: 60, y: 0, w: 40, h: 20 } },
    ],
  })];
  const lessons = [{ label: 'All Clear', outcome: 'inert' }];
  const { beats } = planTour({ screens, name: 'calculator', lessons });
  const press = beats.find((b) => b.action === 'click');
  assert.equal(press.selector, 'ax:Add', 'the inert control was chosen over a live one');
});

test('inert is a penalty, never a refusal — it is still pressed when it is all there is', () => {
  // learned.mjs is explicit: a press that changes nothing is not a trap. "Run"
  // can start a background job and look identical for a second, and refusing
  // those would take the product out of the video of the product.
  const screens = [home({
    buttons: [{ text: 'All Clear', selector: 'ax:AllClear', disabled: false, rect: { x: 0, y: 0, w: 40, h: 20 } }],
  })];
  const lessons = [{ label: 'All Clear', outcome: 'inert' }];
  const { beats } = planTour({ screens, name: 'calculator', lessons });
  assert.ok(beats.some((b) => b.action === 'click' && b.selector === 'ax:AllClear'),
    'the only control on the screen was refused rather than ranked last');
});

test('a form chapter is one sequence, not every toolbar click', () => {
  // Configure Agents: Restore, Auto-tune, Add, Edit, Save are all pressable.
  // The chapter is edit → type → save. The rest is chrome or the next screen.
  const { beats } = planTour({
    screens: [home({
      buttons: [
        { text: '↺ Restore defaults', selector: '#rd', disabled: false },
        { text: '⚡ Auto-tune to fit budget', selector: '#at', disabled: false },
        { text: 'Edit', selector: '#edit', disabled: false },
        { text: 'Save changes', selector: '#save', disabled: false },
        { text: '+ Add Agent', selector: '#add', disabled: false },
      ],
      inputs: [{ selector: 'textarea.desc', tag: 'textarea', disabled: false, text: '' }],
    })],
    name: 'x',
  });
  const clicks = beats.filter((b) => b.action === 'click').map((b) => b.label || b.text);
  assert.deepEqual(clicks, ['Edit', 'Save changes'], `got ${clicks.join(' → ')}`);
});

test('every work button on a screen is pressed, not just the best one', () => {
  // Generate used to win pickButton and Fix — the button the video exists to
  // show on a diagram tool — never ran. Length is fit.mjs's problem.
  const h = home();
  h.probe.buttons = [
    { text: 'Generate ✦', selector: '#gen', disabled: false },
    { text: 'Fix ✦', selector: '#fix', disabled: false },
    { text: 'Settings', selector: '#s', disabled: false },
  ];
  const { beats } = planTour({ screens: [h], name: 'x' });
  const labels = beats.filter((b) => b.action === 'click').map((b) => b.label);
  assert.ok(labels.includes('Generate ✦'), `Generate missing from ${labels}`);
  assert.ok(labels.includes('Fix ✦'), `Fix missing from ${labels}`);
  assert.equal(labels.includes('Settings'), false, 'utility chrome is not a press');
  assert.ok(labels.indexOf('Generate ✦') < labels.indexOf('Fix ✦'),
    'Generate (the stronger verb) is filmed before Fix');
});

test('a slash tab is a place, not the work the video exists to show', () => {
  // "Fix / Convert" starts with a work verb, so workBoost treated it as the
  // hero shot — and Generate, the button that actually does the work, ran
  // third. A slash (or a pipe) is the author naming a pair of destinations.
  const h = home();
  h.probe.buttons = [
    { text: 'Fix / Convert', selector: '#tab', disabled: false },
    { text: 'Generate ✦', selector: '#gen', disabled: false },
    { text: 'Fix ✦', selector: '#fix', disabled: false },
  ];
  const { beats } = planTour({ screens: [h], name: 'x' });
  const labels = beats.filter((b) => b.action === 'click').map((b) => b.label);
  assert.equal(labels[0], 'Generate ✦', `hero was ${labels[0]}`);
  assert.ok(labels.includes('Fix ✦'), `Fix missing from ${labels}`);
});

test('a #root nth-child path keeps the button label so capture clicks the named one', () => {
  // profiles/localhost: Graph's selector was `#root > … > button:nth-child(3)`.
  // isSpecific used to treat anything starting with `#` as an id and drop
  // `text`, so capture clicked that child index with no label check. The
  // timeline recorded success; the Graph view never opened.
  const h = home();
  h.probe.buttons = [{
    text: 'Graph',
    selector: '#root > div:nth-child(1) > header:nth-child(1) > div:nth-child(2) > button:nth-child(3)',
    disabled: false,
  }];
  const { beats } = planTour({ screens: [h], name: 'x' });
  const click = beats.find((b) => b.action === 'click');
  assert.equal(click.label, 'Graph');
  assert.equal(click.text, 'Graph');
});

test('a true id press does not add a text filter that can miss a glyph', () => {
  const { beats } = planTour({ screens: [home()], name: 'x' });
  const click = beats.find((b) => b.action === 'click');
  assert.equal(click.selector, '#new');
  assert.equal(click.text, undefined);
});

test('a picker grid is one card plus the advance, not every sibling', () => {
  const radios = ['Alpha', 'Beta', 'Gamma', 'Delta'].map((text, i) => ({
    text, selector: `#c${i}`, group: 'pick', checked: i === 0, disabled: false,
  }));
  const buttons = [
    ...radios.map((r) => ({ text: r.text, selector: r.selector, disabled: false })),
    { text: 'Configure Agents', selector: '#go', disabled: false },
  ];
  const { beats } = planTour({ screens: [home({ radios, buttons })], name: 'x' });
  const names = beats
    .filter((b) => b.action === 'click' || b.action === 'choose')
    .map((b) => b.text || b.label);
  const cards = names.filter((n) => ['Alpha', 'Beta', 'Gamma', 'Delta'].includes(n));
  assert.equal(cards.length, 1, `picker cards should be one action, got ${cards.join(', ')}`);
  assert.ok(names.some((n) => /Configure Agents/i.test(n)));
});

test('a work surface presses several buttons, not one', () => {
  const buttons = [
    { text: 'Launch Agent Swarm', selector: '#l', disabled: false },
    { text: 'Run pipeline', selector: '#r', disabled: false },
    { text: 'New Prompt', selector: '#n', disabled: false },
    { text: 'Session', selector: '#s', disabled: false },
    { text: 'Live Statistics', selector: '#st', disabled: false },
  ];
  const { beats } = planTour({ screens: [home({ buttons })], name: 'x' });
  const clicks = beats.filter((b) => b.action === 'click').map((b) => b.text || b.label);
  assert.ok(clicks.includes('Launch Agent Swarm'));
  assert.ok(clicks.includes('Live Statistics'), `places after launch, got ${clicks.join(' → ')}`);
  assert.ok(!clicks.includes('Run pipeline') && !clicks.includes('Session') && !clicks.includes('New Prompt'),
    `one launch sequence, not every verb, got ${clicks.join(' → ')}`);
});

test('adding an agent types a description and saves before leaving the card', () => {
  const { beats } = planTour({
    screens: [home({
      buttons: [
        { text: '+ Add Agent', selector: '#add', disabled: false },
        { text: 'Save', selector: '#save', disabled: false },
        { text: 'Cancel', selector: '#c', disabled: false },
      ],
      inputs: [{ selector: 'textarea.desc', tag: 'textarea', disabled: false, text: '' }],
    })],
    name: 'x',
  });
  const actions = beats
    .filter((b) => ['click', 'type'].includes(b.action))
    .map((b) => `${b.action}:${b.text || b.label || ''}`);
  const add = actions.findIndex((a) => /Add Agent/.test(a));
  const type = actions.findIndex((a) => a.startsWith('type:'));
  const save = actions.findIndex((a) => /Save/.test(a));
  assert.ok(add >= 0 && type > add && save > type,
    `add, type, save in order, got ${actions.join(' → ')}`);
});

test('one agent card is edited and closed, not every Edit on the roster', () => {
  const { beats } = planTour({
    screens: [home({
      buttons: [
        { text: '✎ Edit', selector: '#e1', disabled: false },
        { text: '✎ Edit', selector: '#e2', disabled: false },
        { text: 'Save Changes', selector: '#s', disabled: false },
        { text: 'Cancel', selector: '#c', disabled: false },
      ],
    })],
    name: 'x',
  });
  const clicks = beats.filter((b) => b.action === 'click').map((b) => b.label);
  assert.equal(clicks.filter((t) => /Edit/i.test(t)).length, 1, `got ${clicks.join(' → ')}`);
  assert.ok(clicks.some((t) => /Save Changes/i.test(t)), `dialog left, got ${clicks.join(' → ')}`);
});

test('an open agent card is edited and saved before Workspace Prompt', () => {
  const graph = home({
    buttons: [
      { text: '+ Add Agent', selector: '#add', disabled: false },
      { text: 'Edit', selector: '#edit', disabled: false },
      { text: 'Save changes', selector: '#save', disabled: false },
      { text: 'Workspace Prompt', selector: '#wp', disabled: false },
    ],
    inputs: [{ selector: 'textarea.desc', tag: 'textarea', disabled: false, text: '' }],
  });
  const work = {
    ...screen('Workspace Prompt'),
    kind: 'deep',
    url: 'http://app.test/',
    steps: [
      { selector: '#wp', text: 'Workspace Prompt' },
    ],
    probe: {
      ...screen('Workspace Prompt').probe,
      buttons: [{ text: 'Launch Agent Swarm', selector: '#l', disabled: false }],
      inputs: [{ selector: 'textarea.prompt', tag: 'textarea', disabled: false, text: '' }],
    },
  };
  const { beats } = planTour({ screens: [graph, work], name: 'x' });
  const labelOf = (b) => b.text || b.label || '';
  const seq = beats
    .filter((b) => ['click', 'type'].includes(b.action))
    .map((b) => (b.action === 'type' ? 'type' : labelOf(b)));
  assert.ok(seq.includes('Edit'), `edit the card, got ${seq.join(' → ')}`);
  assert.ok(!seq.includes('+ Add Agent'), 'the card is already there — edit it, do not add another');
  const typeAt = beats.findIndex((b) => b.action === 'type');
  const editAt = beats.findIndex((b) => b.action === 'click' && labelOf(b) === 'Edit');
  const saveAt = beats.findIndex((b) => b.action === 'click' && /Save changes/.test(labelOf(b)));
  const wpAt = beats.findIndex((b) => b.action === 'click' && /Workspace Prompt/.test(labelOf(b)));
  assert.ok(editAt < typeAt && typeAt < saveAt, `edit, type, save; got indices ${editAt},${typeAt},${saveAt}`);
  assert.ok(wpAt > saveAt, 'Workspace Prompt is after the card is saved');
});

test('launch runs, then a submitted prompt, then shutdown last', () => {
  const { beats } = planTour({
    screens: [home({
      buttons: [
        { text: 'Shutdown Agent Swarm', selector: '#x', disabled: false },
        { text: 'History', selector: '#h', disabled: false },
        { text: 'Launch Agent Swarm', selector: '#l', disabled: false },
      ],
      inputs: [{ selector: 'textarea.prompt', tag: 'textarea', disabled: false, text: '' }],
      scrollables: [{ selector: 'div.reports', tag: 'div' }],
    })],
    name: 'x',
  });
  const seq = beats
    .filter((b) => ['click', 'type', 'scroll', 'awaitResult'].includes(b.action))
    .map((b) => (b.action === 'click' ? (b.text || b.label) : b.action));
  const launch = seq.indexOf('Launch Agent Swarm');
  const typed = seq.indexOf('type');
  const shut = seq.indexOf('Shutdown Agent Swarm');
  assert.ok(launch >= 0 && typed > launch, `prompt after launch, got ${seq.join(' → ')}`);
  assert.equal(beats.find((b) => b.action === 'type')?.submit, true);
  assert.ok(seq.includes('scroll'), 'reports are scrolled after the wait');
  assert.ok(shut > typed, `shutdown last among the work, got ${seq.join(' → ')}`);
});

test('a work surface is given a prompt before its buttons are pressed', () => {
  const radios = ['Alpha', 'Beta', 'Gamma'].map((text, i) => ({
    text, selector: `#c${i}`, group: 'pick', checked: i === 0, disabled: false,
  }));
  const picker = home({
    radios,
    buttons: [
      ...radios.map((r) => ({ text: r.text, selector: r.selector, disabled: false })),
      { text: 'Configure Agents', selector: '#go', disabled: false },
    ],
    inputs: [{ selector: '#search', tag: 'input', disabled: false }],
  });
  const work = {
    ...screen('Workspace'),
    probe: {
      ...screen('Workspace').probe,
      buttons: [
        { text: 'Launch Agent Swarm', selector: '#l', disabled: false },
        { text: 'Run pipeline', selector: '#r', disabled: false },
        { text: 'Session', selector: '#s', disabled: false },
      ],
      inputs: [{ selector: 'textarea.prompt', tag: 'textarea', disabled: false, text: '' }],
    },
  };
  const { beats } = planTour({ screens: [picker, work], name: 'x' });
  const types = beats.filter((b) => b.action === 'type');
  assert.equal(types.length, 1);
  assert.equal(types[0].selector, 'textarea.prompt');
  assert.match(types[0].text, /Hello from cofisample/);
  const onWork = beats.filter((b) => b.chapter === 'Workspace');
  const typeAt = onWork.findIndex((b) => b.action === 'type');
  const launchAt = onWork.findIndex((b) => b.action === 'click' && /Launch/.test(b.text || b.label || ''));
  assert.ok(launchAt >= 0 && typeAt > launchAt,
    'the swarm is up before the prompt runs');
  assert.equal(onWork.find((b) => b.action === 'type')?.submit, true);
});

test('shutdown waits until the last screen that has it', () => {
  const work = {
    ...screen('Workspace'),
    kind: 'deep',
    url: 'http://app.test/',
    probe: {
      ...screen('Workspace').probe,
      buttons: [
        { text: 'Launch Agent Swarm', selector: '#l', disabled: false },
        { text: 'Shutdown Agent Swarm', selector: '#x', disabled: false },
      ],
      inputs: [{ selector: 'textarea.prompt', tag: 'textarea', disabled: false, text: '' }],
    },
  };
  const stats = {
    ...screen('Live Statistics'),
    kind: 'deep',
    url: 'http://app.test/',
    probe: {
      ...screen('Live Statistics').probe,
      buttons: [
        { text: 'History', selector: '#h', disabled: false },
        { text: 'Shutdown Agent Swarm', selector: '#x', disabled: false },
      ],
    },
  };
  const { beats } = planTour({ screens: [home(), work, stats], name: 'x' });
  const clicks = beats.filter((b) => b.action === 'click').map((b) => b.text || b.label);
  const shut = clicks.map((c, i) => (/Shutdown/.test(c) ? i : -1)).filter((i) => i >= 0);
  assert.equal(shut.length, 1, `shutdown once, got ${clicks.join(' → ')}`);
  assert.ok(clicks.indexOf('History') < shut[0], 'history before shutdown');
});

test('a later connect drops an earlier type into the code editor', () => {
  // Connect is the product; typing over the source is decoration. Capture that
  // typed first then wired ports found nothing — the document was gone.
  const h = home();
  h.probe.inputs = [{
    selector: 'div.cm-content', tag: 'div', disabled: false,
    text: '@startuml\nUser -> App\n@enduml',
  }];
  h.probe.buttons = [{ text: 'Fix ✦', selector: '#fix', disabled: false }];
  const graph = {
    ...screen('Graph'),
    kind: 'tab',
    text: 'Graph',
    selector: '[role="tab"]',
    url: 'http://app.test/',
    probe: {
      ready: '#root',
      landmarks: [{ selector: 'main', tag: 'main', text: 'Graph' }],
      buttons: [],
      inputs: [],
      scrollables: [],
      ports: [
        { selector: '[data-id=user-source]', side: 'source', node: 'User', disabled: false },
        { selector: '[data-id=app-target]', side: 'target', node: 'App', disabled: false },
      ],
    },
  };
  const { beats } = planTour({ screens: [h, graph], name: 'x' });
  assert.ok(beats.some((b) => b.action === 'connect'), 'expected a connect beat');
  assert.equal(beats.some((b) => b.action === 'type'), false,
    'type into the editor would destroy the ports connect needs');
});

// ── the press policy reaches the planner ───────────────────────────────────
//
// Threading, not rules: compute/plan/refusals.mjs owns what may be pressed, and these
// assert only that its answer actually arrives here. The mode was declared on
// the profile and parsed from the flag long before it changed a single beat.

/**
 * A button as a COLLECTOR produces it: every key in the schema present.
 *
 * Built from DESCRIPTOR_KEYS rather than hand-listed. A partial literal here
 * used to plan fine and is now refused as `unknown` — deliberately, because a
 * partial literal is exactly what production was passing when the third-party
 * policy inverted, and a test fixture that cannot happen on a real page proves
 * nothing about a real page.
 */
const control = (over = {}) => ({
  ...Object.fromEntries(DESCRIPTOR_KEYS.map((k) => [k, null])),
  inForm: false,
  formInputTypes: [],
  tag: 'button',
  disabled: false,
  ...over,
});

const listings = (over = {}) => ({
  ...screen('Results'),
  probe: {
    ready: '#root',
    landmarks: [{ selector: 'main', tag: 'main', text: 'Results' }],
    buttons: [
      control({ text: 'Search', selector: '#s', inForm: true, formInputTypes: ['search'] }),
      control({ text: 'Contact agent', selector: '#c', inForm: true, formInputTypes: ['email'] }),
    ],
    inputs: [],
    scrollables: [],
    ...over,
  },
});

test('a third-party plan presses search and never the control that emails someone', () => {
  const { beats } = planTour({
    screens: [listings()], name: 'x', kind: 'third-party',
  });
  const labels = beats.map((b) => b.text || b.label || '').join('|');
  assert.match(labels, /Search/);
  assert.doesNotMatch(labels, /Contact agent/);
});

test('the same screen in own-app mode presses it — the mode is the whole difference', () => {
  const { beats } = planTour({ screens: [listings()], name: 'x' });
  assert.match(beats.map((b) => b.text || b.label || '').join('|'), /Contact agent/);
});

test('the planner rules on the CONTROL, not just its label', () => {
  // "Search homes near me" is view-only WORDING on a transmitting FORM. If the
  // planner passes mayOperate a bare string, every structural rule is dead code
  // and this button is pressed — which mails a stranger.
  const { beats } = planTour({
    screens: [listings({
      buttons: [control({
        text: 'Search homes near me', selector: '#lead',
        inForm: true, formInputTypes: ['text', 'email', 'tel'],
      })],
    })],
    name: 'x',
    kind: 'third-party',
  });
  assert.doesNotMatch(beats.map((b) => b.text || b.label || '').join('|'), /Search homes near me/);
});

test('a refused control is reported, never silently missing', () => {
  const { notes } = planTour({ screens: [listings()], name: 'x', kind: 'third-party' });
  assert.match(notes.join('\n'), /Contact agent/);
});

// ── one typing beat per video, whichever planner emits it ──────────────────
//
// Two paths type: screenBeats (a plain screen's input) and plan.mjs's press
// block (after a form opener). The "already typed" flag used to live on two
// different objects — `state` in one, the caller's `opts` in the other — so
// neither path saw the other's beat and a tour typed twice.

const plainWithSearch = () => ({
  ...screen('Search'),
  probe: { ...screen('Search').probe, buttons: [],
    inputs: [{ selector: '#q', tag: 'input', disabled: false }] },
});
const formWithEdit = () => ({
  ...screen('Cards'),
  probe: { ...screen('Cards').probe,
    buttons: [
      { text: 'Edit', selector: '#edit', disabled: false },
      { text: 'Save changes', selector: '#save', disabled: false },
    ],
    inputs: [{ selector: 'textarea.desc', tag: 'textarea', disabled: false, text: '' }] },
});

test('a plain screen typed first means the later form is not typed into again', () => {
  const { beats } = planTour({ screens: [home({ buttons: [] }), plainWithSearch(), formWithEdit()], name: 'x' });
  const types = beats.filter((b) => b.action === 'type').map((b) => b.selector);
  assert.deepEqual(types, ['#q'], `got ${types.join(', ')}`);
});

test('a form typed first means a later plain screen is not typed into again', () => {
  const { beats } = planTour({ screens: [home({ buttons: [] }), formWithEdit(), plainWithSearch()], name: 'x' });
  const types = beats.filter((b) => b.action === 'type').map((b) => b.selector);
  assert.deepEqual(types, ['textarea.desc'], `got ${types.join(', ')}`);
});

test('planning does not write into the options it was given', () => {
  const opts = { screens: [home({ buttons: [] }), formWithEdit()], name: 'x' };
  planTour(opts);
  assert.equal('typedOn' in opts, false);
});
