/**
 * How a tour gets BACK to a screen it found.
 *
 * Every case here comes from one real failure: touring cofidiagrams (a React
 * SPA whose tabs do not change the URL) produced three `goto http://…/` beats
 * for three screens that had been reached by clicking. Each one reloaded the
 * front door, so the beats that followed filmed the wrong tab and 5 of 19 beats
 * failed — three selects that "never became visible", a graph connection whose
 * ports "never appeared", and a click on a tab that was no longer active.
 *
 *   node --test core/plan-screen.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { screenBeats } from './plan-screen.mjs';

const nav = (beats) => beats
  .filter((b) => ['goto', 'click', 'tabTo', 'selectOption'].includes(b.action))
  .map((b) => `${b.action}:${b.option || b.url || b.text}`);

const screen = (over = {}) => ({
  name: 'Graph', text: 'Graph', selector: 'button', probe: {}, ...over,
});

/* ── the same URL is the same screen, however it is spelled ─────────────── */

test('a trailing slash does not make the front door a different screen', () => {
  // page.url() normalises to a trailing slash; the URL a person types on the
  // command line does not. Comparing the two as raw strings is what emitted a
  // `goto` for a screen that IS the front door.
  const s = screen({ kind: 'forward', url: 'http://localhost:5180/', steps: [] });
  for (const home of ['http://localhost:5180', 'http://localhost:5180/']) {
    assert.deepEqual(nav(screenBeats(s, 1, 50, { homeUrl: home })), [],
      `homeUrl ${home} should not produce a goto`);
  }
});

test('nor does a default port, a case difference or a fragment', () => {
  const cases = [
    ['http://localhost:5180', 'http://LOCALHOST:5180/'],
    ['http://example.com', 'http://example.com:80/'],
    ['https://example.com', 'https://example.com:443/'],
    ['http://localhost:5180/', 'http://localhost:5180/#/'],
  ];
  for (const [home, url] of cases) {
    assert.deepEqual(nav(screenBeats(screen({ kind: 'forward', url }), 1, 50, { homeUrl: home })), [],
      `${url} vs ${home}`);
  }
});

test('a genuinely different URL still gets its goto', () => {
  const s = screen({ kind: 'forward', url: 'http://localhost:5180/reports' });
  assert.deepEqual(nav(screenBeats(s, 1, 50, { homeUrl: 'http://localhost:5180' })),
    ['goto:http://localhost:5180/reports']);
});

/* ── nothing that only exists on a screen outlives the beat that reaches it ─ */

/**
 * `needs` names a prerequisite so fit removes dependants transitively, and
 * controlBeats has always been given it. The two beats this file emits either
 * side of that call were not: the `-see-` hold and the `-ask-` type.
 *
 * A tour of Bootstrap pressed Search, which opens the DocSearch overlay, and
 * planned `30-see-2` (hover header.DocSearch-SearchBar) and `30-ask-2` (type
 * into #docsearch-input) against it. Neither said it depended on `30-to-2`, so
 * fit was free to drop the press and keep the two beats that only work once it
 * has run — typing into a search box that was never opened. It took three
 * re-tours and a hand-edited beats.json to get a cut that kept all three.
 */

test('the beat that looks at a screen depends on the beat that reaches it', () => {
  const s = screen({
    kind: 'forward', url: 'http://localhost:5180/',
    steps: [{ selector: 'button', text: 'Search' }],
    probe: { landmarks: [{ selector: 'header.searchbar' }] },
  });
  const beats = screenBeats(s, 2, 50, { homeUrl: 'http://localhost:5180' });
  const see = beats.find((b) => b.id.includes('-see-'));
  const to = beats.find((b) => b.id.includes('-to-'));
  assert.ok(see && to, 'expected both a route beat and a look beat');
  assert.equal(see.needs, to.id);
});

