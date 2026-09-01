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

/**
 * The film a failed beat burned, marked for the cut.
 *
 * A beat whose control never appears does not fail fast: it waits out the
 * locator timeout — 20 seconds by default — and the recording rolls the whole
 * time, filming a page doing nothing. Measured on a real site, one such beat put
 * 21.6 static seconds into a 65-second video.
 *
 * Marking rather than shortening, deliberately, and for the same reason as the
 * rest of this module: capture waits as long as correctness demands, and degap
 * decides what the viewer sees. Shortening the timeout instead would trade this
 * problem for a worse one — a beat that fails on a page which was merely slow.
 *
 * Less head margin than an ordinary wait (a failure has no interesting opening
 * moment to preserve) and a floor high enough that a selector which came back
 * "not found" immediately marks nothing at all.
 *
 * @param opts { from, to, id, log } — recording seconds, and the beat that failed
 */
export function markFailedBeat(gaps, { from, to, id, log } = {}) {
  return markDeadAir(gaps, {
    from,
    to,
    reason: `${id} failed — nothing changed on screen while it waited`,
    keepHead: 1.0,
    keepTail: 0.5,
    minGap: 2.0,
    log,
  });
}

/**
 * Everything before the first beat: launching, loading, settling.
 *
 * The recording starts when the browser context does, so the app's whole load
 * is on film — a still page with no caption over it, which is what the video
 * opens on. Measured on a real site: 3.8s on a warm run, 18.5s on a cold one,
 * and neither is anything a viewer needs to sit through.
 *
 * This stretch belongs to no beat, which is exactly why it survived until now:
 * every other gap is marked by the beat that waited, and there is no beat here
 * to do the marking.
 *
 * The LEADER is kept. capture holds a moment of clean UI before anything moves
 * so the encode never opens on a half-painted frame, and that hold is the tail
 * of this stretch — cutting it would reintroduce the thing it exists to prevent.
 *
 * @param opts { until, leader, log } — `until` is when the first beat begins
 */
export function markPreroll(gaps, { until, leader = 1.2, log } = {}) {
  return markDeadAir(gaps, {
    from: 0,
    to: until,
    reason: 'before the first beat — the app was still loading',
    keepHead: 0,          // the head is the least watchable part: a blank page
    keepTail: leader,
    minGap: 1.0,
    log,
  });
}
