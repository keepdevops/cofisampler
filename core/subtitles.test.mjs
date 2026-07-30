/**
 * Subtitles are the one output that leaves herocap and gets parsed by someone
 * else's software — LinkedIn's SRT reader, Cloudflare's VTT reader, a browser's
 * <track>. A malformed timestamp there does not throw; it silently shows no
 * captions at all. So the arithmetic is tested directly, including the rounding
 * boundary that produces "00:00:60,000" if you decompose before rounding.
 *
 *   npm test        (node --test core/subtitles.test.mjs)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { timecode, spokenText, cuesFromTimeline, toSrt, toVtt } from './subtitles.mjs';

test('timecode formats both dialects and pads every field', () => {
  assert.equal(timecode(0), '00:00:00,000');
  assert.equal(timecode(1.42), '00:00:01,420');
  assert.equal(timecode(3661.007), '01:01:01,007');
  assert.equal(timecode(9.158, '.'), '00:00:09.158');
});

test('timecode rounds to ms before decomposing, never emitting :60', () => {
  // Decomposing first would floor to 59s and round the remainder to 1000ms.
  assert.equal(timecode(59.9996), '00:01:00,000');
  assert.equal(timecode(3599.9999), '01:00:00,000');
});

test('timecode clamps negatives instead of emitting an unparseable cue', () => {
  assert.equal(timecode(-2), '00:00:00,000');
});

test('timecode refuses a non-finite input loudly', () => {
  assert.throws(() => timecode(NaN), /finite/);
  assert.throws(() => timecode(undefined), /finite/);
});

test('spokenText prefers narration, falls back to caption, honours false', () => {
  assert.equal(spokenText({ caption: 'Ledgerly' }), 'Ledgerly');
  assert.equal(spokenText({ caption: 'Ledgerly', narration: 'Meet Ledgerly.' }),
    'Meet Ledgerly.');
  assert.equal(spokenText({ caption: 'Ledgerly', narration: false }), null);
  assert.equal(spokenText({ caption: '   ' }), null);
  assert.equal(spokenText({}), null);
});

test('spokenText collapses whitespace so TTS does not pause mid-phrase', () => {
  assert.equal(spokenText({ caption: 'Type,\n  and it\tresponds.' }),
    'Type, and it responds.');
});

const TIMELINE = {
  beats: [
    { id: '01-open', caption: 'Ledgerly', narration: 'Meet Ledgerly.', start: 1.42, end: 4.885 },
    { id: '02-look', caption: 'This is the part that matters.', start: 4.886, end: 9.158 },
    { id: '03-mute', caption: 'Not spoken', narration: false, start: 9.2, end: 11 },
    { id: '04-tiny', caption: 'Collapsed by degap', start: 11, end: 11.05 },
  ],
};

test('cuesFromTimeline drops silent and near-zero beats', () => {
  const cues = cuesFromTimeline(TIMELINE);
  assert.deepEqual(cues.map((c) => c.id), ['01-open', '02-look']);
  assert.equal(cues[0].text, 'Meet Ledgerly.');
});

test('cuesFromTimeline fails loudly on a timeline with no beats', () => {
  assert.throws(() => cuesFromTimeline({}), /no beats/);
  assert.throws(() => cuesFromTimeline(null), /no beats/);
});

test('SRT is 1-indexed and blank-line delimited', () => {
  const srt = toSrt(cuesFromTimeline(TIMELINE));
  assert.equal(srt,
    '1\n00:00:01,420 --> 00:00:04,885\nMeet Ledgerly.\n\n' +
    '2\n00:00:04,886 --> 00:00:09,158\nThis is the part that matters.\n');
});

test('VTT carries the WEBVTT header and beat ids as cue identifiers', () => {
  const vtt = toVtt(cuesFromTimeline(TIMELINE));
  assert.match(vtt, /^WEBVTT\n\n/);
  assert.match(vtt, /^01-open$/m);
  assert.match(vtt, /00:00:01\.420 --> 00:00:04\.885/);
});

test('VTT escapes < so a cue tag cannot swallow the line', () => {
  const vtt = toVtt([{ id: 'x', start: 0, end: 1, text: 'a < b & c' }]);
  assert.match(vtt, /a &lt; b &amp; c/);
});

test('empty cue lists produce an empty SRT and a header-only VTT', () => {
  assert.equal(toSrt([]), '');
  assert.equal(toVtt([]), 'WEBVTT\n\n');
});
