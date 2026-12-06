// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What happens to a take AFTER it is recorded.
 *
 * `present` writes a clip and stops. The pipeline it belongs to does not:
 *
 *   capture → degap → overlay → render      the silent cut
 *   present                                 record yourself narrating it
 *   narrate → overlay → render              fold the voice and the pip back in
 *
 * That third line (compute/present/present.mjs's own header) had no implementation in the
 * browser: the button ran one stage and finished, so four takes existed in a
 * real profile's capture/ and none of them was in a video. The fold-in needs no
 * arguments — `present` now writes presenter.enabled and presenter.source into
 * profile.mjs, so overlay reads the clip from the profile like any other
 * setting. See addPresenterTake in data/profile-edit.mjs.
 *
 *   node --test web/present-fold.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foldInTake } from './present-fold.js';

/** A runStage that records what it was asked to run and says it worked. */
const spy = (results = {}) => {
  const calls = [];
  const run = async (stage) => { calls.push(stage); return results[stage] ?? true; };
  return { calls, run };
};

test('a finished take is composited and exported without being asked twice', () => {
  const { calls, run } = spy();
  return foldInTake(run).then(() => {
    assert.deepEqual(calls, ['present', 'overlay', 'render']);
  });
});

test('an abandoned take composites nothing', async () => {
  // Esc abandons a take, and that is an ordinary outcome, not a fault. Folding
  // in anyway spends a minute re-rendering the video that was already there —
  // and it would look like the take had worked.
  const { calls, run } = spy({ present: false });
  await foldInTake(run);
  assert.deepEqual(calls, ['present']);
});

test('a failed composite does not go on to export', async () => {
  // render reads what overlay wrote. Exporting after a failed overlay ships the
  // previous filter graph, which is a video that silently lacks the pip.
  const { calls, run } = spy({ overlay: false });
  await foldInTake(run);
  assert.deepEqual(calls, ['present', 'overlay']);
});

test('the fold-in reports whether the take reached a video', async () => {
  assert.equal(await foldInTake(spy().run), true);
  assert.equal(await foldInTake(spy({ present: false }).run), false);
  assert.equal(await foldInTake(spy({ render: false }).run), false);
});
