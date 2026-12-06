// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Subtitles are the one output that leaves cofisample and gets parsed by someone
 * else's software — LinkedIn's SRT reader, Cloudflare's VTT reader, a browser's
 * <track>. A malformed timestamp there does not throw; it silently shows no
 * captions at all. So the arithmetic is tested directly, including the rounding
 * boundary that produces "00:00:60,000" if you decompose before rounding.
 *
 *   npm test        (node --test compute/pipeline/subtitles.test.mjs)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  timecode, spokenText, cuesFromTimeline, cuesFromTranscript, chunkCues, toSrt, toVtt,
  timeCuesToSpeech, sidecarCues, CUE_MIN_SECONDS,
} from './subtitles.mjs';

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

// ── Transcript cues: the sidecars when a real person is the narration ───────

test('transcript segments become cues with positional ids', () => {
  // Not beat ids: a transcript segment crosses beat boundaries mid-sentence,
  // which is the whole reason the sidecars stopped coming from the beat text.
  const cues = cuesFromTranscript([
    { start: 0, end: 2.4, text: ' So this is Ledgerly. ' },
    { start: 2.4, end: 6, text: 'And here is the ledger.' },
  ]);
  assert.deepEqual(cues.map((c) => c.id), ['t01', 't02']);
  assert.equal(cues[0].text, 'So this is Ledgerly.');
});

test('unreadably short and empty segments are dropped, and ids stay contiguous', () => {
  const cues = cuesFromTranscript([
    { start: 0, end: 0.05, text: 'blink' },
    { start: 1, end: 3, text: '  ' },
    { start: 3, end: 5, text: 'kept' },
  ]);
  assert.equal(cues.length, 1);
  assert.equal(cues[0].id, 't01', 'a dropped segment must not leave a gap in the numbering');
});

test('a non-array transcript is refused rather than silently yielding no captions', () => {
  assert.throws(() => cuesFromTranscript(null), /not an array/);
});

test('a cue short enough to read is left alone', () => {
  const one = [{ id: 't01', start: 0, end: 3, text: 'Short enough.' }];
  assert.deepEqual(chunkCues(one), one);
});

test('an over-long cue splits, and the pieces tile its window exactly', () => {
  const long = 'This is the ledger view where every posted entry lands, and it is '
    + 'the screen the finance team lives in all day long every single day.';
  const out = chunkCues([{ id: 't01', start: 10, end: 20, text: long }], { maxChars: 60 });
  assert.ok(out.length > 1, 'a 130-character line does not fit a caption box');
  assert.equal(out[0].start, 10);
  assert.equal(out.at(-1).end, 20);
  for (let i = 1; i < out.length; i++) {
    assert.equal(out[i].start, out[i - 1].end, 'pieces must not overlap or leave holes');
  }
  for (const c of out) assert.ok(c.text.length <= 60, `"${c.text}" is over the limit`);
});

test('a short line held far too long still splits — a stuck caption reads as a bug', () => {
  const out = chunkCues(
    [{ id: 't01', start: 0, end: 30, text: 'One. Two. Three. Four. Five. Six.' }],
    { maxChars: 200, maxSeconds: 6 });
  assert.ok(out.length > 1);
});

test('chunked cues are renumbered, so the SRT indices and ids agree', () => {
  const out = chunkCues([
    { id: 't01', start: 0, end: 4, text: 'First.' },
    { id: 't02', start: 4, end: 8, text: 'Second.' },
  ]);
  assert.deepEqual(out.map((c) => c.id), ['t01', 't02']);
});

test('a split never leaves a one-word runt to flash on screen', () => {
  // Verbatim from a real whisper transcript: greedy wrapping filled the first
  // piece to 84 chars and left "entry" alone, which chunkCues then held for
  // 0.28 seconds.
  const real = 'Right, so this is Ledgerly, and this is the Ledger view, '
    + 'which is where every posted entry';
  for (const cue of chunkCues([{ id: 't01', start: 0, end: 4.6, text: real }])) {
    assert.ok(cue.text.split(/\s+/).length > 1, `"${cue.text}" is a single-word cue`);
    assert.ok(cue.end - cue.start > 0.5, `"${cue.text}" is on screen for ${cue.end - cue.start}s`);
  }
});

test('balanced pieces stay near each other in length', () => {
  const text = 'a'.repeat(40) + ' ' + 'b'.repeat(40) + ' ' + 'c'.repeat(10);
  const lens = chunkCues([{ id: 't01', start: 0, end: 9, text }], { maxChars: 60 })
    .map((c) => c.text.length);
  // Greedy would give [40+1+... ] and a 10-char tail; balanced must not.
  assert.ok(Math.max(...lens) - Math.min(...lens) < 60 * 0.6,
    `pieces are lopsided: ${lens.join(', ')}`);
});

// ── Cue identity across a split, and cues timed to the speech ────────────────

