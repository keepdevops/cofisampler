// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  challengeVerdict, robotsVerdict, beatPaths, fetchRobots,
} from './access.mjs';

test('a 403 is a closed door', () => {
  assert.equal(challengeVerdict({ status: 403, title: '', text: '', url: 'https://x/' }).blocked, true);
});

test('a 429 is the same closed door, just politer', () => {
  assert.equal(challengeVerdict({ status: 429, title: '', text: '', url: 'https://x/' }).blocked, true);
});

test('the common challenge pages are recognised by name', () => {
  for (const title of ['Access Denied', 'Just a moment...', 'Are you a human?',
    'Attention Required! | Cloudflare', 'Pardon Our Interruption']) {
    assert.equal(challengeVerdict({ status: 200, title, text: '', url: 'https://x/' }).blocked, true, title);
  }
});

test('a captcha widget in the markup is a challenge whatever the title says', () => {
  const v = challengeVerdict({
    status: 200, title: 'Homes for sale', text: '<div class="g-recaptcha"></div>', url: 'https://x/',
  });
  assert.equal(v.blocked, true);
  assert.match(v.reason, /captcha/i);
});

test('a real page is not a challenge', () => {
  assert.equal(challengeVerdict({
    status: 200, title: 'Homes for sale in Austin, TX', text: '4,201 results', url: 'https://x/',
  }).blocked, false);
});

test('an unknown status is not evidence of anything', () => {
  // page.goto returns null for a same-document navigation, so status can be
  // undefined on a perfectly good page. Absent must never read as blocked.
  assert.equal(challengeVerdict({ status: undefined, title: 'Homes', text: '', url: 'https://x/' }).blocked, false);
  assert.equal(challengeVerdict().blocked, false);
});

test('the verdict names the fix, not just the fault', () => {
  const v = challengeVerdict({ status: 403, title: '', text: '', url: 'https://x/' });
  assert.match(v.reason, /refusing automated access/i);
  assert.match(v.reason, /by hand/i);
});

test('robots disallow is matched by prefix, and only for our agent', () => {
  const txt = 'User-agent: *\nDisallow: /homedetails\nAllow: /\n';
  assert.deepEqual(
    robotsVerdict(txt, ['/austin', '/homedetails/123']).disallowed, ['/homedetails/123']);
});

test('another agent group is not our group', () => {
  const txt = 'User-agent: Googlebot\nDisallow: /austin\n\nUser-agent: *\nDisallow: /admin\n';
  assert.deepEqual(robotsVerdict(txt, ['/austin', '/admin/x']).disallowed, ['/admin/x']);
});

test('a star group shared with another agent still binds us', () => {
  // Two User-agent lines above one set of rules is one group covering both.
  const txt = 'User-agent: Bingbot\nUser-agent: *\nDisallow: /private\n';
  assert.deepEqual(robotsVerdict(txt, ['/private/1']).disallowed, ['/private/1']);
});

test('an empty Disallow means nothing is disallowed, not everything', () => {
  // The classic robots.txt parsing bug: `Disallow:` with no value is the
  // documented way to say "crawl it all", and treating it as the empty prefix
  // makes it match every path on the site.
  assert.deepEqual(robotsVerdict('User-agent: *\nDisallow:\n', ['/a', '/b']).disallowed, []);
});

test('an unreachable or empty robots.txt disallows nothing', () => {
  assert.deepEqual(robotsVerdict('', ['/a']).disallowed, []);
  assert.deepEqual(robotsVerdict(null, ['/a']).disallowed, []);
});

test('comments and odd casing are still parsed', () => {
  const txt = '# hello\nuser-agent: *\n  disallow: /search   # no crawling search\n';
  assert.deepEqual(robotsVerdict(txt, ['/search?q=1']).disallowed, ['/search?q=1']);
});

test('a more specific Allow beats a broader Disallow', () => {
  const txt = 'User-agent: *\nDisallow: /\nAllow: /public\n';
  assert.deepEqual(robotsVerdict(txt, ['/public/a', '/private/a']).disallowed, ['/private/a']);
});

test('wildcards and end-anchors are honoured', () => {
  const txt = 'User-agent: *\nDisallow: /*/print$\n';
  const { disallowed } = robotsVerdict(txt, ['/a/print', '/a/print/x', '/a/preview']);
  assert.deepEqual(disallowed, ['/a/print']);
});

test('beatPaths reads the entry url and every goto', () => {
  const beats = [
    { id: 'a', action: 'hold' },
    { id: 'b', action: 'goto', url: '/austin' },
    { id: 'c', action: 'goto', url: 'https://x.test/homedetails/9' },
  ];
  assert.deepEqual(beatPaths(beats, 'https://x.test/start'),
    ['/start', '/austin', '/homedetails/9']);
});

test('beatPaths ignores a goto to another origin', () => {
  // robots.txt is per-origin. Judging another host's path against this host's
  // file would refuse a beat for a rule that does not govern it.
  assert.deepEqual(
    beatPaths([{ action: 'goto', url: 'https://other.test/x' }], 'https://x.test/'), ['/']);
  assert.deepEqual(beatPaths([{ action: 'goto', url: 'mailto:a@b.c' }], 'https://x.test/'), ['/']);
});

test('beatPaths survives a profile with no url at all', () => {
  assert.deepEqual(beatPaths([{ action: 'hold' }], undefined), []);
  assert.deepEqual(beatPaths(undefined, undefined), []);
});

test('fetchRobots returns empty and logs when the fetch fails', async () => {
  // Stubbed: no test here may touch the network. An unreachable robots.txt is
  // not a refusal, but it must not be indistinguishable from an allowing one.
  const lines = [];
  const boom = async () => { throw new Error('ECONNREFUSED'); };
  assert.equal(await fetchRobots('https://x.test', { log: (m) => lines.push(m), fetchImpl: boom }), '');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /robots\.txt/i);
});

test('fetchRobots returns empty on a 404 without pretending it failed', async () => {
  const fetchImpl = async () => ({ ok: false, status: 404, text: async () => 'nope' });
  assert.equal(await fetchRobots('https://x.test', { fetchImpl, log: () => {} }), '');
});

test('fetchRobots asks the right url and returns the body', async () => {
  let asked = null;
  const fetchImpl = async (u) => { asked = u; return { ok: true, status: 200, text: async () => 'User-agent: *\n' }; };
  const body = await fetchRobots('https://x.test/deep/page', { fetchImpl, log: () => {} });
  assert.equal(asked, 'https://x.test/robots.txt');
  assert.equal(body, 'User-agent: *\n');
});