test('the beat that types into a screen depends on the beat that reaches it', () => {
  const s = screen({
    kind: 'forward', url: 'http://localhost:5180/',
    steps: [{ selector: 'button', text: 'Search' }],
    probe: { inputs: [{ selector: '#docsearch-input', type: 'text' }] },
  });
  const beats = screenBeats(s, 2, 50, { homeUrl: 'http://localhost:5180' });
  const ask = beats.find((b) => b.id.includes('-ask-'));
  const to = beats.find((b) => b.id.includes('-to-'));
  assert.ok(ask && to, 'expected both a route beat and a type beat');
  assert.equal(ask.needs, to.id);
});

test('on the screen the tour already starts on, neither claims a prerequisite', () => {
  // Home needs no arriving beat, and a `needs` pointing at a beat that does not
  // exist drops the dependant every single time — see plan-controls.mjs.
  const s = screen({
    kind: 'forward', url: 'http://localhost:5180/', steps: [],
    probe: { landmarks: [{ selector: 'main' }], inputs: [{ selector: '#q', type: 'text' }] },
  });
  const beats = screenBeats(s, 1, 50, { homeUrl: 'http://localhost:5180' });
  for (const b of beats.filter((x) => /-(see|ask)-/.test(x.id))) {
    assert.ok(!('needs' in b), `${b.id} claims a prerequisite that was never planned`);
  }
});

/* ── a screen reached by clicking is returned to by clicking ────────────── */

test('a screen reached by pressing a button replays that press', () => {
  // Not a goto: in an SPA the URL is the same, so a goto reloads the front door
  // and every later beat films the wrong screen. The click is the navigation.
  const s = screen({
    kind: 'forward', url: 'http://localhost:5180/',
    steps: [{ selector: 'button', text: 'Graph' }],
  });
  assert.deepEqual(nav(screenBeats(s, 1, 50, { homeUrl: 'http://localhost:5180' })), ['click:Graph']);
});

test('a screen reached by picking a dropdown option is replayed as selectOption', () => {
  // Clicking the picker label would only re-open the closed menu. The capture
  // has to choose the same option the explorer did, or the graph never loads.
  const s = screen({
    kind: 'option', url: 'http://localhost:5180/',
    steps: [{ selector: '#graph', text: 'alpha', action: 'selectOption', option: 'alpha' }],
  });
  assert.deepEqual(nav(screenBeats(s, 1, 50, { homeUrl: 'http://localhost:5180' })),
    ['selectOption:alpha']);
});

test('only the step that picks the option is a selectOption; the clicks before it stay clicks', () => {
  // The route a real CofiSwarm tour recorded to its "test1" screen: a card, the
  // wizard's next button, then the graph picker. Every step was planned as a
  // selectOption because the SCREEN's kind was 'option', so the card "click"
  // waited 8s for an <option> inside a <button> and the whole route fell over.
  const s = screen({
    kind: 'option', url: 'http://localhost:3000/',
    steps: [
      { selector: 'button.cf-pattern-card', text: 'Orchestrator' },
      { selector: 'button', text: 'Configure Agents →' },
      { selector: 'select.cf-graph__load', text: 'test1', action: 'selectOption', option: 'test1' },
    ],
  });
  assert.deepEqual(nav(screenBeats(s, 1, 50, { homeUrl: 'http://localhost:3000' })),
    ['click:Orchestrator', 'click:Configure Agents →', 'selectOption:test1']);
});

test('an option screen whose last step predates step actions still picks on that step', () => {
  // Routes stored before ownStep recorded `action` carry only selector + text.
  // The screen's kind then decides the ARRIVING step — and only that one.
  const s = screen({
    kind: 'option', url: 'http://localhost:3000/',
    steps: [
      { selector: 'button.cf-pattern-card', text: 'Orchestrator' },
      { selector: 'select.cf-graph__load', text: 'test1' },
    ],
  });
  assert.deepEqual(nav(screenBeats(s, 1, 50, { homeUrl: 'http://localhost:3000' })),
    ['click:Orchestrator', 'selectOption:test1']);
});

test('a tab is still switched to, not clicked blind', () => {
  const s = screen({ kind: 'tab', url: 'http://localhost:5180/', selector: '[role=tab]' });
  assert.deepEqual(nav(screenBeats(s, 1, 50, { homeUrl: 'http://localhost:5180' })), ['tabTo:Graph']);
});

