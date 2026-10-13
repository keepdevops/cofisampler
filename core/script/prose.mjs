// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
// Small prose helpers shared by the offline writer and its effect lines.

/** Trim to a whole word, so a caption never ends mid-syllable. */
export function clip(text, max) {
  const s = String(text).replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return (space > max * 0.5 ? cut.slice(0, space) : cut).replace(/[,;:.\s]+$/, '');
}

/** A sentence, however the source punctuated it. */
export const sentence = (text) => {
  const s = String(text).replace(/\s+/g, ' ').trim();
  if (!s) return null;
  // An ellipsis already ends the sentence — appending a full stop after one
  // gives "amount….", which a TTS engine reads as a stumble.
  return /[.!?…]["')\]]?$/.test(s) ? s : `${s}.`;
};
