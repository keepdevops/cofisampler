// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Two things a written line may not claim, judged in English like `named` and
 * `stock` in rank.mjs. Both came from one live run of a local 7B writer over
 * the Cofiswarm take, and both lines passed every other check — each was
 * grounded, because the screen did say "Settings", and did show the file name.
 */

/**
 * Announcing an outcome the take did not film. A model shown "Settings" wrote
 * "Settings updated successfully" over a beat where nothing changed; asked
 * again, it wrote "The configuration changes have been applied" over a press
 * that had only opened a dialog. Both grounded, both invented.
 *
 * So each claimed outcome must be IN what was filmed: "online" needs "online"
 * among the filmed words. Matched by a five-letter stem so "saved" backs
 * "Saved ✓" and "launched" backs "Launching". "Successfully" names no outcome
 * of its own, so it needs only that something was filmed.
 */
const RESULT = /\b(?:success(?:fully)?|succeeded|updated|saved|launched|completed|created|applied|finished|deployed|is now (?:online|ready|live))\b/gi;
const SUCCESS = /^succe/i;

/**
 * The first claimed outcome `filmed` does not back, or null.
 *
 * @param {string} text
 * @param {Set<string>|null} filmed  lowercased words of what the take filmed;
 *   null when there is no take — no evidence is not evidence of nothing
 */
export function unfilmedResult(text, filmed) {
  if (!filmed) return null;
  for (const [claim] of String(text || '').matchAll(RESULT)) {
    if (SUCCESS.test(claim)) {
      if (filmed.size === 0) return claim;
      continue;
    }
    const stem = claim.toLowerCase().replace(/^is now /, '').slice(0, 5);
    if (![...filmed].some((w) => w.startsWith(stem))) return claim;
  }
  return null;
}

/**
 * Reading an identifier aloud. "qwen2.5-coder-7b-instruct-q4_k_m" is what the
 * Edit dialog shows, so it is grounded — and nobody would say it. Long, with a
 * digit and several separators, or carrying a quantisation tag or a model file
 * extension. "v1.2", "GPT-4", "Report.pdf" and "real-time" stay speakable.
 */
const QUANT = /\bq\d_k(?:_[sml])?\b|\.(?:gguf|safetensors|onnx)\b/i;

/** @param {string} text */
export function speaksIdentifier(text) {
  const t = String(text || '');
  if (QUANT.test(t)) return true;
  return t.split(/\s+/)
    .map((tok) => tok.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .some((tok) => tok.length >= 12 && /\d/.test(tok) && (tok.match(/[-_.]/g) || []).length >= 2);
}

/**
 * A result beat's line names something the result SHOWED.
 *
 * The outcome-verb list above leaked three lines from one 14B run — "is ready
 * to respond", "responds with a detailed system design", "is now shut down" —
 * because phrasing is unbounded. What the take showed is not. So a beat that
 * waits for a result is held to its own effect: the words of what appeared or
 * changed (never what disappeared), less the words of the control that was
 * pressed, since naming the cause is not describing the result. Nothing shown
 * means nothing to say.
 *
 * @param {string} text
 * @param {{ shown: Set<string>, press: Set<string> }|null} result  null: not a
 *   result beat, or no take to hold it to
 */
export function showsResult(text, result) {
  if (!result) return true;
  return tokens(text).some((w) => !result.press.has(w) && result.shown.has(w));
}

const SEGMENT = new Intl.Segmenter('en', { granularity: 'word' });

/** Lowercased words worth matching: four letters or more, or carrying a digit. */
export function tokens(text) {
  return [...SEGMENT.segment(String(text ?? ''))]
    .filter((s) => s.isWordLike)
    .map((s) => s.segment.toLocaleLowerCase('en'))
    .filter((w) => w.length >= 4 || /\d/.test(w));
}

/**
 * A line that lifts four words in a row from its pitch's example. The example
 * is there for its shape (compute/script/tones.mjs); a small model copies its
 * words too, and a sentence about "templates" read over a screen that has none
 * is an invented claim wearing the example's clothes.
 *
 * @param {string} text
 * @param {string|null|undefined} example
 */
export function copiesExample(text, example) {
  if (!example) return false;
  const words = (s) => String(s).toLocaleLowerCase('en').match(/[\p{L}\p{N}']+/gu) || [];
  const ex = words(example);
  const runs = new Set();
  for (let i = 0; i + 4 <= ex.length; i++) runs.add(ex.slice(i, i + 4).join(' '));
  const t = words(text);
  for (let i = 0; i + 4 <= t.length; i++) if (runs.has(t.slice(i, i + 4).join(' '))) return true;
  return false;
}
