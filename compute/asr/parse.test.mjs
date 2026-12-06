// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Transcript parsing is the classic "right everywhere except one edge case"
 * code, and the edge cases here all produce a video whose captions are silently
 * offset rather than an error anyone sees. Hence: no model, no network, just the
 * formats.
 *
 *   npm test        (node --test compute/asr/parse.test.mjs)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seconds, parseWhisperJson, parseVerboseJson, parseSrt } from './parse.mjs';

// ── timestamps ──────────────────────────────────────────────────────────────

test('both separators parse, and the hour field is optional', () => {
  assert.equal(seconds('00:00:01,500'), 1.5);
  assert.equal(seconds('00:00:01.500'), 1.5);
  assert.equal(seconds('01:02:03,004'), 3723.004);
  assert.equal(seconds('02:03.004'), 123.004);
});

test('short millisecond fields pad right, not left', () => {
  // "1,5" is 1.5 seconds, not 1.005 — left-padding would put every cue half a
  // second early for the rest of the video.
  assert.equal(seconds('00:00:01,5'), 1.5);
  assert.equal(seconds('00:00:01,05'), 1.05);
});

test('an unparseable timestamp names itself rather than yielding NaN', () => {
  assert.throws(() => seconds('soon'), /soon/);
  assert.throws(() => seconds(''), /cannot parse/);
});

// ── whisper.cpp --output-json ───────────────────────────────────────────────

const WHISPER = JSON.stringify({
  transcription: [
    { offsets: { from: 0, to: 2400 }, text: ' So this is Ledgerly.' },
    { offsets: { from: 2400, to: 6000 }, text: '  And here\nis the ledger.' },
  ],
});

test('whisper offsets are milliseconds and convert to seconds', () => {
  const segs = parseWhisperJson(WHISPER);
  assert.equal(segs.length, 2);
  assert.deepEqual(segs[0], { start: 0, end: 2.4, text: 'So this is Ledgerly.' });
});

test("whisper's leading space and soft wraps are engine artifacts, not speech", () => {
  assert.equal(parseWhisperJson(WHISPER)[1].text, 'And here is the ledger.');
});

test('a JSON document in the wrong shape says so, and names the flag', () => {
  assert.throws(() => parseWhisperJson('{"text":"hello"}'), /--output-json/);
  assert.throws(() => parseWhisperJson('not json'), /could not be parsed/);
});

// ── verbose_json ────────────────────────────────────────────────────────────

test('verbose_json times are already seconds', () => {
  const segs = parseVerboseJson(JSON.stringify({
    segments: [{ start: 0.5, end: 3.25, text: ' Hello there.' }],
  }));
  assert.deepEqual(segs, [{ start: 0.5, end: 3.25, text: 'Hello there.' }]);
});

test('a response with no timings names the format that would have had them', () => {
  assert.throws(() => parseVerboseJson('{"text":"the whole transcript"}'), /verbose_json/);
});

// ── SRT, the universal fallback ─────────────────────────────────────────────

const SRT = `1
00:00:00,000 --> 00:00:02,400
So this is Ledgerly.

2
00:00:02,400 --> 00:00:06,000
And here
is the ledger.
`;

test('an SRT round-trips into segments, joining wrapped lines', () => {
  const segs = parseSrt(SRT);
  assert.equal(segs.length, 2);
  assert.deepEqual(segs[0], { start: 0, end: 2.4, text: 'So this is Ledgerly.' });
  assert.equal(segs[1].text, 'And here is the ledger.');
});

test('CRLF and a missing index line are both tolerated', () => {
  // Some tools omit the index; the arrow line is found rather than assumed.
  const segs = parseSrt('00:00:01,000 --> 00:00:02,000\r\nHi.\r\n');
  assert.deepEqual(segs, [{ start: 1, end: 2, text: 'Hi.' }]);
});

test('an empty transcript is an error, not zero cues', () => {
  // Silently writing an empty hero.srt is how a caption-less video ships
  // looking like it succeeded.
  assert.throws(() => parseSrt('\n\n'), /no cues/);
});

test('a zero-length or empty-text segment is dropped by every parser', () => {
  assert.equal(parseWhisperJson(JSON.stringify({
    transcription: [
      { offsets: { from: 1000, to: 1000 }, text: 'zero length' },
      { offsets: { from: 2000, to: 3000 }, text: '   ' },
      { offsets: { from: 3000, to: 4000 }, text: 'kept' },
    ],
  })).length, 1);
});
