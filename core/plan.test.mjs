import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planTour } from './plan.mjs';
import { judgeTarget } from './explore.mjs';
import { fitToTarget } from './fit.mjs';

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

const home = () => ({ ...screen('Home'), kind: 'home', url: 'http://app.test/' });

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

test('the button that RUNS the product outranks the one that configures it', () => {
  // The point of an application is to run it. herocap scored on length, word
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
