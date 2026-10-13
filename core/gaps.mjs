// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Dead air: stretches where the film was waiting on the stack rather than on
 * anything worth watching (weight loading, a long generation).
 *
 * Nothing here shortens a wait — capture always waits as long as correctness
 * demands. It only *records* the unwatchable middle so degap.mjs can
 * splice it out and re-time every caption to match.
 */

/**
 * Mark [from, to] as cuttable, keeping a margin at each end so the cut does not
 * land on the moment that made the wait interesting (text starting to stream, a
 * toast landing). A span shorter than `minGap` after the margins is not worth a
 * splice and is dropped.
 *
 * @returns the pushed gap, or null if it was too short to bother with.
 */
export function markDeadAir(gaps, {
  from, to, reason,
  keepHead = 2.5, keepTail = 1.0, minGap = 1.5,
  log,
} = {}) {
  if (!gaps || from == null || to == null) return null;
  const cutFrom = from + keepHead;
  const cutTo = to - keepTail;
  if (cutTo - cutFrom < minGap) return null;

  const gap = {
    from: Number(cutFrom.toFixed(3)),
    to: Number(cutTo.toFixed(3)),
    reason,
  };
  gaps.push(gap);
  if (log) {
    log(`  dead air marked for the cut: ${gap.from.toFixed(1)}s → ${gap.to.toFixed(1)}s ` +
        `(${(gap.to - gap.from).toFixed(1)}s) — ${reason}`);
  }
  return gap;
}
