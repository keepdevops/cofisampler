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
  .filter((b) => ['goto', 'click', 'tabTo'].includes(b.action))
  .map((b) => `${b.action}:${b.url || b.text}`);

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
  assert.equal(/Hello from herocap/.test(t.text), false);
  assert.match(t.text, /A -> B/);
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
