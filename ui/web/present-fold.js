// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Folding a recorded take back into the video.
 *
 * `present` writes a clip and stops, but the pipeline it belongs to does not —
 * compute/present/present.mjs's own header spells out the order:
 *
 *   capture → degap → overlay → render      the silent cut
 *   present                                 record yourself narrating it
 *   narrate → overlay → render              fold the voice and the pip back in
 *
 * The browser only ever ran the middle line. A real profile ended a morning
 * with four takes in its capture/ and none of them in a video, which reads as
 * "the camera does not work" rather than "nothing composited it".
 *
 * Split into its own module, and taking `run` as an argument, because no test
 * in this repo executes DOM code — see the header on any web/*.test.mjs. The
 * order of these three stages is the whole behaviour, so it lives where a test
 * can reach it.
 *
 * No arguments are passed to overlay: `present` writes presenter.enabled and
 * presenter.source into profile.mjs when a take lands, so the clip is a profile
 * setting like any other. That is deliberate — the alternative was handing the
 * browser a filesystem path to pass back as `--presenter`, and core/
 * server-status.mjs already declines to send one out for exactly that reason.
 *
 * @param {(stage: string) => Promise<boolean>} run  a stage runner; false means
 *        the stage did not finish, which INCLUDES an abandoned take
 * @returns {Promise<boolean>} whether the take reached a video
 */
export async function foldInTake(run) {
  // Esc abandons a take, and that is an ordinary outcome rather than a fault.
  // Folding in anyway spends a minute re-rendering the video that was already
  // there, and the result would look exactly like a take that had worked.
  if (!await run('present')) return false;
  // render reads what overlay wrote. Going on after a failed overlay exports
  // the previous filter graph — a video that silently lacks the pip.
  if (!await run('overlay')) return false;
  return !!await run('render');
}