test('the first screen is never navigated to — it is where the tour starts', () => {
  const s = screen({ kind: 'forward', url: 'http://localhost:5180/other' });
  assert.deepEqual(nav(screenBeats(s, 0, 50, { homeUrl: 'http://localhost:5180' })), []);
});

test('a forward screen with no steps still does not reload the front door', () => {
  // Belt and braces for the same failure: even if the explorer records nothing,
  // a screen whose URL is the front door must never be navigated to by URL.
  const s = screen({ kind: 'forward', url: 'http://localhost:5180/', steps: [] });
  assert.deepEqual(nav(screenBeats(s, 1, 50, { homeUrl: 'http://localhost:5180' })), []);
});

test('a code editor is typed a snippet, not a greeting', () => {
  const s = screen({
    kind: 'home',
    probe: {
      inputs: [{
        selector: 'div.cm-content',
        tag: 'div',
        disabled: false,
        text: '@startuml\nA -> B\n@enduml',
      }],
      buttons: [{ text: 'Fix ✦', selector: '#fix', disabled: false }],
      landmarks: [{ selector: 'main', tag: 'main' }],
    },
  });
  const t = screenBeats(s, 0, 50, {}).find((b) => b.action === 'type');
  assert.ok(t, 'expected a type beat');
  assert.equal(/Hello from cofisample/.test(t.text), false);
  assert.match(t.text, /A -> B/);
});

test('a full code editor is not typed over unless this screen is Fix', () => {
  // fill('') then 27 chars is how Graph connect lost User/App ports: the tour
  // probed the default PlantUML, capture typed over it, then the ports were gone.
  const plantuml = {
    selector: 'div.cm-content',
    tag: 'div',
    disabled: false,
    text: '@startuml\nUser -> App\n@enduml',
  };
  const tab = screen({
    kind: 'home',
    probe: {
      inputs: [plantuml],
      buttons: [{ text: 'Fix / Convert', selector: 'button', disabled: false }],
      landmarks: [{ selector: 'main', tag: 'main' }],
    },
  });
  assert.equal(screenBeats(tab, 0, 50, {}).some((b) => b.action === 'type'), false,
    'Fix / Convert is a tab, not a repair control');

  const empty = screen({
    kind: 'home',
    probe: {
      inputs: [{ selector: 'div.cm-content', tag: 'div', disabled: false, text: '' }],
      landmarks: [{ selector: 'main', tag: 'main' }],
    },
  });
  assert.ok(screenBeats(empty, 0, 50, {}).some((b) => b.action === 'type'),
    'an empty editor still gets a type beat');
});


test('a multi-page app still returns to the picker first', () => {
  // Where the screens really are different pages, the click that opens one is
  // only on the picker, so the tour has to go back to it.
  const s = screen({
    kind: 'card', url: 'http://example.com/detail',
    steps: [{ selector: 'button', text: 'Graph' }],
  });
  assert.deepEqual(nav(screenBeats(s, 1, 50, { homeUrl: 'http://example.com' })),
    ['goto:http://example.com', 'click:Graph']);
});

test('a graph is wired, not scrolled', () => {
  const s = {
    name: 'Configure Agents',
    kind: 'card',
    url: 'http://localhost:3000/',
    selector: 'button',
    text: 'Orchestrator',
    steps: [{ selector: 'button.card', text: 'Orchestrator' }],
    probe: {
      landmarks: [{ selector: 'header', tag: 'header', text: 'Choose Agent' }],
      buttons: [{ text: '+ Add Agent', selector: '#add', disabled: false }],
      scrollables: [{ selector: 'div.cf-screen', tag: 'div' }],
      ports: [
        { selector: '.react-flow__handle-a', side: 'source', node: 'A', disabled: false },
        { selector: '.react-flow__handle-b', side: 'target', node: 'B', disabled: false },
      ],
      inputs: [],
    },
  };
  const beats = screenBeats(s, 1, 50, { homeUrl: 'http://localhost:3000/', sequential: true });
  assert.equal(beats.some((b) => b.action === 'scroll'), false);
  assert.ok(beats.some((b) => b.action === 'connect'), 'expected a graph line');
});