test('a split cue keeps the id of the beat it came from', () => {
  // The VTT cue identifier is the only thread back from a caption file to the
  // beat in beats.json that produced it. Renumbering every piece to t01 cut it.
  const long = 'Deploy pushes this workspace live, and everything under it, to '
    + 'the production cluster your team already runs.';
  const out = chunkCues([{ id: 'b03-press', start: 0, end: 8, text: long }], { maxChars: 60 });
  assert.ok(out.length > 1);
  assert.deepEqual(out.map((c) => c.id), ['b03-press', 'b03-press.2']);
});

test('a cue with no id of its own is still numbered positionally', () => {
  const out = chunkCues([{ start: 0, end: 4, text: 'First.' }, { start: 4, end: 8, text: 'Next.' }]);
  assert.deepEqual(out.map((c) => c.id), ['t01', 't02']);
});

test('a cue ends when its line stops being spoken, not when the beat does', () => {
  // A two-second line under an eight-second hold left the caption on screen for
  // six silent seconds, which reads as a stuck player.
  const out = timeCuesToSpeech(
    [{ id: 'b01', start: 1, end: 9, text: 'Meet Ledgerly.' }],
    { b01: 2 }, 20);
  assert.equal(out[0].end, 3);
});

test('a line that overruns its beat keeps its caption up, but never past the next', () => {
  const out = timeCuesToSpeech([
    { id: 'b01', start: 0, end: 4, text: 'A line too long for its window.' },
    { id: 'b02', start: 5, end: 9, text: 'The next one.' },
  ], { b01: 6, b02: 1 }, 20);
  assert.equal(out[0].end, 5);       // 6s of speech, clamped to b02's start
  assert.equal(out[1].end, 6);
});

test('the last cue never runs past the end of the video', () => {
  const out = timeCuesToSpeech([{ id: 'b09', start: 18, end: 20, text: 'Bye.' }], { b09: 9 }, 20);
  assert.equal(out[0].end, 20);
});

test('a cue with no measured speech keeps the timing the beat gave it', () => {
  const out = timeCuesToSpeech([{ id: 'b01', start: 0, end: 4, text: 'Unmeasured.' }], {}, 20);
  assert.equal(out[0].end, 4);
});

test('a line too short to read still gets the minimum on-screen time', () => {
  const out = timeCuesToSpeech([{ id: 'b01', start: 0, end: 4, text: 'Go.' }], { b01: 0.05 }, 20);
  assert.equal(out[0].end, 0 + CUE_MIN_SECONDS);
});

// ── The sidecars follow the voice, not the beat ─────────────────────────────

test('a sidecar cue is as long as the line was actually spoken', () => {
  const cues = [
    { id: 'b01', start: 0, end: 10, text: 'Meet Ledgerly.' },
    { id: 'b02', start: 10, end: 14, text: 'Close your books.' },
  ];
  const report = [
    { id: 'b01', spoken: 1.5, tempo: 1 },
    { id: 'b02', spoken: 2.7, tempo: 1.35 },   // 2s audible after the speed-up
  ];
  const out = sidecarCues(cues, report, 20);
  assert.equal(out[0].end, 1.5);               // not 10, which is the beat
  assert.equal(out[1].end, 12);                // 10 + 2.7/1.35
});

test('a line that overran its window keeps its caption up past the beat', () => {
  // fitTempo clamps at 1.35×, so this line runs 1.9s past a 4s beat. The caption
  // disappearing mid-sentence is the visible half of that defect.
  const cues = [{ id: 'b01', start: 0, end: 4, text: 'A line with far too much in it.' }];
  const out = sidecarCues(cues, [{ id: 'b01', spoken: 8, tempo: 1.35 }], 20);
  assert.ok(out.at(-1).end > 4, `caption ended at ${out.at(-1).end}, with speech still running`);
});

test('a long line is split into cues a caption box can hold', () => {
  const long = 'Deploy pushes this workspace live, and everything configured under '
    + 'it, to the production cluster your team already runs, in one step.';
  const out = sidecarCues([{ id: 'b03', start: 0, end: 12, text: long }],
    [{ id: 'b03', spoken: 9, tempo: 1 }], 20);
  assert.ok(out.length > 1, 'a 130-character cue does not fit a caption box');
  for (const c of out) assert.ok(c.text.length <= 84, `"${c.text}" is over the limit`);
  assert.equal(out[0].id, 'b03');               // still points back at the beat
  assert.equal(out.at(-1).end, 9);              // and the split tiles the speech
});

test('a cue carries the role that speaks it', () => {
  const cues = cuesFromTimeline({ beats: [
    { id: '30-ask', start: 1, end: 4, caption: 'Can it read my Postgres?', voice: 'customer' },
  ] });
  assert.equal(cues[0].voice, 'customer');
});

test('a cue with no role carries null, not undefined', () => {
  // null is "the profile voice"; undefined would survive a JSON round-trip
  // as an absent key and read the same, but every consumer here compares
  // against null and a mixed representation is how the two drift apart.
  const cues = cuesFromTimeline({ beats: [
    { id: '01-open', start: 0, end: 3, caption: 'Meet Ledgerly' },
  ] });
  assert.equal(cues[0].voice, null);
});
