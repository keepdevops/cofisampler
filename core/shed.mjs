// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Drop the last encoded cut of a profile.
 *
 * work/ and dist/ are the contract of one capture → render. Overwriting
 * beats.json without removing them is how the preview player keeps showing
 * the previous video after a walk that wrote a new script — and how render
 * refuses a leftover timeline whose beat ids no longer match.
 *
 * Does not touch beats.json or profile.mjs. Those are the script; this is
 * the picture that was made from an earlier one.
 */

import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const CUT_DIRS = ['work', 'dist'];

/**
 * @param dir  the profile directory
 * @param log  optional line printer
 * @returns { removed: string[] }  the directory names that were actually there
 */
export function shedCut(dir, log = () => {}) {
  if (!dir) throw new Error('shed: no profile directory');
  const removed = [];
  for (const name of CUT_DIRS) {
    const p = join(dir, name);
    if (!existsSync(p)) continue;
    rmSync(p, { recursive: true, force: true });
    removed.push(name);
  }
  if (removed.length) {
    log(`✓ shed ${removed.join(' and ')} — the last video does not belong to the next cut`);
  }
  return { removed };
}
